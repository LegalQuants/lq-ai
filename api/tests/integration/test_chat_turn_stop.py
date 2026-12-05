"""Stopping a tool-loop turn: the stop call and a closed connection.

The real tool loop runs, with the gateway's chat completions, the tool
executor and the connector list stubbed. Round 1 asks for one read-only
tool call; round 2 would answer. A stop asked for while round 1 is in
flight lets round 1 and its tool call finish, starts no round 2, and saves
the reply as stopped: the reply row's ``ended``, the ``chat.message_sent``
audit row's ``ended``, and a reply text that says so.
"""

from __future__ import annotations

import asyncio
import json
import uuid
from collections.abc import Callable, MutableMapping
from contextlib import ExitStack
from decimal import Decimal
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.autonomous.guard import ToolResult
from app.chat.tool_schemas import ChatToolAllowlist, ToolSpec
from app.chat.turn_stop import InProcessTurnStops, TurnStop, get_turn_stops
from app.clients.gateway import GatewayClient
from app.main import app
from app.models.audit import AuditLog
from app.models.chat import Chat, Message
from app.models.project_member import ProjectMember
from app.models.user import User
from tests.chat.test_tool_loop_request_golden import _call, _resp
from tests.integration import test_chat_tool_loop_send as _send
from tests.integration.test_chat_tool_call_resume import _create_chat_and_pending
from tests.integration.test_chat_tool_loop_send import _h, _parse_sse_frames
from tests.test_matter_members import _mk_project, _mk_user

# The send tests' fixtures: the in-process client, a user, and an MCP master key.
client = _send.client
db_user = _send.db_user
mcp_master_key = _send.mcp_master_key

READ = "mcp__s__read"


def _allowlist() -> ChatToolAllowlist:
    spec = ToolSpec(
        function_name=READ,
        kind="mcp",
        provider="s",
        tool="read",
        read_only=True,
        destructive=False,
        requires_confirmation=False,
        parameters={},
        description="read a document",
    )
    return ChatToolAllowlist(specs={READ: spec})


class _Gateway:
    """Round 1 asks for one tool call and can be held open; round 2 answers."""

    def __init__(self, during_round_1: Callable[[], Any] | None = None) -> None:
        self.calls = 0
        self.in_round_1 = asyncio.Event()
        self.release_round_1 = asyncio.Event()
        self._during_round_1 = during_round_1
        self.hold = False

    async def chat_completion(self, *_a: Any, **_k: Any) -> Any:
        self.calls += 1
        if self.calls == 1:
            self.in_round_1.set()
            if self._during_round_1 is not None:
                self._during_round_1()
            if self.hold:
                await self.release_round_1.wait()
            return _resp(1, calls=[_call("a1", READ, {"q": "x"})], text="Checking the file.")
        return _resp(2, text="The full answer.")


def _patches(gw: _Gateway, execute: AsyncMock) -> ExitStack:
    stack = ExitStack()
    stack.enter_context(
        patch("app.api.chats.assemble_allowlist", new=AsyncMock(return_value=_allowlist()))
    )
    stack.enter_context(patch("app.chat.tool_loop.list_servers", new=AsyncMock(return_value=[])))
    stack.enter_context(patch("app.chat.tool_loop.execute_tool", new=execute))
    stack.enter_context(
        patch.object(
            GatewayClient,
            "chat_completion",
            new=lambda _self, *a, **k: gw.chat_completion(*a, **k),
        )
    )
    return stack


def _execute() -> AsyncMock:
    return AsyncMock(return_value=ToolResult(cost_usd=Decimal("0"), data={"text": "x"}))


async def _new_chat(client: AsyncClient, user: User) -> str:
    resp = await client.post("/api/v1/chats", headers=_h(user), json={"title": "stop"})
    assert resp.status_code == 201, resp.text
    return str(resp.json()["id"])


async def _reply(db: AsyncSession, chat_id: str) -> Message:
    db.expire_all()
    rows = (
        (
            await db.execute(
                select(Message).where(
                    Message.chat_id == uuid.UUID(chat_id), Message.role == "assistant"
                )
            )
        )
        .scalars()
        .all()
    )
    assert len(rows) == 1, rows
    return rows[0]


