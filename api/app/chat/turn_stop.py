"""Stopping a tool-loop turn between rounds.

A running tool-loop turn holds a :class:`TurnStop`. Two things can set it:
the stop call (``POST /chats/{chat_id}/stop``, reason ``stopped_by_user``)
and the client's connection closing on a streamed turn (reason
``connection_closed``). The first reason set wins. The loop reads it before
each round (:func:`app.chat.tool_loop.iter_chat_tool_loop`): the round in
flight always finishes, a tool call is never cut half-way, and no further
round starts.

:class:`TurnStops` is the only thing the stop route and the send paths use
to find a running turn. :class:`InProcessTurnStops`, the one implementation,
keeps the running turns in this API process's memory, so a stop call reaches
a turn only when it lands on the process that runs the turn. That holds for
an install with one API process (the Compose stack, and the Helm chart's
default of one API replica); with more, a stop call that lands on another
process finds no running turn.
"""

from __future__ import annotations

import asyncio
import contextlib
import threading
import uuid
from collections.abc import AsyncGenerator, AsyncIterator
from typing import Any, Literal, Protocol

from starlette.responses import StreamingResponse
from starlette.types import Message, Receive, Scope, Send

StopReason = Literal["stopped_by_user", "connection_closed"]


class TurnStop:
    """The stop state of one running turn.

    ``reason`` is ``None`` until a stop is asked for; then it holds the
    first reason given and never changes.
    """

    def __init__(self, *, chat_id: uuid.UUID, user_id: uuid.UUID) -> None:
        self.chat_id = chat_id
        self.user_id = user_id
        self._reason: StopReason | None = None

    @property
    def reason(self) -> StopReason | None:
        """Why the turn was asked to stop, or ``None``."""
        return self._reason

    def request(self, reason: StopReason) -> None:
        """Ask the turn to stop at its next round boundary. The first reason wins."""
        if self._reason is None:
            self._reason = reason


class TurnStops(Protocol):
    """Where running turns are registered and found by the stop call."""

    def register(self, *, chat_id: uuid.UUID, user_id: uuid.UUID) -> TurnStop:
        """Register a turn that is starting and return its stop state."""
        ...

    def add(self, stop: TurnStop) -> None:
        """Register a turn whose stop state was made beforehand."""
        ...

    def release(self, stop: TurnStop) -> None:
        """Forget a turn that has ended. Releasing twice is harmless."""
        ...

    def stop(self, *, chat_id: uuid.UUID, user_id: uuid.UUID) -> int:
        """Ask every running turn ``user_id`` started in ``chat_id`` to stop.

        Returns how many running turns were found.
        """
        ...


class InProcessTurnStops:
    """:class:`TurnStops` held in this process's memory (see the module docstring)."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._running: dict[uuid.UUID, list[TurnStop]] = {}

    def register(self, *, chat_id: uuid.UUID, user_id: uuid.UUID) -> TurnStop:
        stop = TurnStop(chat_id=chat_id, user_id=user_id)
        self.add(stop)
        return stop

    def add(self, stop: TurnStop) -> None:
        with self._lock:
            self._running.setdefault(stop.chat_id, []).append(stop)

    def release(self, stop: TurnStop) -> None:
        with self._lock:
            turns = self._running.get(stop.chat_id)
            if turns is None:
                return
            remaining = [t for t in turns if t is not stop]
            if remaining:
                self._running[stop.chat_id] = remaining
            else:
                del self._running[stop.chat_id]

    def stop(self, *, chat_id: uuid.UUID, user_id: uuid.UUID) -> int:
        with self._lock:
            turns = [t for t in self._running.get(chat_id, []) if t.user_id == user_id]
        for turn in turns:
            turn.request("stopped_by_user")
        return len(turns)


_turn_stops: TurnStops = InProcessTurnStops()


def get_turn_stops() -> TurnStops:
    """The process's :class:`TurnStops`."""
    return _turn_stops


async def registered_while_running(
    frames: AsyncIterator[bytes], stops: TurnStops, stop: TurnStop
) -> AsyncGenerator[bytes, None]:
    """Relay ``frames`` with ``stop`` registered, from the first frame asked for.

    The turn is registered only once the body starts, so a response that
    is never sent leaves nothing registered, and it is released however
    the stream ends.
    """
    stops.add(stop)
    try:
        async for frame in frames:
            yield frame
    finally:
        stops.release(stop)


class TurnStreamingResponse(StreamingResponse):
    """A streamed tool-loop turn that outlives its connection.

    Starlette's :class:`StreamingResponse` cancels the body when the client
    disconnects, which would cut the turn off wherever it was. This one
    keeps the body running instead: it notes the disconnect on the turn's
    :class:`TurnStop` (reason ``connection_closed``) and drops every frame
    after it. The loop then stops at its next round boundary, and the body
    saves the stopped reply as it saves any other.
    """

    def __init__(self, content: AsyncIterator[bytes], *, stop: TurnStop, **kwargs: Any) -> None:
        super().__init__(content, **kwargs)
        self._turn_stop = stop

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        closed = False

        def _closed() -> None:
            nonlocal closed
            closed = True
            self._turn_stop.request("connection_closed")

        async def _send(message: Message) -> None:
            if closed:
                return
            try:
                await send(message)
            except OSError:
                _closed()

        async def _listen() -> None:
            while True:
                message = await receive()
                if message["type"] == "http.disconnect":
                    _closed()
                    return

        listener = asyncio.create_task(_listen())
        try:
            await self.stream_response(_send)
        finally:
            listener.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await listener
        if self.background is not None:
            await self.background()
