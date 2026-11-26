"""agents + agent_versions; the chat's and the reply's agent pointer

Revision ID: 0080
Revises: 0079
Create Date: 2026-11-26

The tables and columns the agent store needs, in one migration. Nothing
writes them yet: no endpoint, no start-up write and no change to the send
path comes with this revision. The agent file format they hold is
``app/agents/file_format.py``.

**agents** is one row per agent. A user's agent has an owner. The built-in
default agent has no owner and ``is_builtin = true``; the checks keep that
pairing and keep a built-in agent ``active``, so it cannot be retired or
deleted. ``state`` is ``active``, ``retired`` (left out of lists, no new
chat may use it) or ``deleted``. A deleted agent's row stays, with its
``name``, so replies that ran on it still say who answered.

**agent_versions** is one row per saved version, keyed by
``(agent_id, version)``. ``text`` is the saved file and ``fingerprint`` its
SHA-256 as the file format computes it. A built-in agent's version stores
the file as shipped, ``version`` line included. ``state`` is ``active``,
``withdrawn`` (a release has taken it out of use; it can no longer be run)
or ``deleted``. A deleted version keeps its row and fingerprint and loses
its text, so pointers to it stay valid.

**chats** gains ``agent_id`` and ``agent_version``, the version the chat
runs on. Both are NULL until set; nothing is backfilled. ``hidden`` marks a
chat kept out of the chat list; a hidden chat always has an agent, and the
partial index finds hidden chats by agent and owner, newest first.

**messages** gains ``agent_id`` and ``agent_version`` on a reply (the
version the turn ran on) and ``ended``, how the reply's turn ended: one of
``completed``, ``rounds_limit``, ``spend_limit``, ``stopped_by_user``,
``connection_closed``, ``failed``, ``pause_expired``.

Both pointers reference ``agent_versions`` with ``ON DELETE RESTRICT``.
Version rows are not deleted while anything points at them; deleting a
user's account removes their agents with them (``ON DELETE CASCADE`` from
``users``), after their chats.

Triggers enforce the rules that read another table:

* a chat's agent, and a reply's agent, is the chat owner's or the built-in
  agent, checked from the chat, the reply and a change of the chat's owner;
* a built-in agent's version is never ``deleted``;
* an agent is ``deleted`` only once every version has lost its text;
* a chat points only at an ``active`` version, and is never set to a
  retired agent;
* the built-in agent's only active version never leaves use;
* an agent's owner and built-in flag, and a version's agent, never change.

So no state the database admits lets an agent pointer block deleting a
user's account. Writers must follow the order in docs/db-schema.md.

Downgrade refuses while any agent row or any ``ended`` value exists.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic
revision: str = "0080"
down_revision: str | None = "0079"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

ENDED_VALUES = (
    "completed",
    "rounds_limit",
    "spend_limit",
    "stopped_by_user",
    "connection_closed",
    "failed",
    "pause_expired",
)


def _pointer(table: str) -> None:
    """``agent_id`` + ``agent_version`` on ``table``: both or neither,
    referencing an existing version."""
    op.add_column(table, sa.Column("agent_id", postgresql.UUID(as_uuid=True), nullable=True))
    op.add_column(table, sa.Column("agent_version", sa.Integer(), nullable=True))
    op.create_check_constraint(
        f"chk_{table}_agent_pointer_pair",
        table,
        "(agent_id IS NULL) = (agent_version IS NULL)",
    )
    op.create_foreign_key(
        f"fk_{table}_agent_version",
        table,
        "agent_versions",
        ["agent_id", "agent_version"],
        ["agent_id", "version"],
        ondelete="RESTRICT",
    )
    op.create_index(
        f"idx_{table}_agent_version",
        table,
        ["agent_id", "agent_version"],
        postgresql_where=sa.text("agent_id IS NOT NULL"),
    )


def upgrade() -> None:
    # --- agents -------------------------------------------------------------
    op.create_table(
        "agents",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column(
            "owner_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE", name="fk_agents_owner_id"),
            nullable=True,
        ),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("is_builtin", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("state", sa.Text(), nullable=False, server_default=sa.text("'active'")),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        # The file format's name rule (NAME_MAX_LENGTH and _NAME_PATTERN).
        sa.CheckConstraint(
            "name ~ '^[a-z][a-z0-9-]*$' AND char_length(name) <= 64",
            name="chk_agents_name",
        ),
        sa.CheckConstraint(
            "state IN ('active', 'retired', 'deleted')",
            name="chk_agents_state",
        ),
        sa.CheckConstraint(
            "is_builtin = (owner_id IS NULL)",
            name="chk_agents_builtin_has_no_owner",
        ),
        sa.CheckConstraint(
            "NOT is_builtin OR state = 'active'",
            name="chk_agents_builtin_active",
        ),
    )
    # One live agent per owner and name; a deleted agent's name may be reused.
    op.create_index(
        "uq_agents_owner_name",
        "agents",
        ["owner_id", "name"],
        unique=True,
        postgresql_where=sa.text("owner_id IS NOT NULL AND state <> 'deleted'"),
    )
    # One built-in agent per name; NULL owners would slip past the index above.
    op.create_index(
        "uq_agents_builtin_name",
        "agents",
        ["name"],
        unique=True,
        postgresql_where=sa.text("is_builtin"),
    )
    op.execute(
        "CREATE TRIGGER trg_agents_set_updated_at "
        "BEFORE UPDATE ON agents "
        "FOR EACH ROW EXECUTE FUNCTION set_updated_at()"
    )

    # --- agent_versions -----------------------------------------------------
    op.create_table(
        "agent_versions",
        sa.Column(
            "agent_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("agents.id", ondelete="CASCADE", name="fk_agent_versions_agent_id"),
            nullable=False,
        ),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("text", sa.Text(), nullable=True),
        sa.Column("fingerprint", sa.Text(), nullable=False),
        sa.Column("state", sa.Text(), nullable=False, server_default=sa.text("'active'")),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.PrimaryKeyConstraint("agent_id", "version", name="pk_agent_versions"),
        sa.CheckConstraint("version >= 1", name="chk_agent_versions_version_positive"),
        sa.CheckConstraint(
            "fingerprint ~ '^[0-9a-f]{64}$'",
            name="chk_agent_versions_fingerprint",
        ),
        sa.CheckConstraint(
            "state IN ('active', 'withdrawn', 'deleted')",
            name="chk_agent_versions_state",
        ),
        # Only a deleted version has lost its text.
        sa.CheckConstraint(
            "(state = 'deleted') = (text IS NULL)",
            name="chk_agent_versions_text_kept",
        ),
    )

    # --- chats --------------------------------------------------------------
    _pointer("chats")
    op.add_column(
        "chats",
        sa.Column("hidden", sa.Boolean(), nullable=False, server_default=sa.text("false")),
    )
    op.create_check_constraint(
        "chk_chats_hidden_has_agent",
        "chats",
        "NOT hidden OR agent_id IS NOT NULL",
    )
    op.execute(
        "CREATE INDEX idx_chats_hidden_by_agent "
        "ON chats (agent_id, owner_id, created_at DESC) WHERE hidden"
    )

    # --- messages -----------------------------------------------------------
    _pointer("messages")
    op.create_check_constraint(
        "chk_messages_agent_on_reply",
        "messages",
        "agent_id IS NULL OR role = 'assistant'",
    )
    op.add_column("messages", sa.Column("ended", sa.Text(), nullable=True))
    values = ", ".join(f"'{v}'" for v in ENDED_VALUES)
    op.create_check_constraint(
        "chk_messages_ended",
        "messages",
        f"ended IS NULL OR (role = 'assistant' AND ended IN ({values}))",
    )

    # --- rules across tables ------------------------------------------------
    op.execute(_RULES)


# Rules a check constraint cannot express, because each reads another table.
# Every trigger fires only on the columns that can break its rule. All are
# immediate, not deferred: callers write in the order docs/db-schema.md
# gives.
#
# Locks. A rule that reads another table is safe under READ COMMITTED when,
# for each pair of writes that could break it, one side waits for the other
# and then reads its committed result:
#
# * Reply vs. a change of the chat's owner. The reply side takes FOR KEY
#   SHARE on the chat (the lock its foreign key check takes anyway) and then
#   reads the owner in a later statement; the owner-change side upgrades its
#   own chat row to FOR UPDATE, which waits for every open KEY SHARE, before
#   it looks at the replies. KEY SHARE does not conflict with ordinary chat
#   updates (title, updated_at), so those never wait for a reply.
# * Chat vs. its version leaving use. The chat side takes FOR SHARE on the
#   version; the version side's own update of that row waits for it.
# * Version text vs. its agent being deleted. The version side takes FOR KEY
#   SHARE on the agent and then reads its state in a later statement; the
#   agent side upgrades its own row to FOR UPDATE before it looks at the
#   versions. Ordinary agent updates (updated_at) never wait for a save.
#
# * Two withdrawals of the built-in agent's versions. Each takes FOR NO KEY
#   UPDATE on the agent row before counting the other active versions, so
#   the second waits and counts after the first commits. NO KEY UPDATE does
#   not conflict with the KEY SHARE that version saves hold.
#
# An agent's owner and built-in flag, and a version's agent, never change,
# so nothing that reads them needs a lock. A chat set to an agent reads the
# agent's state without a lock: retiring never reads chats, so a chat set
# while a retirement is still open is the same as a chat set just before
# it, which the rule allows.
_RULES = """
CREATE FUNCTION enforce_chat_agent() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  agent_row agents%ROWTYPE;
  version_state text;
