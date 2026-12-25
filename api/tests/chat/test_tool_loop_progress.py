"""The tool loop's progress events: names and counts, as each step starts and ends.

The scenarios and stubs are those of ``test_tool_loop_request_golden.py``.
"""

from __future__ import annotations

import json
from decimal import Decimal
from typing import Any, cast
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.autonomous.guard import ToolResult
from app.chat import tool_loop
from app.chat.tool_loop import (
    ChatToolLoop,
    LoopConfirmation,
    LoopFinal,
    LoopMcpAuth,
    LoopProgress,
    LoopRound,
    iter_chat_tool_loop,
    run_chat_tool_loop,
    skill_loaded_event,
    tool_failed_event,
    tool_finished_event,
    tool_raised_event,
)
from app.errors import (
    InternalError,
    MCPAuthorizationRequired,
    ResearchNotConfigured,
    ToolNotGranted,
    ToolTierRefused,
)
from tests.chat.test_tool_loop_request_golden import (
    SCENARIOS,
    Scenario,
    _allowlist,
    _call,
    _resp,
    loop_kwargs,
    scenario_patches,
)

READ = "mcp__s__read"


def _frames(items: list[Any]) -> list[dict[str, Any]]:
    return [i.to_frame() for i in items if isinstance(i, LoopProgress)]


async def _collect(sc: Scenario) -> tuple[list[Any], AsyncMock]:
    gateway, stack = scenario_patches(sc)
    with stack:
        items = [i async for i in iter_chat_tool_loop(MagicMock(), **loop_kwargs(sc, gateway))]
    return items, gateway


def _round(n: int, *, tools: bool = True) -> dict[str, Any]:
    return {"type": "progress", "event": "round_started", "round": n, "tools_offered": tools}


def _started(n: int, tool: str = READ) -> dict[str, Any]:
    return {"type": "progress", "event": "tool_started", "round": n, "tool": tool}


def _finished(n: int, outcome: str = "ok", tool: str = READ) -> dict[str, Any]:
    return {
        "type": "progress",
        "event": "tool_finished",
        "round": n,
        "tool": tool,
        "outcome": outcome,
    }


@pytest.mark.asyncio
async def test_events_for_two_tool_rounds_and_the_no_tools_round() -> None:
    items, _ = await _collect(SCENARIOS["two_tool_rounds_then_cap"])

    # The unknown name "nope" in round 1 runs nothing and has no event.
    assert _frames(items) == [
        _round(1),
        _started(1),
        _finished(1),
        _round(2),
        _started(2),
        _finished(2),
        _started(2),
        _finished(2),
        _round(3, tools=False),
    ]
    assert isinstance(items[-1], LoopFinal)
    assert all(isinstance(i, LoopProgress) for i in items[:-1])


@pytest.mark.parametrize(
    ("name", "expected", "kind"),
    [
        (
            # The gated delete never starts; the read after it is dropped.
            "read_then_confirmation_pause",
            [_round(1), _started(1), _finished(1), _round(2), _started(2), _finished(2)],
            LoopConfirmation,
        ),
        (
            "read_then_mcp_auth_pause",
            [
                _round(1),
                _started(1),
                _finished(1),
                _round(2),
                _started(2),
                _finished(2, "authorization_required"),
            ],
            LoopMcpAuth,
        ),
        (
            "tier_refused_then_answer",
            [_round(1), _started(1), _finished(1, "refused"), _round(2)],
            LoopFinal,
        ),
        ("resumed_at_cap", [_round(1, tools=False)], LoopFinal),
        ("all_unknown_then_synthesis", [_round(1), _round(2, tools=False)], LoopFinal),
    ],
)
@pytest.mark.asyncio
async def test_events_per_scenario(name: str, expected: list[dict[str, Any]], kind: type) -> None:
    items, _ = await _collect(SCENARIOS[name])
    assert _frames(items) == expected
    assert isinstance(items[-1], kind)


