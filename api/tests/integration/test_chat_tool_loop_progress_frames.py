"""Integration: progress frames on the streamed send and on a resumed turn.

The real loop runs against the stub gateway of
``test_chat_tool_loop_cost_sum.py``. Each ``progress`` frame names a step
and carries counts only.
"""

from __future__ import annotations

import json as _json
import uuid
from collections.abc import AsyncIterator, Callable
from decimal import Decimal
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.autonomous.guard import ToolResult
from app.chat.tool_loop import ChatToolLoop, LoopProgress
from app.clients.gateway import GatewayClient, set_gateway_client
from app.db.session import get_db
from app.errors import MCPAuthorizationRequired, ProviderUnavailable, ToolTierRefused
from app.main import app
from app.models.chat_pending_tool_call import ChatPendingToolCall
from app.models.user import User
from app.schemas.gateway import (
    ChatCompletionChoice,
    ChatCompletionMessage,
    ChatCompletionResponse,
    ChatCompletionUsage,
)
from app.security import hash_password
from app.security.encryption import MCP_MASTER_KEY_ENV, generate_master_key
from tests.integration.test_chat_tool_loop_cost_sum import (
    _R1,
    _R2,
    _R3,
    DELETE_FN,
    SEARCH_FN,
    _frames,
    _h,
    _new_chat,
    _response,
    _send,
    _stub_turn,
)

pytestmark = [pytest.mark.asyncio, pytest.mark.integration]


@pytest.fixture(autouse=True)
def mcp_master_key(monkeypatch: pytest.MonkeyPatch) -> str:
    key = generate_master_key()
    monkeypatch.setenv(MCP_MASTER_KEY_ENV, key)
    return key


def _override_get_db(db_session: AsyncSession) -> Callable[[], AsyncIterator[AsyncSession]]:
    async def _override() -> AsyncIterator[AsyncSession]:
        yield db_session

    return _override


@pytest_asyncio.fixture
async def client(db_session: AsyncSession) -> AsyncIterator[AsyncClient]:
    app.dependency_overrides[get_db] = _override_get_db(db_session)
    gw = GatewayClient(base_url="http://test-gateway", gateway_key="test-gw-key")
    set_gateway_client(gw)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        yield ac
    set_gateway_client(None)
    await gw.aclose()
    app.dependency_overrides.pop(get_db, None)


@pytest_asyncio.fixture
async def db_user(db_session: AsyncSession) -> User:
    user = User(
        email=f"loop-progress-{uuid.uuid4().hex[:8]}@example.com",
        display_name="Loop Progress Test User",
        hashed_password=hash_password("correct-horse-battery-staple"),
        is_admin=False,
        mfa_enabled=False,
        must_change_password=False,
    )
    db_session.add(user)
    await db_session.flush()
    return user


def _steps(frames: list[dict[str, Any]]) -> list[str]:
    """Each frame as one short line: its type, or the progress event and fields."""
    out = []
    for f in frames:
        if f.get("type") != "progress":
            out.append(str(f.get("type") or "error"))
            continue
        fields = [f["event"]]
        for key in ("round", "tool", "outcome", "result_count", "tools_offered"):
            if key in f:
                fields.append(f"{key}={f[key]}")
        out.append(" ".join(fields))
    return out


async def test_streamed_send_reports_each_step_before_the_answer(
    client: AsyncClient, db_user: User
) -> None:
    chat_id = await _new_chat(client, db_user)
    with _stub_turn([_response(_R1, tool_call=SEARCH_FN), _response(_R2, text="Answer.")]):
        resp = await _send(client, db_user, chat_id, stream=True)

    frames = _frames(resp.content)
    assert _steps(frames) == [
        "start",
        "round_started round=1 tools_offered=True",
        f"tool_started round=1 tool={SEARCH_FN}",
        f"tool_finished round=1 tool={SEARCH_FN} outcome=ok result_count=0",
        "round_started round=2 tools_offered=True",
        "delta",
        "complete",
    ]
    message_id = frames[0]["lq_ai_message_id"]
    assert all(f["lq_ai_message_id"] == message_id for f in frames if f.get("type") == "progress")


async def test_streamed_send_reports_the_no_tools_round_at_the_cap(
    client: AsyncClient, db_user: User
) -> None:
    chat_id = await _new_chat(client, db_user)
    with _stub_turn(
        [
            _response(_R1, tool_call=SEARCH_FN),
            _response(_R2, tool_call=SEARCH_FN),
            _response(_R3, text="Summary."),
        ],
        cap=2,
    ):
        resp = await _send(client, db_user, chat_id, stream=True)

    rounds = [s for s in _steps(_frames(resp.content)) if s.startswith("round_started")]
    assert rounds == [
        "round_started round=1 tools_offered=True",
        "round_started round=2 tools_offered=True",
        "round_started round=3 tools_offered=False",
    ]


