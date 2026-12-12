"""knowledge_base_usage — when each knowledge base was last searched (C49)

Adds:
- knowledge_base_usage (knowledge_base_id UUID PK -> knowledge_bases ON DELETE
  CASCADE, last_used_at TIMESTAMPTZ NOT NULL)

The redesigned Knowledge list (interface redesign C49) shows a knowledge
base's "Last used". Nothing recorded it before. Retrieval (chat RAG, the
knowledge base query endpoint, and the governed-run search tools) upserts one
row per searched knowledge base, at most once a minute each, through a short
session of its own (``app.knowledge.usage``).

Why a side table and not a column on ``knowledge_bases``:

* ``trg_knowledge_bases_updated_at`` bumps ``updated_at`` on every UPDATE of
  the row, so a column write would make "Updated" mirror "Last used".
* A governed run's knowledge search share-locks the ``knowledge_bases`` rows
  it reads for the rest of the run's transaction. An UPDATE of those rows from
  another session would wait on (or have to skip) that lock; an insert into
  this table only takes the key-share lock its foreign key needs, which does
  not conflict.

Not an entity table (no ``created_at``/``updated_at``): it is a 1:1 side row
holding a single timestamp, written only by the recorder.

Revision ID: 0082
Revises: 0081
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import UUID

revision: str = "0082"
down_revision: str | None = "0081"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "knowledge_base_usage",
        sa.Column(
            "knowledge_base_id",
            UUID(as_uuid=True),
            sa.ForeignKey(
                "knowledge_bases.id",
                ondelete="CASCADE",
                name="fk_knowledge_base_usage_kb_id",
            ),
            nullable=False,
        ),
        sa.Column("last_used_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("knowledge_base_id", name="pk_knowledge_base_usage"),
    )


def downgrade() -> None:
    op.drop_table("knowledge_base_usage")