BEGIN
  SELECT * INTO agent_row FROM agents WHERE id = NEW.agent_id;
  IF FOUND AND NOT agent_row.is_builtin AND agent_row.owner_id <> NEW.owner_id THEN
    RAISE EXCEPTION 'a chat''s agent must be its owner''s or the built-in agent'
      USING ERRCODE = '23514';
  END IF;
  IF FOUND AND agent_row.state = 'retired' THEN
    IF TG_OP = 'INSERT' THEN
      RAISE EXCEPTION 'a chat cannot be set to a retired agent' USING ERRCODE = '23514';
    ELSIF (OLD.agent_id, OLD.agent_version) IS DISTINCT FROM (NEW.agent_id, NEW.agent_version)
    THEN
      RAISE EXCEPTION 'a chat cannot be set to a retired agent' USING ERRCODE = '23514';
    END IF;
  END IF;
  SELECT state INTO version_state FROM agent_versions
    WHERE agent_id = NEW.agent_id AND version = NEW.agent_version FOR SHARE;
  IF FOUND AND version_state <> 'active' THEN
    RAISE EXCEPTION 'a chat may point only at an active agent version'
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER trg_chats_agent_pointer
  AFTER INSERT OR UPDATE OF agent_id, agent_version, owner_id ON chats
  FOR EACH ROW WHEN (NEW.agent_id IS NOT NULL)
  EXECUTE FUNCTION enforce_chat_agent();