async def test_streamed_send_pause_reports_no_start_for_the_gated_call(
    client: AsyncClient, db_user: User
) -> None:
    chat_id = await _new_chat(client, db_user)
    with _stub_turn([_response(_R1, tool_call=DELETE_FN)]):
        resp = await _send(client, db_user, chat_id, stream=True)

    assert _steps(_frames(resp.content)) == [
        "start",
        "round_started round=1 tools_offered=True",
        "tool_confirmation_required",
    ]


async def test_streamed_send_frames_carry_no_arguments_results_or_unknown_names(
    client: AsyncClient, db_user: User
) -> None:
    calls = [
        {
            "id": "c1",
            "type": "function",
            "function": {"name": SEARCH_FN, "arguments": _json.dumps({"q": "ARG-TEXT"})},
        },
        {
            "id": "c2",
            "type": "function",
            "function": {"name": "NAME-TEXT", "arguments": _json.dumps({"q": "ARG-TEXT"})},
        },
    ]
    first = ChatCompletionResponse(
        id="r1",
        created=1_700_000_000,
        model="m",
        choices=[
            ChatCompletionChoice(
                index=0,
                finish_reason="tool_calls",
                message=ChatCompletionMessage(role="assistant", content=None, tool_calls=calls),
            )
        ],
        usage=ChatCompletionUsage(prompt_tokens=1, completion_tokens=1, total_tokens=2),
        routed_inference_tier=3,
        routed_provider="p",
    )
    result = ToolResult(
        cost_usd=Decimal("0"), data={"results": [{"case_name": "RESULT-TEXT"}]}, outcome="success"
    )
    chat_id = await _new_chat(client, db_user)
    with (
        _stub_turn([first, _response(_R2, text="Answer.")]),
        patch("app.chat.tool_loop.execute_tool", new=AsyncMock(return_value=result)),
    ):
        resp = await _send(client, db_user, chat_id, stream=True)

    progress = [f for f in _frames(resp.content) if f.get("type") == "progress"]
    wire = _json.dumps(progress)
    for text in ("ARG-TEXT", "NAME-TEXT", "RESULT-TEXT"):
        assert text not in wire
    assert [f.get("result_count") for f in progress if f["event"] == "tool_finished"] == [1]


async def _pause(client: AsyncClient, user: User, db: AsyncSession) -> tuple[str, uuid.UUID]:
    chat_id = await _new_chat(client, user)
    with _stub_turn([_response(_R1, tool_call=DELETE_FN)]):
        await _send(client, user, chat_id, stream=True)
    pending = (
        (
            await db.execute(
                select(ChatPendingToolCall).where(ChatPendingToolCall.chat_id == uuid.UUID(chat_id))
            )
        )
        .scalars()
        .one()
    )
    return chat_id, pending.id


async def test_resumed_turn_reports_the_approved_call_then_each_round(
    client: AsyncClient, db_user: User, db_session: AsyncSession
) -> None:
    chat_id, pending_id = await _pause(client, db_user, db_session)
    with _stub_turn([_response(_R2, tool_call=SEARCH_FN), _response(_R3, text="Done.")]):
        resp = await client.post(
            f"/api/v1/chats/{chat_id}/tool-calls/{pending_id}",
            headers=_h(db_user),
            json={"decision": "approve"},
        )
    assert resp.status_code == 200, resp.text

    # The approved call runs before the loop, outside any round.
    assert _steps(_frames(resp.content)) == [
        "start",
        f"tool_started tool={DELETE_FN}",
        f"tool_finished tool={DELETE_FN} outcome=ok result_count=0",
        "round_started round=1 tools_offered=True",
        f"tool_started round=1 tool={SEARCH_FN}",
        f"tool_finished round=1 tool={SEARCH_FN} outcome=ok result_count=0",
        "round_started round=2 tools_offered=True",
        "delta",
        "complete",
    ]


async def test_resumed_turn_reports_a_failed_approved_call(
    client: AsyncClient, db_user: User, db_session: AsyncSession
) -> None:
    chat_id, pending_id = await _pause(client, db_user, db_session)
    with (
        _stub_turn([_response(_R2, text="Could not delete.")]),
        patch(
            "app.chat.tool_loop.execute_tool",
            new=AsyncMock(side_effect=RuntimeError("DETAIL-TEXT")),
        ),
    ):
        resp = await client.post(
            f"/api/v1/chats/{chat_id}/tool-calls/{pending_id}",
            headers=_h(db_user),
            json={"decision": "approve"},
        )
    assert resp.status_code == 200, resp.text
    steps = _steps(_frames(resp.content))
    assert steps[:4] == [
        "start",
        f"tool_started tool={DELETE_FN}",
        f"tool_finished tool={DELETE_FN} outcome=failed",
        "round_started round=1 tools_offered=True",
    ]
    assert "DETAIL-TEXT" not in resp.text


