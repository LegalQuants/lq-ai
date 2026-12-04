"""The built-in default agent, written to the store at start-up.

The database tests run in a rolled-back transaction and pass the file text
in, so each can stand for a different release.
"""

from __future__ import annotations

import logging
import uuid
from pathlib import Path
from typing import Any

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

import app.main as main_module
from app.agents import fingerprint_agent_text
from app.agents.builtin import (
    DEFAULT_AGENT_FILE,
    WITHDRAWN_DEFAULT_VERSIONS,
    read_default_agent_file,
    store_default_agent,
)
from app.agents.file_format import parse_agent_file
from app.models import AuditLog, Chat, User
from app.models.agent import Agent, AgentVersion

REPO_DEFAULT = Path(__file__).resolve().parents[3] / "agents" / "lq-ai.md"

# Every default agent version a release has shipped, with its fingerprint.
# A version, once shipped, keeps its text: add a line for a new version and
# never change one.
SHIPPED_DEFAULT_VERSIONS = {
    1: "b5ad5acc2e18c6db7f56e76a7c649af5577a9887dd16435271e05ab63eb68bad",
}


def release(version: int, body: str = "") -> str:
    return (
        "---\nschema: 1\n"
        f"version: {version}\n"
        "name: lq-ai\ntitle: LQ.AI\ndescription: The main agent.\n"
        "knowledge: none\ntools: chat\n---\n"
        f"{body}"
    )


async def _rows(db: AsyncSession) -> list[AgentVersion]:
    result = await db.execute(
        select(AgentVersion)
        .join(Agent, Agent.id == AgentVersion.agent_id)
        .where(Agent.is_builtin.is_(True))
        .order_by(AgentVersion.version)
        .execution_options(populate_existing=True)
    )
    return list(result.scalars().all())


# --- The shipped file -----------------------------------------------------------


@pytest.mark.unit
def test_the_packaged_default_file_is_the_repositorys_byte_for_byte() -> None:
    assert DEFAULT_AGENT_FILE.read_bytes() == REPO_DEFAULT.read_bytes()


@pytest.mark.unit
def test_the_shipped_default_version_keeps_its_pinned_fingerprint() -> None:
    shipped = parse_agent_file(read_default_agent_file(), mode="repo")
    assert shipped.version in SHIPPED_DEFAULT_VERSIONS, (
        "a new default version: add its fingerprint to SHIPPED_DEFAULT_VERSIONS"
    )
    assert shipped.fingerprint == SHIPPED_DEFAULT_VERSIONS[shipped.version], (
        "a shipped default version's text changed without a new version number"
    )


@pytest.mark.unit
def test_the_release_withdraws_none_of_its_own_versions() -> None:
    shipped = parse_agent_file(read_default_agent_file(), mode="repo")
    assert shipped.version not in WITHDRAWN_DEFAULT_VERSIONS
    assert all(number in SHIPPED_DEFAULT_VERSIONS for number in WITHDRAWN_DEFAULT_VERSIONS)


# --- The start-up write -----------------------------------------------------------


@pytest.mark.integration
async def test_an_empty_store_gets_the_default_agent_and_its_shipped_version(
    db_session: AsyncSession,
) -> None:
    result = await store_default_agent(db_session)
    shipped = parse_agent_file(read_default_agent_file(), mode="repo")
    assert (result.version, result.added, result.text_differs) == (shipped.version, True, False)

    agent = (await db_session.execute(select(Agent).where(Agent.is_builtin.is_(True)))).scalar_one()
    assert (agent.name, agent.owner_id, agent.state) == ("lq-ai", None, "active")
    (row,) = await _rows(db_session)
    assert row.version == shipped.version
    assert row.text == read_default_agent_file()
    assert row.fingerprint == fingerprint_agent_text(read_default_agent_file())
    assert row.state == "active"


@pytest.mark.integration
async def test_a_second_start_writes_nothing(db_session: AsyncSession) -> None:
    await store_default_agent(db_session)
    again = await store_default_agent(db_session)
    assert (again.added, again.text_differs, again.withdrawn) == (False, False, ())
    assert len(await _rows(db_session)) == 1
    count = (await db_session.execute(select(Agent).where(Agent.is_builtin.is_(True)))).all()
    assert len(count) == 1


@pytest.mark.integration
async def test_a_new_release_adds_its_version_and_keeps_the_old_ones(
    db_session: AsyncSession,
) -> None:
    await store_default_agent(db_session, text=release(1))
    result = await store_default_agent(db_session, text=release(2, "Be brief.\n"))
    assert result.added is True
    rows = await _rows(db_session)
    assert [(r.version, r.state, r.text) for r in rows] == [
        (1, "active", release(1)),
        (2, "active", release(2, "Be brief.\n")),
    ]


