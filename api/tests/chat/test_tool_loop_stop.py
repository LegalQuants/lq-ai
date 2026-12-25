"""Stopping the tool loop between rounds (``TurnStop`` read by both drivers).

The scenarios and stubs are those of ``test_tool_loop_request_golden.py``.
A stop is asked for from inside a round (the gateway stub sets it when the
round's request is sent), so the tests show that the round in flight
finishes, its tool calls run, and no further round starts.
"""

from __future__ import annotations

import asyncio
import uuid
from collections.abc import AsyncIterator, MutableMapping
from typing import Any, cast
from unittest.mock import AsyncMock

import pytest

from app.chat import tool_loop
from app.chat.tool_loop import (
    LoopFinal,
    LoopProgress,
    LoopStopped,
    iter_chat_tool_loop,
    run_chat_tool_loop,
    stopped_reply_text,
)
from app.chat.turn_stop import (
    InProcessTurnStops,
    StopReason,
    TurnStop,
    TurnStreamingResponse,
    registered_while_running,
)
from tests.chat.test_tool_loop_request_golden import (
    SCENARIOS,
    Scenario,
    _call,
    _resp,
    loop_kwargs,
    scenario_patches,
)

CHAT = uuid.UUID(int=10)
USER = uuid.UUID(int=20)


def _stop() -> TurnStop:
    return TurnStop(chat_id=CHAT, user_id=USER)


def _stop_during_round(gateway: AsyncMock, stop: TurnStop, round_number: int) -> None:
    """Ask for a stop while round ``round_number``'s request is being answered."""
    responses = list(gateway.chat_completion.side_effect)
    sent = 0

    async def _answer(*_a: Any, **_k: Any) -> Any:
        nonlocal sent
        sent += 1
        if sent == round_number:
            stop.request("stopped_by_user")
        return responses[sent - 1]

    gateway.chat_completion.side_effect = _answer


@pytest.mark.asyncio
async def test_stop_asked_for_mid_round_lets_the_round_finish_then_ends_the_turn() -> None:
    sc = SCENARIOS["two_tool_rounds_then_cap"]
    gateway, stack = scenario_patches(sc)
    stop = _stop()
    _stop_during_round(gateway, stop, 1)
    with stack:
        outcome = await run_chat_tool_loop(
            AsyncMock(), **loop_kwargs(sc, gateway), chat_id=CHAT, stop=stop
        )
        executed = cast(AsyncMock, tool_loop.execute_tool).await_count

    # Round 1 ran in full, its one known tool call included; round 2 never started.
    assert gateway.chat_completion.await_count == 1
    assert executed == 1
    assert isinstance(outcome, LoopStopped)
    assert isinstance(outcome, LoopFinal)
    assert outcome.reason == "stopped_by_user"
    assert outcome.rounds == 1
    assert outcome.text == "You stopped this turn after 1 round."
    assert outcome.usage is not None
    assert (outcome.usage_prompt, outcome.usage_completion) == (10, 1)
    assert outcome.usage.cost_micros == 1_000
    assert (outcome.tier, outcome.provider, outcome.model) == (2, "p", "m")
    assert outcome.calls_used == 1


@pytest.mark.asyncio
async def test_stopped_reply_keeps_text_the_model_already_wrote() -> None:
    sc = Scenario(
        [
            _resp(1, calls=[_call("a1", "mcp__s__read", {"q": "x"})], text="Looking it up."),
            _resp(2, calls=[_call("b1", "mcp__s__read", {"q": "y"})], text="One more."),
            _resp(3, text="never sent"),
        ]
    )
    gateway, stack = scenario_patches(sc)
    stop = _stop()
    _stop_during_round(gateway, stop, 2)
    with stack:
        outcome = await run_chat_tool_loop(AsyncMock(), **loop_kwargs(sc, gateway), stop=stop)

    assert gateway.chat_completion.await_count == 2
    assert isinstance(outcome, LoopStopped)
    assert outcome.text == "You stopped this turn after 2 rounds.\n\nLooking it up.\n\nOne more."


@pytest.mark.asyncio
async def test_round_in_flight_that_answers_stands_as_completed() -> None:
    sc = SCENARIOS["tool_round_then_answer"]
    gateway, stack = scenario_patches(sc)
    stop = _stop()
    _stop_during_round(gateway, stop, 2)
    with stack:
        outcome = await run_chat_tool_loop(AsyncMock(), **loop_kwargs(sc, gateway), stop=stop)

    assert type(outcome) is LoopFinal
    assert outcome.text == "answer"


@pytest.mark.asyncio
async def test_stop_before_the_first_round_sends_nothing() -> None:
    sc = SCENARIOS["tool_round_then_answer"]
    gateway, stack = scenario_patches(sc)
    stop = _stop()
    stop.request("connection_closed")
    with stack:
        outcome = await run_chat_tool_loop(AsyncMock(), **loop_kwargs(sc, gateway), stop=stop)

    assert gateway.chat_completion.await_count == 0
    assert isinstance(outcome, LoopStopped)
    assert outcome.reason == "connection_closed"
    assert outcome.rounds == 0
    assert (outcome.tier, outcome.provider, outcome.model) == (None, None, None)
    assert outcome.text == "This turn stopped after 0 rounds because the connection closed."


