"""What happens when an agent write fails, and the agents-off and list rules.

- A failed start-up write of the default agent is logged and the API starts.
- A turn on an install with agents on and no default agent stored works and
  leaves the chat with no agent.
- Database refusals on setting a chat's agent answer 409, never 500.
- The turn-start move, refused once, is retried; refused twice, the chat
  keeps its agent and the turn goes on.
- The chat list reads every chat's agent in one query; none with agents off.
- With agents off, any ``agent`` key on create or edit is refused, null too.
"""

from __future__ import annotations

import logging
import uuid
from collections.abc import AsyncIterator, Iterator
from contextlib import asynccontextmanager
from typing import Any

import httpx
import pytest
import pytest_asyncio
import respx
from httpx import ASGITransport, AsyncClient
from sqlalchemy import event, select
from sqlalchemy.exc import DBAPIError, IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

import app.agents.chat_agent as chat_agent_module
from app.agents.chat_agent import agent_for_turn, set_chat_agent
from app.clients.gateway import GatewayClient, set_gateway_client
from app.config import Settings
from app.db.session import get_db
from app.errors import AgentChangeConflict
from app.main import app, lifespan
from app.models import AuditLog, Chat, User
from tests.agents.conftest import settings_with_agents
from tests.agents.test_agent_endpoints import _bearer, _builtin, _make_user, agent_file

pytestmark = pytest.mark.integration

GATEWAY_BASE = "http://test-gateway"


@pytest_asyncio.fixture
async def owner(db_session: AsyncSession) -> User:
    return await _make_user(db_session, "failures")


@pytest_asyncio.fixture
async def client(db_session: AsyncSession) -> AsyncIterator[AsyncClient]:
    async def _db() -> AsyncIterator[AsyncSession]:
        yield db_session

    app.dependency_overrides[get_db] = _db
    gateway = GatewayClient(base_url=GATEWAY_BASE, gateway_key="test-gw-key")
    set_gateway_client(gateway)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        yield ac
    set_gateway_client(None)
    await gateway.aclose()
    app.dependency_overrides.pop(get_db, None)


def _reply() -> dict[str, Any]:
    return {
        "id": "chatcmpl-failures",
        "object": "chat.completion",
        "created": 1_700_000_000,
        "model": "test-model",
        "choices": [
            {"index": 0, "message": {"role": "assistant", "content": "ok"}, "finish_reason": "stop"}
        ],
        "usage": {"prompt_tokens": 5, "completion_tokens": 1, "total_tokens": 6},
        "routed_inference_tier": 3,
        "routed_provider": "test-provider",
        "cost_estimate": 0.0001,
    }


async def _chat(db: AsyncSession, owner: User, **pointer: Any) -> Chat:
    chat = Chat(owner_id=owner.id, title="Failures", **pointer)
    db.add(chat)
    await db.flush()
    return chat


async def _pointer(db: AsyncSession, chat: Chat) -> tuple[Any, Any]:
    row = (
        await db.execute(
            select(Chat).where(Chat.id == chat.id).execution_options(populate_existing=True)
        )
    ).scalar_one()
    return row.agent_id, row.agent_version


# --- A failed start-up write ----------------------------------------------------


async def _no_op(*args: object, **kwargs: object) -> None:
    return None