CREATE FUNCTION enforce_chat_owner_replies() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM chats WHERE id = NEW.id FOR UPDATE;
  IF EXISTS (
    SELECT 1 FROM messages m JOIN agents a ON a.id = m.agent_id
    WHERE m.chat_id = NEW.id AND NOT a.is_builtin AND a.owner_id <> NEW.owner_id
  ) THEN
    RAISE EXCEPTION 'a reply''s agent must be its chat owner''s or the built-in agent'
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER trg_chats_owner_replies
  AFTER UPDATE OF owner_id ON chats
  FOR EACH ROW WHEN (OLD.owner_id IS DISTINCT FROM NEW.owner_id)
  EXECUTE FUNCTION enforce_chat_owner_replies();

CREATE FUNCTION enforce_reply_agent() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  chat_owner uuid;
  agent_row agents%ROWTYPE;
BEGIN
  PERFORM 1 FROM chats WHERE id = NEW.chat_id FOR KEY SHARE;
  SELECT owner_id INTO chat_owner FROM chats WHERE id = NEW.chat_id;
  SELECT * INTO agent_row FROM agents WHERE id = NEW.agent_id;
  IF FOUND AND NOT agent_row.is_builtin AND agent_row.owner_id <> chat_owner THEN
    RAISE EXCEPTION 'a reply''s agent must be its chat owner''s or the built-in agent'
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER trg_messages_agent_pointer
  AFTER INSERT OR UPDATE OF agent_id, agent_version, chat_id ON messages
  FOR EACH ROW WHEN (NEW.agent_id IS NOT NULL)
  EXECUTE FUNCTION enforce_reply_agent();