async def _audit_details(db: AsyncSession, message_id: uuid.UUID) -> dict[str, Any]:
    row = (
        await db.execute(
            select(AuditLog).where(
                AuditLog.action == "chat.message_sent",
                AuditLog.resource_id == str(message_id),
            )
        )
    ).scalar_one()
    return dict(row.details or {})


def _stop_call_in(chat_id: str, user: User) -> Callable[[], None]:
    """What the stop call does once the route has loaded the chat."""
    user_id = user.id

    def _stop() -> None:
        assert get_turn_stops().stop(chat_id=uuid.UUID(chat_id), user_id=user_id) == 1

    return _stop


# ---------------------------------------------------------------------------
# The stop call
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("stream", [True, False])
@pytest.mark.asyncio
@pytest.mark.integration
async def test_stop_mid_round_saves_a_stopped_reply(
    client: AsyncClient, db_user: User, db_session: AsyncSession, stream: bool
) -> None:
    user_id = db_user.id
    chat_id = await _new_chat(client, db_user)
    gw = _Gateway(during_round_1=_stop_call_in(chat_id, db_user))
    execute = _execute()
    with _patches(gw, execute):
        resp = await client.post(
            f"/api/v1/chats/{chat_id}/messages",
            headers=_h(db_user),
            json={"content": "read the file", "stream": stream},
        )
    assert resp.status_code == 200, resp.text

    # Round 1 and its tool call finished; round 2 never started.
    assert gw.calls == 1
    assert execute.await_count == 1

    expected = "You stopped this turn after 1 round.\n\nChecking the file."
    reply = await _reply(db_session, chat_id)
    assert reply.ended == "stopped_by_user"
    assert reply.content == expected
    assert reply.error_code is None
    assert (reply.prompt_tokens, reply.completion_tokens) == (10, 1)
    details = await _audit_details(db_session, reply.id)
    assert details["ended"] == "stopped_by_user"

    if stream:
        frames = _parse_sse_frames(resp.content)
        complete = next(f for f in frames if f.get("type") == "complete")
        assert complete["message"]["ended"] == "stopped_by_user"
        assert complete["message"]["content"] == expected
        assert not [f for f in frames if f.get("type") == "error"]
    else:
        assert resp.json()["message"]["ended"] == "stopped_by_user"
        assert resp.json()["message"]["content"] == expected

    # The turn has ended, so it is no longer running.
    assert get_turn_stops().stop(chat_id=uuid.UUID(chat_id), user_id=user_id) == 0


@pytest.mark.asyncio
@pytest.mark.integration
async def test_stop_route_reaches_a_running_streamed_turn(
    client: AsyncClient, db_user: User, db_session: AsyncSession
) -> None:
    chat_id = await _new_chat(client, db_user)
    gw = _Gateway()
    gw.hold = True
    execute = _execute()
    with _patches(gw, execute):
        send = asyncio.create_task(
            client.post(
                f"/api/v1/chats/{chat_id}/messages",
                headers=_h(db_user),
                json={"content": "read the file", "stream": True},
            )
        )
        await asyncio.wait_for(gw.in_round_1.wait(), timeout=10)
        stop = await client.post(f"/api/v1/chats/{chat_id}/stop", headers=_h(db_user))
        gw.release_round_1.set()
        resp = await asyncio.wait_for(send, timeout=10)

    assert stop.status_code == 202, stop.text
    assert stop.json() == {"stopping": 1}
    assert resp.status_code == 200, resp.text
    assert gw.calls == 1
    assert execute.await_count == 1
    reply = await _reply(db_session, chat_id)
    assert reply.ended == "stopped_by_user"


@pytest.mark.asyncio
@pytest.mark.integration
async def test_stop_with_no_running_turn_is_409(client: AsyncClient, db_user: User) -> None:
    chat_id = await _new_chat(client, db_user)
    resp = await client.post(f"/api/v1/chats/{chat_id}/stop", headers=_h(db_user))
    assert resp.status_code == 409, resp.text


@pytest.mark.asyncio
@pytest.mark.integration
async def test_stop_on_another_users_chat_is_404(
    client: AsyncClient, db_user: User, db_session: AsyncSession
) -> None:
    other = User(
        email=f"stop-other-{uuid.uuid4().hex[:8]}@example.com",
        display_name="Other",
        hashed_password="x",
        is_admin=False,
        mfa_enabled=False,
        must_change_password=False,
    )
    db_session.add(other)
    await db_session.flush()
    chat_id = await _new_chat(client, db_user)
    # A turn of the owner's is running; the other user cannot reach it.
    stop = get_turn_stops().register(chat_id=uuid.UUID(chat_id), user_id=db_user.id)
    try:
        resp = await client.post(f"/api/v1/chats/{chat_id}/stop", headers=_h(other))
    finally:
        get_turn_stops().release(stop)
    assert resp.status_code == 404, resp.text
    assert stop.reason is None