@pytest.mark.parametrize(
    "exc",
    [
        MCPAuthorizationRequired("cl-prod"),
        ToolTierRefused(provider="cl-prod", tool="delete", tier=3, ceiling=1),
    ],
    ids=["authorization_required", "tier_refused"],
)
async def test_resumed_turn_reports_failed_for_any_exception_on_the_approved_call(
    client: AsyncClient, db_user: User, db_session: AsyncSession, exc: Exception
) -> None:
    chat_id, pending_id = await _pause(client, db_user, db_session)
    with (
        _stub_turn([_response(_R2, text="Could not delete.")]),
        patch("app.chat.tool_loop.execute_tool", new=AsyncMock(side_effect=exc)),
    ):
        resp = await client.post(
            f"/api/v1/chats/{chat_id}/tool-calls/{pending_id}",
            headers=_h(db_user),
            json={"decision": "approve"},
        )
    assert resp.status_code == 200, resp.text
    steps = _steps(_frames(resp.content))
    assert steps[:4] == [
        "start",
        f"tool_started tool={DELETE_FN}",
        f"tool_finished tool={DELETE_FN} outcome=failed",
        "round_started round=1 tools_offered=True",
    ]


async def test_streamed_send_gateway_error_follows_the_progress_frames(
    client: AsyncClient, db_user: User
) -> None:
    chat_id = await _new_chat(client, db_user)
    with _stub_turn([ProviderUnavailable("down")]):
        resp = await _send(client, db_user, chat_id, stream=True)

    assert _steps(_frames(resp.content)) == [
        "start",
        "round_started round=1 tools_offered=True",
        "error",
    ]
    data_lines = [
        line.strip()
        for line in resp.content.decode("utf-8").splitlines()
        if line.strip().startswith("data: ")
    ]
    assert data_lines[-1] == "data: [DONE]"


async def test_denied_call_has_no_tool_events(
    client: AsyncClient, db_user: User, db_session: AsyncSession
) -> None:
    chat_id, pending_id = await _pause(client, db_user, db_session)
    with _stub_turn([_response(_R2, text="Not deleted.")]):
        resp = await client.post(
            f"/api/v1/chats/{chat_id}/tool-calls/{pending_id}",
            headers=_h(db_user),
            json={"decision": "deny"},
        )
    assert resp.status_code == 200, resp.text
    assert _steps(_frames(resp.content)) == [
        "start",
        "round_started round=1 tools_offered=True",
        "delta",
        "complete",
    ]


_VOLATILE = {
    "id",
    "lq_ai_message_id",
    "message_id",
    "chat_id",
    "created",
    "created_at",
    "updated_at",
}


def _without_volatile(value: Any) -> Any:
    """``value`` with ids and timestamps removed, at any depth."""
    if isinstance(value, dict):
        return {k: _without_volatile(v) for k, v in value.items() if k not in _VOLATILE}
    if isinstance(value, list):
        return [_without_volatile(v) for v in value]
    return value


async def test_non_streaming_send_body_is_the_same_with_progress_events_dropped(
    client: AsyncClient, db_user: User
) -> None:
    turn = [_response(_R1, tool_call=SEARCH_FN), _response(_R2, text="Answer.")]

    chat_id = await _new_chat(client, db_user)
    with _stub_turn(list(turn)):
        resp = await _send(client, db_user, chat_id, stream=False)
    assert resp.headers["content-type"].startswith("application/json")

    # The same turn, with every progress event dropped inside the loop.
    real_round_steps = ChatToolLoop.round_steps

    async def _rounds_only(self: ChatToolLoop) -> AsyncIterator[Any]:
        async for item in real_round_steps(self):
            if not isinstance(item, LoopProgress):
                yield item

    other_chat_id = await _new_chat(client, db_user)
    with (
        _stub_turn(list(turn)),
        patch.object(ChatToolLoop, "round_steps", _rounds_only),
    ):
        baseline = await _send(client, db_user, other_chat_id, stream=False)

    body = _without_volatile(resp.json())
    assert body == _without_volatile(baseline.json())
    assert sorted(body) == [
        "applied_file_ids",
        "applied_skills",
        "attached_skill_names",
        "citations",
        "cost_estimate",
        "mcp_authorization_required",
        "message",
        "pending_tool_call",
        "routed_inference_tier",
        "routed_provider",
        "skipped_matter_skills",
        "slash_unresolved",
    ]
    assert body["message"]["content"] == "Answer."
    assert "progress" not in resp.text
