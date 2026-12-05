"""The operator's agents setting, as the API reads it.

Agents are switched on for the whole install by two environment variables,
``LQ_AI_AGENTS_ENABLED`` and, while agents are a developer preview,
``LQ_AI_AGENTS_DEVELOPER_PREVIEW`` (``app.config``). Every API process reads
them when it starts, so a change takes effect on every process at its next
restart. The API refuses to start with the first set and not the second
(``app.config.assert_agents_setting``).

With agents not in effect, every agent route answers as a route that does not
exist: the framework's own 404, before the caller is authenticated, so the
answer says nothing about whether the routes are there.
"""

from __future__ import annotations

from typing import Annotated

from fastapi import Depends
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.config import Settings, get_settings


def agents_in_effect(settings: Settings) -> bool:
    """True when the operator has switched agents on, preview included."""
    return settings.agents_in_effect


async def require_agents(settings: Annotated[Settings, Depends(get_settings)]) -> None:
    """Answer 404, as for an unknown route, unless agents are in effect.

    Mounted ahead of the authentication dependency on the agents router, so
    an unauthenticated caller gets the same 404 as an authenticated one.
    """
    if not agents_in_effect(settings):
        # Starlette's own exception, as its router raises for an unknown path,
        # so the response is the same body the framework gives there.
        raise StarletteHTTPException(status_code=404)
