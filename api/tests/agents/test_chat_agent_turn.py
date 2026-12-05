"""The moves made at a turn's start: the first-turn pointer and the fall-back
from a retired agent. With agents off the send path is unchanged.
"""

from __future__ import annotations

import json
from collections.abc import AsyncIterator
from typing import Any

import httpx
import pytest
import pytest_asyncio
import respx
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.agents.chat_agent import agent_for_turn
from app.clients.gateway import GatewayClient, set_gateway_client
from app.config import get_settings
from app.db.session import get_db
from app.main import app
from app.models import AuditLog, Chat, User
from tests.agents.conftest import settings_with_agents
from tests.agents.test_agent_endpoints import _bearer, _builtin, _make_user, agent_file

pytestmark = pytest.mark.integration

GATEWAY_BASE = "http://test-gateway"


def _reply() -> dict[str, Any]:
    return {
        "id": "chatcmpl-agent",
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


@pytest_asyncio.fixture
async def owner(db_session: AsyncSession) -> User:
    return await _make_user(db_session, "turn-owner")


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


_PER_CHAT = {"chat_id", "lq_ai_chat_id", "lq_ai_message_id"}


def _without_ids(content: bytes) -> dict[str, Any]:
    """The gateway request body without the ids that differ from chat to chat."""
    body: dict[str, Any] = json.loads(content)
    assert body.keys() >= _PER_CHAT
    return {key: value for key, value in body.items() if key not in _PER_CHAT}


def _agents(on: bool) -> None:
    settings = settings_with_agents(enabled=on, preview=on)
    app.dependency_overrides[get_settings] = lambda: settings


async def _chat(db: AsyncSession, owner: User, **pointer: Any) -> Chat:
    chat = Chat(owner_id=owner.id, title="Turn", **pointer)
    db.add(chat)
    await db.flush()
    return chat


async def _retired_agent_chat(client: AsyncClient, db: AsyncSession, owner: User) -> Chat:
    saved = await client.post(
        "/api/v1/agents", json={"text": agent_file("drafter")}, headers=_bearer(owner)
    )
    agent_id = saved.json()["agent"]["id"]
    chat = await _chat(db, owner, agent_id=agent_id, agent_version=1)
    retired = await client.post(f"/api/v1/agents/{agent_id}/retire", headers=_bearer(owner))
    assert retired.status_code == 200, retired.text
    return chat


async def _send(client: AsyncClient, owner: User, chat: Chat) -> None:
    response = await client.post(
        f"/api/v1/chats/{chat.id}/messages", json={"content": "hello"}, headers=_bearer(owner)
    )
    assert response.status_code == 200, response.text


async def _pointer(db: AsyncSession, chat: Chat) -> tuple[Any, Any]:
    row = (
        await db.execute(
            select(Chat).where(Chat.id == chat.id).execution_options(populate_existing=True)
        )
    ).scalar_one()
    return row.agent_id, row.agent_version


async def _reassigned(db: AsyncSession, chat: Chat) -> list[AuditLog]:
    rows = await db.execute(
        select(AuditLog).where(
            AuditLog.action == "chat.agent_reassigned", AuditLog.resource_id == str(chat.id)
        )
    )
    return list(rows.scalars().all())


# --- Through the send path --------------------------------------------------------


@respx.mock
async def test_the_first_turn_sets_the_newest_default_and_it_stays(
    client: AsyncClient, owner: User, db_session: AsyncSession
) -> None:
    respx.post(f"{GATEWAY_BASE}/v1/chat/completions").mock(
        return_value=httpx.Response(200, json=_reply())
    )
    builtin = await _builtin(db_session, versions=2)
    chat = await _chat(db_session, owner)
    await _send(client, owner, chat)
    assert await _pointer(db_session, chat) == (builtin.id, 2)
    assert await _reassigned(db_session, chat) == []


@respx.mock
async def test_a_retired_agents_chat_moves_to_the_default_with_an_audit_row(
    client: AsyncClient, owner: User, db_session: AsyncSession
) -> None:
    respx.post(f"{GATEWAY_BASE}/v1/chat/completions").mock(
        return_value=httpx.Response(200, json=_reply())
    )
    builtin = await _builtin(db_session, versions=1)
    chat = await _retired_agent_chat(client, db_session, owner)
    left = await _pointer(db_session, chat)
    await _send(client, owner, chat)
    assert await _pointer(db_session, chat) == (builtin.id, 1)
    (row,) = await _reassigned(db_session, chat)
    assert row.user_id is None
    assert row.details == {
        "from": {"agent_id": str(left[0]), "version": 1, "name": "drafter"},
        "to": {"agent_id": str(builtin.id), "version": 1, "name": "lq-ai"},
        "reason": "agent_retired",
    }
    # The next turn finds it on the default and writes nothing more.
    await _send(client, owner, chat)
    assert len(await _reassigned(db_session, chat)) == 1


@respx.mock
async def test_with_agents_off_the_send_path_is_unchanged(
    client: AsyncClient, owner: User, db_session: AsyncSession
) -> None:
    route = respx.post(f"{GATEWAY_BASE}/v1/chat/completions").mock(
        return_value=httpx.Response(200, json=_reply())
    )
    await _builtin(db_session, versions=1)
    retired_chat = await _retired_agent_chat(client, db_session, owner)
    plain_chat = await _chat(db_session, owner)
    before = await _pointer(db_session, retired_chat)

    _agents(False)
    await _send(client, owner, retired_chat)
    await _send(client, owner, plain_chat)
    assert await _pointer(db_session, retired_chat) == before
    assert await _pointer(db_session, plain_chat) == (None, None)
    assert await _reassigned(db_session, retired_chat) == []
    off_bodies = [_without_ids(call.request.content) for call in route.calls]
    # A chat's agent does not reach the gateway either way.
    assert off_bodies[0] == off_bodies[1]

    # With agents on, the gateway request for the same turn is the same: the
    # turn itself does not use the agent yet.
    _agents(True)
    other_chat = await _chat(db_session, owner)
    await _send(client, owner, other_chat)
    on_body = _without_ids(route.calls[-1].request.content)
    assert on_body == off_bodies[1]


# --- The function itself -------------------------------------------------------


async def test_with_no_default_stored_a_chat_is_left_with_none(
    db_session: AsyncSession, owner: User
) -> None:
    chat = await _chat(db_session, owner)
    await agent_for_turn(db_session, chat)
    assert await _pointer(db_session, chat) == (None, None)


async def test_a_chat_on_an_active_agent_is_not_moved(
    db_session: AsyncSession, owner: User
) -> None:
    builtin = await _builtin(db_session, versions=2)
    chat = await _chat(db_session, owner, agent_id=builtin.id, agent_version=1)
    await agent_for_turn(db_session, chat)
    assert await _pointer(db_session, chat) == (builtin.id, 1)
    assert await _reassigned(db_session, chat) == []
