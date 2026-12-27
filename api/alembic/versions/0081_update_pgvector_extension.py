"""Update an existing pgvector ``vector`` extension to 0.8.7 (#770)

Replacing the database image installs the new pgvector binaries and SQL
scripts, but an existing database keeps its installed extension version until
``ALTER EXTENSION vector UPDATE`` runs in that database. Migration 0005 only
runs ``CREATE EXTENSION IF NOT EXISTS vector``, which leaves an installed
extension untouched. This revision brings the database Alembic is connected to
(and only that database) up to the pinned version through the normal
``alembic upgrade head`` the API entrypoint already runs.

Behaviour:

- Installed version >= 0.8.7 (compared numerically, never lexically, so
  ``0.8.10`` is newer than ``0.8.7``): nothing is changed. A newer extension
  is never downgraded.
- Installed version < 0.8.7: the revision checks that the server offers 0.8.7,
  that an update path exists from the installed version, and that the
  migration role may update the extension. It then runs
  ``ALTER EXTENSION vector UPDATE TO '0.8.7'`` and confirms the result.
- Any of those prerequisites missing: the revision raises with remediation
  guidance. The migration transaction rolls back, so ``alembic_version`` is not
  stamped and the next deployment retries.
- No ``vector`` extension installed at all: nothing to update (0005 creates
  it on fresh databases, which then already have the image's default version).

The revision never grants privileges, never drops/recreates the extension,
and never touches stored vectors or indexes. The image/package update must
precede it. On external or managed PostgreSQL, where the application role does
not own the extension, an administrator runs the update instead — see
``docs/runbooks/storage-image-updates.md``.

Downgrade policy: ``downgrade()`` is an explicit no-op for the ``vector``
extension. It does not run a reverse extension update, drop/recreate the
extension, or remove vectors or indexes. Restoring an older pgvector version
requires the documented backup/restore procedure with the matching older
database image.

Revision ID: 0081
Revises: 0080
"""

from __future__ import annotations

import re
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0081"
down_revision: str | None = "0080"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TARGET_VERSION = "0.8.7"
_RUNBOOK = "docs/runbooks/storage-image-updates.md"
_VERSION_RE = re.compile(r"^\d+(?:\.\d+)*$")


def _parse_version(value: str) -> tuple[int, ...]:
    """Parse a dotted numeric pgvector version into a comparable tuple."""
    if not _VERSION_RE.match(value):
        raise RuntimeError(
            f"Migration 0081: cannot interpret installed pgvector version {value!r}. "
            f"Update the 'vector' extension to {TARGET_VERSION} or later manually as "
            f"its owner (see {_RUNBOOK}), then rerun the migration."
        )
    parts = tuple(int(part) for part in value.split("."))
    # Normalise trailing zeros so 0.9 and 0.9.0 compare equal.
    while len(parts) > 1 and parts[-1] == 0:
        parts = parts[:-1]
    return parts


def upgrade() -> None:
    if op.get_context().as_sql:
        raise RuntimeError(
            "Migration 0081 inspects the installed pgvector version and cannot run in "
            "offline (--sql) mode. Run it against the database, or update the 'vector' "
            f"extension manually as described in {_RUNBOOK}."
        )

    bind = op.get_bind()
    installed = bind.execute(
        sa.text("SELECT extversion FROM pg_extension WHERE extname = 'vector'")
    ).scalar()
    if installed is None:
        # Nothing installed in this database, so nothing to update.
        return
    if _parse_version(installed) >= _parse_version(TARGET_VERSION):
        # Already at the target or newer — never downgrade.
        return

    available = bind.execute(
        sa.text(
            "SELECT superuser, trusted FROM pg_available_extension_versions "
            "WHERE name = 'vector' AND version = :target"
        ),
        {"target": TARGET_VERSION},
    ).first()
    if available is None:
        raise RuntimeError(
            f"Migration 0081: the database has pgvector {installed} installed, but the "
            f"server does not provide pgvector {TARGET_VERSION} extension files. Update "
            "the PostgreSQL image/package first (the bundled image pin is in "
            f"{_RUNBOOK}), restart PostgreSQL, then rerun the migration."
        )

    path = bind.execute(
        sa.text(
            "SELECT path FROM pg_extension_update_paths('vector') "
            "WHERE source = :source AND target = :target"
        ),
        {"source": installed, "target": TARGET_VERSION},
    ).scalar()
    if path is None:
        raise RuntimeError(
            f"Migration 0081: the server provides no pgvector update path from "
            f"{installed} to {TARGET_VERSION}. Follow the upstream pgvector upgrade "
            "instructions (https://github.com/pgvector/pgvector#upgrading) and the "
            f"backup/restore procedure in {_RUNBOOK}; do not drop the extension, which "
            "would remove stored embeddings."
        )

    may_update = bind.execute(
        sa.text(
            "SELECT pg_has_role(current_user, e.extowner, 'USAGE') "
            "AND (r.rolsuper OR NOT :needs_superuser OR :trusted) "
            "FROM pg_extension e, pg_roles r "
            "WHERE e.extname = 'vector' AND r.rolname = current_user"
        ),
        {"needs_superuser": bool(available.superuser), "trusted": bool(available.trusted)},
    ).scalar()
    if not may_update:
        raise RuntimeError(
            f"Migration 0081: the migration role may not update the 'vector' extension "
            f"from {installed} to {TARGET_VERSION} (it must own the extension, and be a "
            "superuser unless the extension is trusted). Ask the extension owner or a "
            "database administrator to run, in this database only:\n"
            f"    ALTER EXTENSION vector UPDATE TO '{TARGET_VERSION}';\n"
            f"then rerun the migration. See {_RUNBOOK}. No privileges were changed."
        )

    op.execute(sa.text(f"ALTER EXTENSION vector UPDATE TO '{TARGET_VERSION}'"))

    updated = bind.execute(
        sa.text("SELECT extversion FROM pg_extension WHERE extname = 'vector'")
    ).scalar()
    if updated != TARGET_VERSION:
        raise RuntimeError(
            f"Migration 0081: after the update the 'vector' extension reports "
            f"{updated!r}, not {TARGET_VERSION}. See {_RUNBOOK}."
        )


def downgrade() -> None:
    # Deliberate no-op (#770 downgrade policy). The installed pgvector version,
    # stored vectors and vector indexes are left unchanged: no reverse extension
    # update, no drop/recreate. Restoring an older pgvector version requires the
    # backup/restore procedure in docs/runbooks/storage-image-updates.md with the
    # matching older database image.
    pass