@pytest.mark.parametrize("name", sorted(SCENARIOS))
@pytest.mark.asyncio
async def test_iterated_loop_sends_the_same_requests_and_ends_the_same(name: str) -> None:
    sc = SCENARIOS[name]
    items, gateway = await _collect(sc)
    sent_iterated = [c.args[0] for c in gateway.chat_completion.call_args_list]

    gateway, stack = scenario_patches(sc)
    with stack:
        outcome = await run_chat_tool_loop(MagicMock(), **loop_kwargs(sc, gateway))
    sent_plain = [c.args[0] for c in gateway.chat_completion.call_args_list]

    assert items[-1] == outcome
    assert sent_iterated == sent_plain


@pytest.mark.asyncio
async def test_each_event_is_yielded_before_its_step_runs() -> None:
    """Events reach the caller as steps start and end, not after the round.

    At each event the test reads how many model rounds and tool calls had
    been made: a round's start is seen before its request, a tool's start
    before its call, and its end after it.
    """
    sc = SCENARIOS["two_tool_rounds_then_cap"]
    gateway, stack = scenario_patches(sc)
    seen: list[tuple[str, int, int]] = []
    with stack:
        execute = cast(AsyncMock, tool_loop.execute_tool)
        async for item in iter_chat_tool_loop(MagicMock(), **loop_kwargs(sc, gateway)):
            if isinstance(item, LoopProgress):
                seen.append((item.event, gateway.chat_completion.call_count, execute.call_count))

    assert seen == [
        ("round_started", 0, 0),
        ("tool_started", 1, 0),
        ("tool_finished", 1, 1),
        ("round_started", 1, 1),
        ("tool_started", 2, 1),
        ("tool_finished", 2, 2),
        ("tool_started", 2, 2),
        ("tool_finished", 2, 3),
        ("round_started", 2, 3),
    ]


@pytest.mark.asyncio
async def test_events_carry_no_arguments_results_or_unknown_names() -> None:
    sc = Scenario(
        [
            _resp(
                1,
                calls=[
                    _call("a1", READ, {"q": "ARG-TEXT clause 4.2"}),
                    _call("a2", "NAME-TEXT from the document", {"q": "ARG-TEXT"}),
                ],
            ),
            _resp(2, text="answer"),
        ]
    )
    result = ToolResult(data={"results": [{"text": "RESULT-TEXT"}, {"text": "RESULT-TEXT"}]})
    gateway, stack = scenario_patches(sc)
    with stack, patch("app.chat.tool_loop.execute_tool", new=AsyncMock(return_value=result)):
        items = [i async for i in iter_chat_tool_loop(MagicMock(), **loop_kwargs(sc, gateway))]

    frames = _frames(items)
    wire = json.dumps(frames)
    for text in ("ARG-TEXT", "NAME-TEXT", "RESULT-TEXT", "clause"):
        assert text not in wire
    finished = [f for f in frames if f["event"] == "tool_finished"]
    assert finished == [{**_finished(1), "result_count": 2}]
    # Only these keys ever appear on the wire.
    allowed = {"type", "event", "round", "tools_offered", "tool", "outcome", "result_count"}
    assert all(set(f) <= allowed | {"skill"} for f in frames)


@pytest.mark.asyncio
async def test_a_tool_that_raises_reports_failed_then_the_loop_fails_as_before() -> None:
    sc = Scenario([_resp(1, calls=[_call("a1", READ, {"q": "x"})])])
    failing = AsyncMock(side_effect=ResearchNotConfigured("secret detail"))
    gateway, stack = scenario_patches(sc)
    items: list[Any] = []
    with (
        stack,
        patch("app.chat.tool_loop.execute_tool", new=failing),
        pytest.raises(ResearchNotConfigured),
    ):
        async for item in iter_chat_tool_loop(MagicMock(), **loop_kwargs(sc, gateway)):
            items.append(item)
    assert _frames(items) == [_round(1), _started(1), _finished(1, "failed")]
    assert "secret detail" not in json.dumps(_frames(items))