@pytest.mark.asyncio
@pytest.mark.integration
async def test_stop_route_needs_a_signed_in_user(client: AsyncClient) -> None:
    resp = await client.post(f"/api/v1/chats/{uuid.uuid4()}/stop")
    assert resp.status_code == 401, resp.text


async def _post_stop_with_a_running_turn(
    client: AsyncClient, chat: Chat, owner_id: uuid.UUID, caller: User
) -> tuple[int, TurnStop]:
    """Post the stop call while ``owner_id`` has a turn running in ``chat``."""
    stop = get_turn_stops().register(chat_id=chat.id, user_id=owner_id)
    try:
        resp = await client.post(f"/api/v1/chats/{chat.id}/stop", headers=_h(caller))
    finally:
        get_turn_stops().release(stop)
    return resp.status_code, stop


@pytest.mark.parametrize(
    ("role", "expected"),
    [("contributor", 202), ("reader", 403), ("blocked", 404), (None, 404)],
)
@pytest.mark.asyncio
@pytest.mark.integration
async def test_stop_route_needs_write_access_to_the_chats_matter(
    client: AsyncClient, db_session: AsyncSession, role: str | None, expected: int
) -> None:
    """The chat's owner holds ``role`` on its matter: read only, screened, or none."""
    owner = await _mk_user(db_session)
    colleague = await _mk_user(db_session)
    matter = await _mk_project(db_session, owner)
    if role is not None:
        db_session.add(
            ProjectMember(
                project_id=matter.id, user_id=colleague.id, added_by_user_id=owner.id, role=role
            )
        )
    chat = Chat(owner_id=colleague.id, project_id=matter.id, title="matter chat")
    db_session.add(chat)
    await db_session.flush()

    status_code, stop = await _post_stop_with_a_running_turn(client, chat, colleague.id, colleague)

    assert status_code == expected
    assert (stop.reason == "stopped_by_user") is (expected == 202)


@pytest.mark.asyncio
@pytest.mark.integration
async def test_admin_cannot_stop_a_turn_in_another_users_chat(
    client: AsyncClient, db_user: User, db_session: AsyncSession
) -> None:
    admin = await _mk_user(db_session, is_admin=True, role="admin")
    chat = Chat(owner_id=db_user.id, title="owner's chat")
    db_session.add(chat)
    await db_session.flush()

    status_code, stop = await _post_stop_with_a_running_turn(client, chat, db_user.id, admin)

    assert status_code == 404
    assert stop.reason is None


@pytest.mark.parametrize("stopped", [False, True])
@pytest.mark.asyncio
@pytest.mark.integration
async def test_resumed_turn_is_released_when_it_ends(
    client: AsyncClient, db_user: User, db_session: AsyncSession, stopped: bool
) -> None:
    user_id = db_user.id
    chat_id, pending_id, _ = await _create_chat_and_pending(db_session, user=db_user, client=client)
    seen_running: list[int] = []

    def _look() -> None:
        # While round 1 runs, the resumed turn is registered (the stop call finds it).
        if stopped:
            seen_running.append(get_turn_stops().stop(chat_id=chat_id, user_id=user_id))

    gw = _Gateway(during_round_1=_look)
    with (
        _patches(gw, _execute()),
        patch("app.skills.chat_tools.extend_chat_tools", new=AsyncMock()),
    ):
        resp = await client.post(
            f"/api/v1/chats/{chat_id}/tool-calls/{pending_id}",
            headers=_h(db_user),
            json={"decision": "deny"},
        )
    assert resp.status_code == 200, resp.text
    assert seen_running == ([1] if stopped else [])
    assert gw.calls == (1 if stopped else 2)
    # Ended, whether stopped or answered: no longer registered.
    assert get_turn_stops().stop(chat_id=chat_id, user_id=user_id) == 0


