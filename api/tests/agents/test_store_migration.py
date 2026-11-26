"""0080 on a database that already has chats and messages.

Runs on a second disposable database, never the shared test database. The
upgrade must leave existing rows untouched with no agent, and the downgrade
must refuse while anything it would drop is held.
"""

from __future__ import annotations

import asyncio
import os
from pathlib import Path
from uuid import uuid4

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text
from sqlalchemy.exc import DBAPIError

pytestmark = pytest.mark.integration

FINGERPRINT = "c" * 64


def _column_count(db, table: str, column: str) -> int:  # type: ignore[no-untyped-def]
    return int(
        db.scalar(
            text(
                "SELECT count(*) FROM information_schema.columns "
                "WHERE table_name = :t AND column_name = :c"
            ),
            {"t": table, "c": column},
        )
    )


def exercise(source_url: str) -> None:
    name = f"lq_ai_test_0080_{uuid4().hex[:10]}"
    base = source_url.replace("postgresql+asyncpg://", "postgresql://", 1).rsplit("/", 1)[0]
    admin = create_engine(f"{base}/postgres", isolation_level="AUTOCOMMIT")
    target = create_engine(f"{base}/{name}")
    api_dir = Path(__file__).resolve().parents[2]
    config = Config(str(api_dir / "alembic.ini"))
    config.set_main_option("script_location", str(api_dir / "alembic"))
    old_url = os.environ.get("DATABASE_URL")
    owner, chat, agent = uuid4(), uuid4(), uuid4()

    def refused_by_the_guard() -> None:
        with pytest.raises(DBAPIError) as refusal:
            command.downgrade(config, "0079")
        assert "0080 downgrade requires removing agents" in str(refusal.value.orig)
        with target.connect() as db:
            assert db.scalar(text("SELECT version_num FROM alembic_version")) == "0080"

    try:
        with admin.connect() as db:
            db.execute(text(f'CREATE DATABASE "{name}"'))
        os.environ["DATABASE_URL"] = f"{base}/{name}"
        command.upgrade(config, "0079")
        with target.begin() as db:
            db.execute(
                text(
                    "INSERT INTO users(id,email,hashed_password) "
                    "VALUES (:id,'agents-migration@example.com','unused')"
                ),
                {"id": owner},
            )
            db.execute(
                text("INSERT INTO chats(id,owner_id) VALUES (:id,:owner)"),
                {"id": chat, "owner": owner},
            )
            db.execute(
                text(
                    "INSERT INTO messages(chat_id,role,kind,content) VALUES "
                    "(:c,'user','user','Earlier turn'), (:c,'assistant','ai','Earlier reply')"
                ),
                {"c": chat},
            )

        command.upgrade(config, "0080")
        with target.begin() as db:
            # Nothing is backfilled: existing chats and replies have no agent.
            assert db.execute(
                text("SELECT agent_id, agent_version, hidden FROM chats WHERE id = :id"),
                {"id": chat},
            ).one() == (None, None, False)
            assert (
                db.execute(
                    text(
                        "SELECT count(*) FROM messages WHERE agent_id IS NULL "
                        "AND agent_version IS NULL AND ended IS NULL"
                    )
                ).scalar_one()
                == 2
            )
            assert db.scalar(text("SELECT count(*) FROM agents")) == 0

        # An agent and a version, and an existing chat and reply moved onto it.
        with target.begin() as db:
            db.execute(
                text("INSERT INTO agents(id,owner_id,name) VALUES (:a,:o,'drafter')"),
                {"a": agent, "o": owner},
            )
            db.execute(
                text(
                    "INSERT INTO agent_versions(agent_id,version,text,fingerprint) "
                    "VALUES (:a,1,'text',:f)"
                ),
                {"a": agent, "f": FINGERPRINT},
            )
            db.execute(
                text("UPDATE chats SET agent_id = :a, agent_version = 1 WHERE id = :c"),
                {"a": agent, "c": chat},
            )
            db.execute(
                text(
                    "UPDATE messages SET agent_id = :a, agent_version = 1, ended = 'completed' "
                    "WHERE role = 'assistant'"
                ),
                {"a": agent},
            )

        # Held agents and an ended value each refuse the downgrade.
        refused_by_the_guard()
        with target.begin() as db:
            db.execute(text("UPDATE chats SET agent_id = NULL, agent_version = NULL"))
            db.execute(text("UPDATE messages SET agent_id = NULL, agent_version = NULL"))
            db.execute(text("DELETE FROM agents"))
            assert db.scalar(text("SELECT count(*) FROM agent_versions")) == 0
        refused_by_the_guard()
        with target.begin() as db:
            db.execute(text("UPDATE messages SET ended = NULL"))
        # A built-in agent with no version is enough on its own.
        with target.begin() as db:
            db.execute(text("INSERT INTO agents(name,is_builtin) VALUES ('lq-ai',true)"))
        refused_by_the_guard()
        with target.begin() as db:
            db.execute(text("DELETE FROM agents"))

        command.downgrade(config, "0079")
        with target.connect() as db:
            assert db.scalar(text("SELECT version_num FROM alembic_version")) == "0079"
            assert db.scalar(text("SELECT to_regclass('agents')")) is None
            assert db.scalar(text("SELECT to_regclass('agent_versions')")) is None
            # The rule triggers and their functions are gone too.
            leftover = db.execute(
                text(
                    "SELECT proname FROM pg_proc WHERE proname IN ("
                    "'enforce_chat_agent', 'enforce_chat_owner_replies', "
                    "'enforce_reply_agent', 'enforce_agent_rules', "
                    "'enforce_agent_version_rules')"
                )
            ).all()
            assert leftover == []
            triggers = db.scalar(
                text(
                    "SELECT count(*) FROM pg_trigger WHERE tgname IN ("
                    "'trg_chats_agent_pointer', 'trg_chats_owner_replies', "
                    "'trg_messages_agent_pointer')"
                )
            )
            assert triggers == 0
            for table, column in (
                ("chats", "agent_id"),
                ("chats", "agent_version"),
                ("chats", "hidden"),
                ("messages", "agent_id"),
                ("messages", "agent_version"),
                ("messages", "ended"),
            ):
                assert _column_count(db, table, column) == 0, (table, column)
            # The chat and both messages survived the round trip.
            assert (
                db.scalar(text("SELECT count(*) FROM messages WHERE chat_id = :c"), {"c": chat})
                == 2
            )

        command.upgrade(config, "0080")
        with target.connect() as db:
            assert db.scalar(text("SELECT version_num FROM alembic_version")) == "0080"
    finally:
        if old_url is None:
            os.environ.pop("DATABASE_URL", None)
        else:
            os.environ["DATABASE_URL"] = old_url
        target.dispose()
        with admin.connect() as db:
            db.execute(text(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)'))
        admin.dispose()


async def test_0080_upgrades_existing_chats_and_refuses_a_lossy_downgrade(
    test_db_url: str,
) -> None:
    await asyncio.to_thread(exercise, test_db_url)
