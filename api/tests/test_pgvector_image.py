"""The pinned Postgres image must be able to upgrade an existing database.

Migration 0081 moves an older pgvector to 0.8.7, so the server has to carry the
0.8.7 files. An image with only a newer version works for a fresh install and
stops every upgrade from a database created by v0.9.0 or earlier.
"""

from __future__ import annotations

import asyncio
import os
import uuid
from pathlib import Path

import pytest
import yaml
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text

_REPO_ROOT = Path(__file__).resolve().parents[2]
_API_ROOT = _REPO_ROOT / "api"


def test_ci_and_deployments_use_the_same_postgres_image() -> None:
    """The migration test below only protects releases if CI runs the image they ship."""

    def load(path: str) -> dict[str, dict[str, dict[str, dict[str, dict[str, str]]]]]:
        loaded: dict[str, dict[str, dict[str, dict[str, dict[str, str]]]]] = yaml.safe_load(
            (_REPO_ROOT / path).read_text()
        )
        return loaded

    ci = load(".github/workflows/ci.yml")["jobs"]["api-checks"]["services"]["postgres"]["image"]
    for recipe in ("docker-compose.yml", "docker-compose.release.yml"):
        assert load(recipe)["services"]["postgres"]["image"] == ci, recipe
    # The chart pins tags only (.github/dependabot.yml).
    assert load("deploy/helm/lq-ai/values.yaml")["postgres"]["image"] == str(ci).split("@")[0]


def _upgrade_from_older_pgvector(source_url: str) -> str:
    name = f"lq_ai_test_pgvector_{uuid.uuid4().hex[:10]}"
    base = source_url.replace("postgresql+asyncpg://", "postgresql://", 1).rsplit("/", 1)[0]
    admin = create_engine(f"{base}/postgres", isolation_level="AUTOCOMMIT")
    target = create_engine(f"{base}/{name}")
    config = Config(str(_API_ROOT / "alembic.ini"))
    config.set_main_option("script_location", str(_API_ROOT / "alembic"))
    old_url = os.environ.get("DATABASE_URL")
    try:
        with admin.connect() as db:
            db.execute(text(f'CREATE DATABASE "{name}"'))
        os.environ["DATABASE_URL"] = f"{base}/{name}"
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
    finally:
        if old_url is None:
            os.environ.pop("DATABASE_URL", None)
        else:
            os.environ["DATABASE_URL"] = old_url
        target.dispose()
        with admin.connect() as db:
            db.execute(text(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)'))
        admin.dispose()


@pytest.mark.integration
async def test_migration_0081_upgrades_pgvector_0_8_6(test_db_url: str) -> None:
    assert await asyncio.to_thread(_upgrade_from_older_pgvector, test_db_url) == "0.8.7"
