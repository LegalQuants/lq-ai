"""Bound, single-use Word codes and separate revocable Word sessions."""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import UUID

revision: str = "0083"
down_revision: str | None = "0082"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Create grants owned by the authenticating login."""
    op.create_table(
        "word_grants",
        sa.Column("code_hash", sa.String, primary_key=True),
        sa.Column(
            "session_id",
            UUID(as_uuid=True),
            sa.ForeignKey("user_sessions.id", ondelete="CASCADE", name="fk_word_grants_session_id"),
            nullable=False,
        ),
        sa.Column("credential_version", sa.Integer, nullable=False),
        sa.Column("origin", sa.String, nullable=False),
        sa.Column("state_hash", sa.String, unique=True, nullable=False),
        sa.Column("challenge", sa.String, nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("access_hash", sa.String, unique=True),
        sa.Column("refresh_hash", sa.String, unique=True),
        sa.Column("logout_hash", sa.String, unique=True),
        sa.Column("access_expires_at", sa.DateTime(timezone=True)),
        sa.Column("revoked_at", sa.DateTime(timezone=True)),
    )


def downgrade() -> None:
    """Discard grants and revoke every Word session."""
    op.drop_table("word_grants")
