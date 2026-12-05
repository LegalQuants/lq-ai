"""0082 downgrades and upgrades cleanly, on a database of its own."""

from __future__ import annotations

import asyncio
import os
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text

pytestmark = pytest.mark.integration


def _exercise(url: str) -> None:
    sync_url = url.replace("postgresql+asyncpg://", "postgresql://", 1)
    api_dir = Path(__file__).resolve().parents[2]
    config = Config(str(api_dir / "alembic.ini"))
    config.set_main_option("script_location", str(api_dir / "alembic"))
    engine = create_engine(sync_url)
    old_url = os.environ.get("DATABASE_URL")
    os.environ["DATABASE_URL"] = sync_url

    def present() -> tuple[int, int]:
        with engine.connect() as db:
            functions = db.scalar(
                text("SELECT count(*) FROM pg_proc WHERE proname = 'enforce_reply_version'")
            )
            triggers = db.scalar(
                text("SELECT count(*) FROM pg_trigger WHERE tgname = 'trg_messages_reply_version'")
            )
        return int(functions or 0), int(triggers or 0)

    try:
        assert present() == (1, 1)
        command.downgrade(config, "0081")
        assert present() == (0, 0)
        with engine.connect() as db:
            assert db.scalar(text("SELECT version_num FROM alembic_version")) == "0081"
        command.upgrade(config, "0082")
        assert present() == (1, 1)
    finally:
        if old_url is None:
            os.environ.pop("DATABASE_URL", None)
        else:
            os.environ["DATABASE_URL"] = old_url
        engine.dispose()


async def test_0082_downgrade_drops_only_its_trigger_and_upgrade_restores_it(
    isolated_db_url: str,
) -> None:
    await asyncio.to_thread(_exercise, isolated_db_url)