@pytest.mark.asyncio
@pytest.mark.integration
async def test_turn_that_was_not_stopped_has_no_ending_recorded(
    client: AsyncClient, db_user: User, db_session: AsyncSession
) -> None:
    chat_id = await _new_chat(client, db_user)
    gw = _Gateway()
    with _patches(gw, _execute()):
        resp = await client.post(
            f"/api/v1/chats/{chat_id}/messages",
            headers=_h(db_user),
            json={"content": "read the file", "stream": True},
        )
    assert resp.status_code == 200, resp.text
    assert gw.calls == 2
    reply = await _reply(db_session, chat_id)
    assert reply.content == "The full answer."
    assert reply.ended is None
    assert "ended" not in await _audit_details(db_session, reply.id)


# ---------------------------------------------------------------------------
# A closed connection
# ---------------------------------------------------------------------------


async def _send_and_disconnect(
    chat_id: str, user: User, body: dict[str, Any], gw: _Gateway, path: str
) -> list[dict[str, Any]]:
    """Drive the app as an ASGI server would; the client leaves mid-round 1."""
    raw = json.dumps(body).encode()
    scope = {
        "type": "http",
        "asgi": {"version": "3.0", "spec_version": "2.3"},
        "http_version": "1.1",
        "method": "POST",
        "scheme": "http",
        "path": path,
        "raw_path": path.encode(),
        "query_string": b"",
        "headers": [
            (b"host", b"test"),
            (b"content-type", b"application/json"),
            (b"content-length", str(len(raw)).encode()),
            (b"authorization", _h(user)["Authorization"].encode()),
        ],
        "client": ("127.0.0.1", 12345),
        "server": ("test", 80),
    }
    sent_body = False
    out: list[dict[str, Any]] = []

    async def receive() -> dict[str, Any]:
        nonlocal sent_body
        if not sent_body:
            sent_body = True
            return {"type": "http.request", "body": raw, "more_body": False}
        await gw.in_round_1.wait()
        # Round 1 finishes only after the server has seen the disconnect.
        asyncio.get_running_loop().call_later(0.1, gw.release_round_1.set)
        return {"type": "http.disconnect"}

    async def send(message: MutableMapping[str, Any]) -> None:
        out.append(dict(message))

    await asyncio.wait_for(app(scope, receive, send), timeout=10)
    return out


@pytest.mark.asyncio
@pytest.mark.integration
async def test_closed_connection_finishes_the_round_and_saves_a_stopped_reply(
    client: AsyncClient, db_user: User, db_session: AsyncSession
) -> None:
    chat_id = await _new_chat(client, db_user)
    gw = _Gateway()
    gw.hold = True
    execute = _execute()
    with _patches(gw, execute):
        out = await _send_and_disconnect(
            chat_id,
            db_user,
            {"content": "read the file", "stream": True},
            gw,
            f"/api/v1/chats/{chat_id}/messages",
        )

    assert gw.calls == 1
    assert execute.await_count == 1
    reply = await _reply(db_session, chat_id)
    assert reply.ended == "connection_closed"
    assert reply.content == (
        "This turn stopped after 1 round because the connection closed.\n\nChecking the file."
    )
    details = await _audit_details(db_session, reply.id)
    assert details["ended"] == "connection_closed"
    # Nothing was sent after the disconnect: no frame carries the stopped reply.
    sent = b"".join(m.get("body", b"") for m in out if m["type"] == "http.response.body")
    assert b"connection closed" not in sent


@pytest.mark.asyncio
@pytest.mark.integration
async def test_closed_connection_stops_a_resumed_turn(
    client: AsyncClient, db_user: User, db_session: AsyncSession
) -> None:
    chat_id, pending_id, assistant_message_id = await _create_chat_and_pending(
        db_session, user=db_user, client=client
    )
    gw = _Gateway()
    gw.hold = True
    with (
        _patches(gw, _execute()),
        patch("app.skills.chat_tools.extend_chat_tools", new=AsyncMock()),
    ):
        await _send_and_disconnect(
            str(chat_id),
            db_user,
            {"decision": "deny"},
            gw,
            f"/api/v1/chats/{chat_id}/tool-calls/{pending_id}",
        )

    assert gw.calls == 1
    reply = await _reply(db_session, str(chat_id))
    assert reply.id == assistant_message_id
    assert reply.ended == "connection_closed"
    assert reply.content.startswith("This turn stopped after 1 round")


