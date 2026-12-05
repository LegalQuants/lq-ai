"""a new reply cannot name a deleted agent version

Revision ID: 0082
Revises: 0081
Create Date: 2026-12-05

One rule trigger on ``messages``, beside the ones migration 0081 adds: a
reply inserted with an agent pointer, or a reply whose pointer is changed,
cannot name a version whose ``state`` is ``deleted`` (SQLSTATE ``23514``).
A reply written before its version was deleted keeps naming it; the rule
reads the version only when the pointer is written.

Locks. The trigger takes ``FOR KEY SHARE`` on the version row and reads its
state in a later statement. Deleting a version locks that row
``FOR UPDATE`` before it checks whether the version answered in an open
matter (docs/db-schema.md, write order). So a reply and a delete of the
version it names wait for each other: if the reply is written first, the
delete waits for it to commit and then finds it; if the delete locks first,
the reply waits for the delete to commit and is then refused here.

Downgrade drops the trigger and its function; it changes no data.
"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op

# revision identifiers, used by Alembic
revision: str = "0082"
down_revision: str | None = "0081"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("""
CREATE FUNCTION enforce_reply_version() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  version_state text;
BEGIN
  IF TG_OP = 'UPDATE'
     AND (OLD.agent_id, OLD.agent_version) IS NOT DISTINCT FROM (NEW.agent_id, NEW.agent_version)
  THEN
    RETURN NULL;
  END IF;
  PERFORM 1 FROM agent_versions
    WHERE agent_id = NEW.agent_id AND version = NEW.agent_version FOR KEY SHARE;
  SELECT state INTO version_state FROM agent_versions
    WHERE agent_id = NEW.agent_id AND version = NEW.agent_version;
  IF FOUND AND version_state = 'deleted' THEN
    RAISE EXCEPTION 'a reply cannot name a deleted agent version' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER trg_messages_reply_version
  AFTER INSERT OR UPDATE OF agent_id, agent_version ON messages
  FOR EACH ROW WHEN (NEW.agent_id IS NOT NULL)
  EXECUTE FUNCTION enforce_reply_version();
""")


def downgrade() -> None:
    op.execute("DROP TRIGGER trg_messages_reply_version ON messages")
    op.execute("DROP FUNCTION enforce_reply_version()")