@pytest.mark.integration
async def test_a_stored_version_with_other_text_is_kept_and_an_error_logged(
    db_session: AsyncSession, caplog: pytest.LogCaptureFixture
) -> None:
    await store_default_agent(db_session, text=release(1))
    with caplog.at_level(logging.ERROR, logger="app.agents.builtin"):
        result = await store_default_agent(db_session, text=release(1, "Changed.\n"))
    assert (result.added, result.text_differs) == (False, True)
    (row,) = await _rows(db_session)
    assert row.text == release(1)
    assert any(
        "version 1" in r.getMessage() and "stored text is kept" in r.getMessage()
        for r in caplog.records
    )


@pytest.mark.integration
async def test_a_release_adds_its_version_before_it_withdraws_an_old_one(
    db_session: AsyncSession,
) -> None:
    user = User(email=f"startup-{uuid.uuid4().hex[:8]}@example.com", hashed_password="x")
    db_session.add(user)
    await db_session.flush()
    await store_default_agent(db_session, text=release(1))
    agent = (await db_session.execute(select(Agent).where(Agent.is_builtin.is_(True)))).scalar_one()
    chat = Chat(owner_id=user.id, agent_id=agent.id, agent_version=1)
    db_session.add(chat)
    await db_session.flush()

    # Version 1 is the only active one until this call adds version 2.
    result = await store_default_agent(db_session, text=release(2), withdrawn=frozenset({1}))
    assert (result.added, result.withdrawn) == (True, (1,))
    rows = await _rows(db_session)
    assert [(r.version, r.state) for r in rows] == [(1, "withdrawn"), (2, "active")]
    assert rows[0].text == release(1)

    await db_session.refresh(chat)
    assert (chat.agent_id, chat.agent_version) == (agent.id, 2)
    (audit,) = (
        (
            await db_session.execute(
                select(AuditLog).where(AuditLog.action == "chat.agent_reassigned")
            )
        )
        .scalars()
        .all()
    )
    assert audit.user_id is None
    assert audit.resource_id == str(chat.id)
    assert audit.details == {
        "from": {"agent_id": str(agent.id), "version": 1, "name": "lq-ai"},
        "to": {"agent_id": str(agent.id), "version": 2, "name": "lq-ai"},
        "reason": "version_withdrawn",
    }

    again = await store_default_agent(db_session, text=release(2), withdrawn=frozenset({1}))
    assert again.withdrawn == ()


@pytest.mark.integration
async def test_the_running_releases_own_version_is_never_withdrawn(
    db_session: AsyncSession, caplog: pytest.LogCaptureFixture
) -> None:
    with caplog.at_level(logging.ERROR, logger="app.agents.builtin"):
        result = await store_default_agent(db_session, text=release(1), withdrawn=frozenset({1, 7}))
    assert result.withdrawn == ()
    (row,) = await _rows(db_session)
    assert row.state == "active"
    assert any("not withdrawn" in r.getMessage() for r in caplog.records)


@pytest.mark.integration
async def test_a_file_not_named_lq_ai_is_refused(db_session: AsyncSession) -> None:
    with pytest.raises(ValueError, match="lq-ai"):
        await store_default_agent(db_session, text=release(1).replace("lq-ai", "other"))
    assert await _rows(db_session) == []


# --- Wiring ---------------------------------------------------------------------


class _Session:
    def __init__(self, calls: list[str]) -> None:
        self.calls = calls

    async def __aenter__(self) -> _Session:
        return self

    async def __aexit__(self, *_exc: object) -> None:
        self.calls.append("closed")

    async def commit(self) -> None:
        self.calls.append("commit")


@pytest.mark.unit
async def test_the_start_up_step_writes_and_commits(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[str] = []

    async def write(session: Any, **_kwargs: object) -> None:
        calls.append("write")

    monkeypatch.setattr(main_module, "get_session_factory", lambda: lambda: _Session(calls))
    monkeypatch.setattr(main_module, "store_default_agent", write)
    await main_module._store_default_agent_at_start()
    assert calls == ["write", "commit", "closed"]


@pytest.mark.unit
async def test_a_failed_start_up_write_is_logged_and_not_raised(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    calls: list[str] = []

    async def failing(session: Any, **_kwargs: object) -> None:
        raise RuntimeError("store unavailable")

    monkeypatch.setattr(main_module, "get_session_factory", lambda: lambda: _Session(calls))
    monkeypatch.setattr(main_module, "store_default_agent", failing)
    with caplog.at_level(logging.ERROR, logger="app.main"):
        await main_module._store_default_agent_at_start()
    assert calls == ["closed"]
    assert any("default agent start-up write failed" in r.getMessage() for r in caplog.records)