@pytest.mark.asyncio
async def test_round_steps_end_with_the_round_and_next_round_drops_the_events() -> None:
    sc = SCENARIOS["tool_round_then_answer"]
    gateway, stack = scenario_patches(sc)
    with stack:
        loop = ChatToolLoop(MagicMock(), **loop_kwargs(sc, gateway))
        first = [i async for i in loop.round_steps()]
        second = await loop.next_round()

    assert isinstance(first[-1], LoopRound)
    assert first[-1].outcome is None
    assert [i.event for i in first[:-1] if isinstance(i, LoopProgress)] == [
        "round_started",
        "tool_started",
        "tool_finished",
    ]
    assert isinstance(second.outcome, LoopFinal)


@pytest.mark.asyncio
async def test_closing_round_steps_before_the_round_ends_fails_the_loop() -> None:
    sc = SCENARIOS["tool_round_then_answer"]
    gateway, stack = scenario_patches(sc)
    with stack:
        loop = ChatToolLoop(MagicMock(), **loop_kwargs(sc, gateway))
        steps = loop.round_steps()
        first = await steps.__anext__()
        assert isinstance(first, LoopProgress)
        await steps.aclose()
        with pytest.raises(InternalError):
            await loop.next_round()
    assert gateway.chat_completion.call_count == 0


@pytest.mark.asyncio
async def test_closing_round_steps_after_the_round_keeps_the_loop_usable() -> None:
    sc = SCENARIOS["tool_round_then_answer"]
    gateway, stack = scenario_patches(sc)
    with stack:
        loop = ChatToolLoop(MagicMock(), **loop_kwargs(sc, gateway))
        steps = loop.round_steps()
        async for item in steps:
            if isinstance(item, LoopRound):
                break
        await steps.aclose()
        final = await loop.next_round()
    assert isinstance(final.outcome, LoopFinal)


def test_tool_finished_maps_result_outcomes_and_counts() -> None:
    spec = _allowlist().specs[READ]

    def _ev(data: Any, outcome: str = "success") -> dict[str, Any]:
        result = ToolResult(cost_usd=Decimal("0"), data=data, outcome=outcome)
        return tool_finished_event(spec, result, 3).to_frame()

    # A connector's content-block list is not counted.
    assert "result_count" not in _ev([1, 2, 3])
    assert _ev({"results": []})["result_count"] == 0
    assert "result_count" not in _ev({"authority": {"results": [1]}})
    assert "result_count" not in _ev(None)
    assert _ev({"error": "x"}, "skill_tool_refused") == _finished(3, "refused")
    assert _ev([1], "gateway_error") == _finished(3, "failed")
    assert _ev([1], "skill_script_failed") == _finished(3, "failed")


@pytest.mark.parametrize(
    ("exc", "outcome"),
    [
        (ToolTierRefused(provider="s", tool="read", tier=3, ceiling=1), "refused"),
        (ToolNotGranted("no"), "refused"),
        (MCPAuthorizationRequired("s"), "authorization_required"),
        (ResearchNotConfigured("no"), "failed"),
        (RuntimeError("detail text"), "failed"),
    ],
)
def test_tool_raised_maps_exception_types(exc: BaseException, outcome: str) -> None:
    spec = _allowlist().specs[READ]
    frame = tool_raised_event(spec, exc).to_frame()
    assert frame == {"type": "progress", "event": "tool_finished", "tool": READ, "outcome": outcome}


def test_tool_failed_event_reports_failed() -> None:
    spec = _allowlist().specs[READ]
    assert tool_failed_event(spec).to_frame() == {
        "type": "progress",
        "event": "tool_finished",
        "tool": READ,
        "outcome": "failed",
    }


def test_skill_loaded_frame_carries_the_skill_name() -> None:
    assert skill_loaded_event("nda-snapshot", 2).to_frame() == {
        "type": "progress",
        "event": "skill_loaded",
        "round": 2,
        "skill": "nda-snapshot",
    }