@pytest.mark.asyncio
@pytest.mark.integration
async def test_stop_call_stops_a_resumed_turn(
    client: AsyncClient, db_user: User, db_session: AsyncSession
) -> None:
    chat_id, pending_id, _ = await _create_chat_and_pending(db_session, user=db_user, client=client)
    gw = _Gateway(during_round_1=_stop_call_in(str(chat_id), db_user))
    with (
        _patches(gw, _execute()),
        patch("app.skills.chat_tools.extend_chat_tools", new=AsyncMock()),
    ):
        resp = await client.post(
            f"/api/v1/chats/{chat_id}/tool-calls/{pending_id}",
            headers=_h(db_user),
            json={"decision": "deny"},
        )
    assert resp.status_code == 200, resp.text
    assert gw.calls == 1
    complete = next(f for f in _parse_sse_frames(resp.content) if f.get("type") == "complete")
    assert complete["message"]["ended"] == "stopped_by_user"
    reply = await _reply(db_session, str(chat_id))
    assert reply.ended == "stopped_by_user"


# ---------------------------------------------------------------------------
# A stop before the first round; a non-streamed send's closed connection
# ---------------------------------------------------------------------------


class _StoppedOnArrival(InProcessTurnStops):
    """Turn stops whose turns are already asked to stop when they register."""

    def add(self, stop: TurnStop) -> None:
        stop.request("stopped_by_user")
        super().add(stop)


@pytest.mark.parametrize("stream", [True, False])
@pytest.mark.asyncio
@pytest.mark.integration
async def test_stop_before_the_first_round_still_saves_a_reply(
    client: AsyncClient, db_user: User, db_session: AsyncSession, stream: bool
) -> None:
    chat_id = await _new_chat(client, db_user)
    gw = _Gateway()
    with (
        _patches(gw, _execute()),
        patch("app.api.chats.get_turn_stops", return_value=_StoppedOnArrival()),
    ):
        resp = await client.post(
            f"/api/v1/chats/{chat_id}/messages",
            headers=_h(db_user),
            json={"content": "read the file", "stream": stream},
        )
    assert resp.status_code == 200, resp.text
    assert gw.calls == 0
    reply = await _reply(db_session, chat_id)
    assert reply.ended == "stopped_by_user"
    assert reply.content == "You stopped this turn after 0 rounds."
    assert reply.error_code is None
    assert (reply.routed_provider, reply.routed_model) == (None, None)
    assert (await _audit_details(db_session, reply.id))["ended"] == "stopped_by_user"


@pytest.mark.asyncio
@pytest.mark.integration
async def test_stop_before_the_first_round_of_a_resumed_turn_still_saves_a_reply(
    client: AsyncClient, db_user: User, db_session: AsyncSession
) -> None:
    chat_id, pending_id, assistant_message_id = await _create_chat_and_pending(
        db_session, user=db_user, client=client
    )
    gw = _Gateway()
    with (
        _patches(gw, _execute()),
        patch("app.skills.chat_tools.extend_chat_tools", new=AsyncMock()),
        patch("app.api.chats.get_turn_stops", return_value=_StoppedOnArrival()),
    ):
        resp = await client.post(
            f"/api/v1/chats/{chat_id}/tool-calls/{pending_id}",
            headers=_h(db_user),
            json={"decision": "deny"},
        )
    assert resp.status_code == 200, resp.text
    assert gw.calls == 0
    reply = await _reply(db_session, str(chat_id))
    assert reply.id == assistant_message_id
    assert reply.ended == "stopped_by_user"
    assert reply.content == "You stopped this turn after 0 rounds."


@pytest.mark.asyncio
@pytest.mark.integration
async def test_non_streamed_send_runs_to_the_end_when_its_connection_closes(
    client: AsyncClient, db_user: User, db_session: AsyncSession
) -> None:
    """A non-streamed send does not watch its connection: only the stop call stops it.

    The server would report the disconnect once round 1 starts, if asked;
    the send never asks, and runs both rounds.
    """
    chat_id = await _new_chat(client, db_user)
    gw = _Gateway()
    with _patches(gw, _execute()):
        await _send_and_disconnect(
            chat_id,
            db_user,
            {"content": "read the file", "stream": False},
            gw,
            f"/api/v1/chats/{chat_id}/messages",
        )

    assert gw.calls == 2
    reply = await _reply(db_session, chat_id)
    assert reply.content == "The full answer."
    assert reply.ended is None
