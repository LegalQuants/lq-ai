"""documents.structured_content — store "no value" as SQL NULL (ADR 0026)

The column was written without ``none_as_null``, so every ingested document
stored the JSON ``null`` literal instead of SQL NULL, and
``structured_content IS NOT NULL`` matched rows with nothing in them. The model
now writes SQL NULL; this revision converts the rows already stored.

Only a top-level JSON ``null`` changes. A real structured value, including one
that contains nulls, is left alone.

``downgrade()`` is a no-op: SQL NULL was always valid in this column and nothing
reads the difference.

Revision ID: 0083
Revises: 0082
"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "0083"
down_revision: str | None = "0082"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute(
        "UPDATE documents SET structured_content = NULL WHERE structured_content = 'null'::jsonb"
    )


def downgrade() -> None:
    """Nothing to restore; see the module docstring."""
