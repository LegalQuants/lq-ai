"""The pinned Postgres image must be able to upgrade an existing database.

For an installed pgvector below 0.8.7, migration 0081 needs the 0.8.7 files
and an update path. An image with only a newer version can pass a fresh
install while breaking that upgrade.
"""

from __future__ import annotations

import asyncio
import os
import re
import uuid
from contextlib import ExitStack
from pathlib import Path
from unittest.mock import MagicMock, patch

import pytest
import yaml
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text

_REPO_ROOT = Path(__file__).resolve().parents[2]
_API_ROOT = _REPO_ROOT / "api"


def test_ci_and_deployments_use_the_same_postgres_image() -> None:
    """The migration test below only protects releases if CI runs the image they ship."""

    def image(path: str, *keys: str) -> str:
        value: object = yaml.safe_load((_REPO_ROOT / path).read_text())
        for key in (*keys, "image"):
            assert isinstance(value, dict) and key in value, (path, key)
            value = value[key]
        assert isinstance(value, str), path
        return value

    ci = image(".github/workflows/ci.yml", "jobs", "api-checks", "services", "postgres")
    tag, _, digest = ci.partition("@")
    # Allow rebuilds, but a coordinated change of the compatibility baseline needs review.
    assert tag == "pgvector/pgvector:0.8.7-pg16-bookworm"
    assert re.fullmatch(r"sha256:[0-9a-f]{64}", digest), ci
    for recipe in ("docker-compose.yml", "docker-compose.release.yml"):
        assert image(recipe, "services", "postgres") == ci, recipe
    # The chart pins tags only (.github/dependabot.yml).
    assert image("deploy/helm/lq-ai/values.yaml", "postgres") == tag


def _upgrade_from_older_pgvector(source_url: str) -> str:
    name = f"lq_ai_test_pgvector_{uuid.uuid4().hex}"
    base = source_url.replace("postgresql+asyncpg://", "postgresql://", 1).rsplit("/", 1)[0]
    config = Config(str(_API_ROOT / "alembic.ini"))
    config.set_main_option("script_location", str(_API_ROOT / "alembic"))
    with ExitStack() as cleanup:
        admin = create_engine(f"{base}/postgres", isolation_level="AUTOCOMMIT")
        cleanup.callback(admin.dispose)
        conn = cleanup.enter_context(admin.connect())
        conn.execute(text(f'CREATE DATABASE "{name}"'))
        # Register the drop only after CREATE succeeds. Close target connections first.
        cleanup.callback(conn.execute, text(f'DROP DATABASE "{name}"'))
        target = create_engine(f"{base}/{name}")
        cleanup.callback(target.dispose)
        env = cleanup.enter_context(pytest.MonkeyPatch.context())
        env.setenv("DATABASE_URL", f"{base}/{name}")
        command.upgrade(config, "0080")
        # The image can't install 0.8.6, so record it as the installed version.
        # scripts/test-pgvector-0081.sh does the same upgrade from the real 0.8.6 image.
        with target.begin() as db:
            db.execute(
                text("UPDATE pg_extension SET extversion = '0.8.6' WHERE extname = 'vector'")
            )
        command.upgrade(config, "0081")
        with target.connect() as db:
            return str(
                db.scalar(text("SELECT extversion FROM pg_extension WHERE extname = 'vector'"))
            )


@pytest.mark.parametrize("failure", ["create", "upgrade", "dispose", "drop"])
def test_disposable_database_cleanup(failure: str, monkeypatch: pytest.MonkeyPatch) -> None:
    source = "postgresql+asyncpg://example.invalid/source"
    monkeypatch.setenv("DATABASE_URL", source)
    admin, target = MagicMock(), MagicMock()
    execute = admin.connect.return_value.__enter__.return_value.execute
    error = RuntimeError(failure)
    if failure == "create":
        execute.side_effect = error
    elif failure == "dispose":
        target.dispose.side_effect = error
    elif failure == "drop":
        execute.side_effect = [None, error]

    with (
        patch(f"{__name__}.create_engine", side_effect=[admin, target]),
        patch.object(command, "upgrade", side_effect=error if failure == "upgrade" else None),
        pytest.raises(RuntimeError, match=failure),
    ):
        _upgrade_from_older_pgvector(source)

    statements = [str(call.args[0]) for call in execute.call_args_list]
    assert statements[0].startswith('CREATE DATABASE "lq_ai_test_pgvector_')
    if failure == "create":
        assert len(statements) == 1
    else:
        assert statements[1:] == [statements[0].replace("CREATE", "DROP")]
        target.dispose.assert_called_once_with()
    admin.dispose.assert_called_once_with()
    assert os.environ["DATABASE_URL"] == source


@pytest.mark.integration
async def test_migration_0081_upgrades_pgvector_0_8_6(test_db_url: str) -> None:
    assert await asyncio.to_thread(_upgrade_from_older_pgvector, test_db_url) == "0.8.7"
