"""A stand-in for ``iter_chat_tool_loop`` in tests that stub the loop's outcome."""

from __future__ import annotations

from collections.abc import AsyncGenerator, Callable
from typing import Any
from unittest.mock import AsyncMock


def loop_iter(outcome: AsyncMock) -> Callable[..., AsyncGenerator[Any, None]]:
    """Yield what ``outcome`` returns when called with the loop's arguments.

    ``outcome`` is the ``AsyncMock`` a test would have put in place of
    ``run_chat_tool_loop``; it is called once, with the same arguments, so
    its ``return_value``, ``side_effect`` and call records work as before.
    """

    async def _iter(*args: Any, **kwargs: Any) -> AsyncGenerator[Any, None]:
        yield await outcome(*args, **kwargs)

    return _iter