@pytest.mark.asyncio
async def test_resumed_turn_counts_rounds_before_the_pause() -> None:
    sc = SCENARIOS["resumed_with_usage"]
    gateway, stack = scenario_patches(sc)
    stop = _stop()
    _stop_during_round(gateway, stop, 1)
    with stack:
        outcome = await run_chat_tool_loop(AsyncMock(), **loop_kwargs(sc, gateway), stop=stop)

    assert gateway.chat_completion.await_count == 1
    assert isinstance(outcome, LoopStopped)
    assert outcome.rounds == 2
    assert outcome.text.startswith("You stopped this turn after 2 rounds.")


@pytest.mark.asyncio
async def test_streaming_driver_yields_the_round_then_the_stopped_outcome() -> None:
    sc = SCENARIOS["two_tool_rounds_then_cap"]
    gateway, stack = scenario_patches(sc)
    stop = _stop()
    _stop_during_round(gateway, stop, 1)
    items: list[Any] = []
    with stack:
        async for item in iter_chat_tool_loop(AsyncMock(), **loop_kwargs(sc, gateway), stop=stop):
            items.append(item)

    events = [i.event for i in items if isinstance(i, LoopProgress)]
    assert events == ["round_started", "tool_started", "tool_finished"]
    assert isinstance(items[-1], LoopStopped)
    assert items[-1].rounds == 1


@pytest.mark.asyncio
async def test_no_stop_runs_the_turn_as_before() -> None:
    sc = SCENARIOS["two_tool_rounds_then_cap"]
    gateway, stack = scenario_patches(sc)
    with stack:
        outcome = await run_chat_tool_loop(AsyncMock(), **loop_kwargs(sc, gateway), stop=_stop())

    assert type(outcome) is LoopFinal
    assert outcome.text == "synthesised"
    assert gateway.chat_completion.await_count == 3


@pytest.mark.parametrize(
    ("reason", "rounds", "written", "expected"),
    [
        ("stopped_by_user", 1, "", "You stopped this turn after 1 round."),
        ("stopped_by_user", 3, "  partial  ", "You stopped this turn after 3 rounds.\n\npartial"),
        (
            "connection_closed",
            2,
            "",
            "This turn stopped after 2 rounds because the connection closed.",
        ),
    ],
)
def test_stopped_reply_text(reason: StopReason, rounds: int, written: str, expected: str) -> None:
    assert stopped_reply_text(reason, rounds, written) == expected


def test_first_stop_reason_wins() -> None:
    stop = _stop()
    assert stop.reason is None
    stop.request("connection_closed")
    stop.request("stopped_by_user")
    assert stop.reason == "connection_closed"


def test_registry_stops_only_the_callers_turns_in_that_chat() -> None:
    stops = InProcessTurnStops()
    other_user = uuid.UUID(int=21)
    other_chat = uuid.UUID(int=11)
    mine = stops.register(chat_id=CHAT, user_id=USER)
    theirs = stops.register(chat_id=CHAT, user_id=other_user)
    elsewhere = stops.register(chat_id=other_chat, user_id=USER)

    assert stops.stop(chat_id=CHAT, user_id=USER) == 1
    assert mine.reason == "stopped_by_user"
    assert theirs.reason is None
    assert elsewhere.reason is None


def test_released_turn_is_no_longer_found() -> None:
    stops = InProcessTurnStops()
    stop = stops.register(chat_id=CHAT, user_id=USER)
    stops.release(stop)
    stops.release(stop)
    assert stops.stop(chat_id=CHAT, user_id=USER) == 0
    assert stop.reason is None


async def _frames(log: list[str]) -> AsyncIterator[bytes]:
    for frame in (b"a", b"b", b"c"):
        log.append(frame.decode())
        yield frame


@pytest.mark.asyncio
async def test_body_that_never_starts_registers_nothing() -> None:
    stops = InProcessTurnStops()
    body = registered_while_running(_frames([]), stops, _stop())
    await body.aclose()
    assert stops.stop(chat_id=CHAT, user_id=USER) == 0


@pytest.mark.asyncio
async def test_body_is_registered_while_it_runs_and_released_after() -> None:
    stops = InProcessTurnStops()
    stop = _stop()
    body = registered_while_running(_frames([]), stops, stop)
    assert await body.__anext__() == b"a"
    assert stops.stop(chat_id=CHAT, user_id=USER) == 1
    assert stop.reason == "stopped_by_user"
    await body.aclose()
    assert stops.stop(chat_id=CHAT, user_id=USER) == 0


@pytest.mark.asyncio
async def test_send_that_fails_marks_the_connection_closed_and_the_body_runs_on() -> None:
    """A server that raises on send, instead of reporting a disconnect."""
    stop = _stop()
    produced: list[str] = []
    response = TurnStreamingResponse(_frames(produced), stop=stop)
    sent: list[MutableMapping[str, Any]] = []
    never = asyncio.Event()

    async def receive() -> MutableMapping[str, Any]:
        await never.wait()
        return {"type": "http.disconnect"}

    async def send(message: MutableMapping[str, Any]) -> None:
        if message["type"] == "http.response.body" and message.get("body") == b"b":
            raise OSError("connection reset")
        sent.append(message)

    await response({"type": "http"}, receive, send)

    assert stop.reason == "connection_closed"
    # Every frame was still produced; nothing was sent after the failed send.
    assert produced == ["a", "b", "c"]
    assert [m.get("body") for m in sent if m["type"] == "http.response.body"] == [b"a"]