CREATE FUNCTION enforce_agent_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (OLD.owner_id, OLD.is_builtin) IS DISTINCT FROM (NEW.owner_id, NEW.is_builtin) THEN
    RAISE EXCEPTION 'an agent''s owner and built-in flag never change'
      USING ERRCODE = '23514';
  END IF;
  PERFORM 1 FROM agents WHERE id = NEW.id FOR UPDATE;
  IF EXISTS (
    SELECT 1 FROM agent_versions WHERE agent_id = NEW.id AND text IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'a deleted agent''s versions must all be deleted first'
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER trg_agents_rules
  AFTER UPDATE OF owner_id, is_builtin, state ON agents
  FOR EACH ROW WHEN (
    (OLD.owner_id, OLD.is_builtin) IS DISTINCT FROM (NEW.owner_id, NEW.is_builtin)
    OR (NEW.state = 'deleted' AND OLD.state <> 'deleted'))
  EXECUTE FUNCTION enforce_agent_rules();

CREATE FUNCTION enforce_agent_version_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  agent_row agents%ROWTYPE;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.agent_id <> NEW.agent_id THEN
    RAISE EXCEPTION 'a version''s agent never changes' USING ERRCODE = '23514';
  END IF;
  PERFORM 1 FROM agents WHERE id = NEW.agent_id FOR KEY SHARE;
  SELECT * INTO agent_row FROM agents WHERE id = NEW.agent_id;
  IF agent_row.is_builtin AND NEW.state = 'deleted' THEN
    RAISE EXCEPTION 'a built-in agent''s version cannot be deleted'
      USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' AND agent_row.is_builtin
     AND OLD.state = 'active' AND NEW.state <> 'active' THEN
    PERFORM 1 FROM agents WHERE id = NEW.agent_id FOR NO KEY UPDATE;
    IF NOT EXISTS (
      SELECT 1 FROM agent_versions
      WHERE agent_id = NEW.agent_id AND version <> NEW.version AND state = 'active'
    ) THEN
      RAISE EXCEPTION 'the built-in agent''s only active version cannot leave use'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  IF agent_row.state = 'deleted' AND NEW.text IS NOT NULL THEN
    RAISE EXCEPTION 'a deleted agent''s versions must all be deleted first'
      USING ERRCODE = '23514';
  END IF;
  IF NEW.state <> 'active' AND EXISTS (
    SELECT 1 FROM chats WHERE agent_id = NEW.agent_id AND agent_version = NEW.version
  ) THEN
    RAISE EXCEPTION 'a chat may point only at an active agent version'
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER trg_agent_versions_rules
  AFTER INSERT OR UPDATE OF agent_id, state, text ON agent_versions
  FOR EACH ROW EXECUTE FUNCTION enforce_agent_version_rules();
"""

_RULE_TRIGGERS = (
    ("trg_chats_agent_pointer", "chats", "enforce_chat_agent"),
    ("trg_chats_owner_replies", "chats", "enforce_chat_owner_replies"),
    ("trg_messages_agent_pointer", "messages", "enforce_reply_agent"),
    ("trg_agents_rules", "agents", "enforce_agent_rules"),
    ("trg_agent_versions_rules", "agent_versions", "enforce_agent_version_rules"),
)


def downgrade() -> None:
    op.execute("""
        DO $$ BEGIN
          IF EXISTS (SELECT 1 FROM agents)
             OR EXISTS (SELECT 1 FROM messages WHERE ended IS NOT NULL)
          THEN
            RAISE EXCEPTION '0080 downgrade requires removing agents and how replies ended first';
          END IF;
        END $$;
    """)
    for trigger, table, function in _RULE_TRIGGERS:
        op.execute(f"DROP TRIGGER {trigger} ON {table}")
        op.execute(f"DROP FUNCTION {function}()")
    op.drop_constraint("chk_messages_ended", "messages", type_="check")
    op.drop_column("messages", "ended")
    op.drop_constraint("chk_messages_agent_on_reply", "messages", type_="check")
    op.execute("DROP INDEX idx_chats_hidden_by_agent")
    op.drop_constraint("chk_chats_hidden_has_agent", "chats", type_="check")
    op.drop_column("chats", "hidden")
    for table in ("messages", "chats"):
        op.drop_index(f"idx_{table}_agent_version", table_name=table)
        op.drop_constraint(f"fk_{table}_agent_version", table, type_="foreignkey")
        op.drop_constraint(f"chk_{table}_agent_pointer_pair", table, type_="check")
        op.drop_column(table, "agent_version")
        op.drop_column(table, "agent_id")
    op.drop_table("agent_versions")
    op.execute("DROP TRIGGER trg_agents_set_updated_at ON agents")
    op.drop_index("uq_agents_builtin_name", table_name="agents")
    op.drop_index("uq_agents_owner_name", table_name="agents")
    op.drop_table("agents")
