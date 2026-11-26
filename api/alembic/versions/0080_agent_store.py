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