@pytest.fixture
def quiet_start(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    """The lifespan with every outside call stubbed, agents on."""
    settings = settings_with_agents(enabled=True, preview=True).model_copy(
        update={"lq_ai_dev_mode": True}
    )
    monkeypatch.setattr("app.main.get_settings", lambda: settings)
    monkeypatch.setattr("app.main.ensure_bucket", _no_op)
    monkeypatch.setattr("app.main.ensure_first_run_admin", _no_op)
    monkeypatch.setattr("app.main.resolve_skill_dirs", lambda _s: ("skills", None))
    monkeypatch.setattr("app.main.install_skill_registry", lambda *a, **k: object())
    monkeypatch.setattr("app.main.install_sighup_reload", lambda *a, **k: None)
    for closer in ("close_gateway_client", "close_redis", "dispose_engine"):
        monkeypatch.setattr(f"app.main.{closer}", _no_op)

    @asynccontextmanager
    async def _session() -> AsyncIterator[object]:
        yield object()

    monkeypatch.setattr("app.main.get_session_factory", lambda: _session)
    yield


async def test_a_failed_default_agent_write_is_logged_and_the_api_still_starts(
    quiet_start: None, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    async def _refused(*args: object, **kwargs: object) -> None:
        raise RuntimeError("database unavailable")

    monkeypatch.setattr("app.main.store_default_agent_at_start", _refused)
    started = False
    with caplog.at_level(logging.ERROR, logger="app.main"):
        async with lifespan(app):
            started = True
    assert started
    assert any(
        "storing the default agent failed" in r.getMessage() and r.levelno == logging.ERROR
        for r in caplog.records
    )


@respx.mock
async def test_with_agents_on_and_no_default_stored_a_send_works_and_sets_no_agent(
    client: AsyncClient, owner: User, db_session: AsyncSession
) -> None:
    respx.post(f"{GATEWAY_BASE}/v1/chat/completions").mock(
        return_value=httpx.Response(200, json=_reply())
    )
    chat = await _chat(db_session, owner)
    response = await client.post(
        f"/api/v1/chats/{chat.id}/messages", json={"content": "hello"}, headers=_bearer(owner)
    )
    assert response.status_code == 200, response.text
    assert await _pointer(db_session, chat) == (None, None)


# --- Refusals on setting a chat's agent -------------------------------------------


class _Orig(Exception):
    def __init__(self, sqlstate: str) -> None:
        super().__init__(sqlstate)
        self.sqlstate = sqlstate


async def test_stubbed_deadlock_on_setting_a_chats_agent_is_agent_change_conflict(
    db_session: AsyncSession, owner: User, monkeypatch: pytest.MonkeyPatch
) -> None:
    builtin = await _builtin(db_session, versions=1)
    chat = await _chat(db_session, owner)

    async def _deadlock(*args: object, **kwargs: object) -> None:
        raise DBAPIError("UPDATE chats", {}, _Orig("40P01"))

    monkeypatch.setattr(db_session, "flush", _deadlock)
    with pytest.raises(AgentChangeConflict):
        await set_chat_agent(db_session, chat, (builtin.id, 1))


async def test_stubbed_deadlock_on_chat_edit_answers_409(
    client: AsyncClient, owner: User, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def _deadlock(*args: object, **kwargs: object) -> None:
        raise DBAPIError("UPDATE chats", {}, _Orig("40001"))

    created = (
        await client.post("/api/v1/chats", json={"title": "x"}, headers=_bearer(owner))
    ).json()
    saved = await client.post(
        "/api/v1/agents", json={"text": agent_file("drafter")}, headers=_bearer(owner)
    )
    monkeypatch.setattr(
        "app.api.chats.set_chat_agent",
        _raise_like_set_chat_agent(_deadlock),
    )
    response = await client.patch(
        f"/api/v1/chats/{created['id']}",
        json={"agent": {"agent_id": saved.json()["agent"]["id"], "version": 1}},
        headers=_bearer(owner),
    )
    assert response.status_code == 409, response.text
    assert response.json()["detail"]["code"] == "agent_change_conflict"


def _raise_like_set_chat_agent(flush: Any) -> Any:
    """set_chat_agent with its flush replaced, so its own mapping runs."""

    async def _set(db: AsyncSession, chat: Chat, pointer: Any) -> None:
        original = db.flush
        db.flush = flush  # type: ignore[method-assign]
        try:
            await set_chat_agent(db, chat, pointer)
        finally:
            db.flush = original  # type: ignore[method-assign]

    return _set


# --- Refusals on the turn-start move ---------------------------------------------


async def test_stubbed_refusal_once_then_the_turn_start_move_is_retried(
    db_session: AsyncSession, owner: User, monkeypatch: pytest.MonkeyPatch
) -> None:
    builtin = await _builtin(db_session, versions=1)
    chat = await _chat(db_session, owner)
    real = chat_agent_module._move_for_turn
    calls = 0

    async def _flaky(db: AsyncSession, chat_id: uuid.UUID) -> None:
        nonlocal calls
        calls += 1
        if calls == 1:
            raise IntegrityError("UPDATE chats", {}, _Orig("23514"))
        await real(db, chat_id)

    monkeypatch.setattr(chat_agent_module, "_move_for_turn", _flaky)
    await agent_for_turn(db_session, chat)
    assert calls == 2
    assert await _pointer(db_session, chat) == (builtin.id, 1)


async def test_stubbed_refusal_twice_leaves_the_chat_as_it_was_and_the_turn_goes_on(
    db_session: AsyncSession, owner: User, monkeypatch: pytest.MonkeyPatch
) -> None:
    await _builtin(db_session, versions=1)
    chat = await _chat(db_session, owner)
    real = chat_agent_module._move_for_turn

    async def _refused(db: AsyncSession, chat_id: uuid.UUID) -> None:
        await real(db, chat_id)  # writes, then the database refuses
        raise DBAPIError("UPDATE chats", {}, _Orig("40P01"))

    monkeypatch.setattr(chat_agent_module, "_move_for_turn", _refused)
    await agent_for_turn(db_session, chat)
    assert await _pointer(db_session, chat) == (None, None)
    assert chat.title == "Failures"  # still loaded and usable after the refusal
    rows = await db_session.execute(select(AuditLog).where(AuditLog.resource_id == str(chat.id)))
    assert rows.scalars().all() == []


# --- The chat list's agent query --------------------------------------------------


def _count_agent_queries(db: AsyncSession) -> tuple[list[str], Any]:
    seen: list[str] = []
    connection = db.bind.sync_connection  # type: ignore[union-attr]

    def _before(conn: Any, cursor: Any, statement: str, *args: Any) -> None:
        if "agent_versions" in statement or "FROM agents" in statement:
            seen.append(statement)

    event.listen(connection, "before_cursor_execute", _before)
    return seen, (connection, _before)


async def test_the_chat_list_reads_every_chats_agent_in_one_query(
    client: AsyncClient, owner: User, db_session: AsyncSession
) -> None:
    builtin = await _builtin(db_session, versions=2)
    for version in (1, 2, 1, 2):
        await _chat(db_session, owner, agent_id=builtin.id, agent_version=version)
    seen, (connection, listener) = _count_agent_queries(db_session)
    try:
        listed = await client.get("/api/v1/chats", headers=_bearer(owner))
    finally:
        event.remove(connection, "before_cursor_execute", listener)
    assert listed.status_code == 200, listed.text
    assert [c["agent"]["newer_version"] for c in listed.json()["items"]].count(2) == 2
    assert len(seen) == 1, seen


async def test_with_agents_off_the_chat_list_reads_no_agent(
    agents_off: Settings, client: AsyncClient, owner: User, db_session: AsyncSession
) -> None:
    builtin = await _builtin(db_session, versions=1)
    await _chat(db_session, owner, agent_id=builtin.id, agent_version=1)
    seen, (connection, listener) = _count_agent_queries(db_session)
    try:
        listed = await client.get("/api/v1/chats", headers=_bearer(owner))
    finally:
        event.remove(connection, "before_cursor_execute", listener)
    assert listed.status_code == 200, listed.text
    assert seen == []


# --- The agent key with agents off ------------------------------------------------


async def test_with_agents_off_an_agent_key_is_refused_on_create_and_edit_even_null(
    agents_off: Settings, client: AsyncClient, owner: User
) -> None:
    created = await client.post("/api/v1/chats", json={"agent": None}, headers=_bearer(owner))
    assert created.status_code == 400, created.text
    assert created.json()["detail"]["code"] == "validation_error"
    plain = (await client.post("/api/v1/chats", json={}, headers=_bearer(owner))).json()
    edited = await client.patch(
        f"/api/v1/chats/{plain['id']}", json={"agent": None}, headers=_bearer(owner)
    )
    assert edited.status_code == 400, edited.text
    assert edited.json()["detail"]["message"] == created.json()["detail"]["message"]
    # Without the key, both work as before.
    assert (
        await client.patch(
            f"/api/v1/chats/{plain['id']}", json={"title": "Fine"}, headers=_bearer(owner)
        )
    ).status_code == 200
