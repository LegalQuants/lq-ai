"""The operator's agents setting, as the API reads it.

Agents are switched on for the whole install by two environment variables,
``LQ_AI_AGENTS_ENABLED`` and, while agents are a developer preview,
``LQ_AI_AGENTS_DEVELOPER_PREVIEW`` (``app.config``). Every API process reads
them when it starts, so a change takes effect on every process at its next
restart. The API refuses to start with the first set and not the second
(``app.config.assert_agents_setting``).

With agents not in effect, each agent route answers 404 to its own method,
before the caller is authenticated, with the body the framework gives an
unknown path. Routing is unchanged: another method on an agent path still
answers 405, a trailing slash still redirects (307), and the OpenAPI document
still lists the paths. The setting hides nothing; it is not a secrecy control.
"""

from __future__ import annotations

import logging
from typing import Annotated

from fastapi import Depends
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.agents.builtin import DefaultAgentWrite, store_default_agent
from app.config import Settings, get_settings

log = logging.getLogger(__name__)


def agents_in_effect(settings: Settings) -> bool:
    """True when the operator has switched agents on, preview included."""
    return settings.agents_in_effect


async def require_agents(settings: Annotated[Settings, Depends(get_settings)]) -> None:
    """Answer 404, with an unknown path's body, unless agents are in effect.

    Mounted ahead of the authentication dependency on the agents router, so
    an unauthenticated caller gets the same 404 as an authenticated one.
    """
    if not agents_in_effect(settings):
        # Starlette's own exception, as its router raises for an unknown path,
        # so the response is the same body the framework gives there.
        raise StarletteHTTPException(status_code=404)


async def store_default_agent_at_start(
    settings: Settings, db: AsyncSession
) -> DefaultAgentWrite | None:
    """Store the built-in default agent at API start, only with agents in effect.

    With agents off nothing is written, so an install that never switched
    agents on holds no agent row and the migration that added agents can
    still be downgraded. Switching agents off later leaves the row in place.
    Commits. Returns None when agents are off.
    """
    if not agents_in_effect(settings):
        return None
    result = await store_default_agent(db)
    await db.commit()
    log.info(
        "Default agent stored: version %d (%s).",
        result.version,
        "added" if result.added else "already stored",
    )
    return result
