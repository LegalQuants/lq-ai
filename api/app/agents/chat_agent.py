"""A chat's agent: setting it, reading it, and the moves made at a turn's start.

A chat points at one saved agent version (``chats.agent_id`` and
``chats.agent_version``). Its owner sets, swaps or clears it by creating or
editing the chat; the chat stays on that version until moved. All of this
applies only with agents in effect (``app.agents.setting``).

- Setting: the agent must be the owner's own or a built-in one, not retired,
  and the version must be active. Clearing (``agent: null``) puts the chat on
  the default agent's newest active version, or leaves it with no agent when
  no default agent is stored.
- Reading: the chat's agent with its name, version and, when the agent has a
  newer active version, that version's number (``newer_version``), the
  default agent included.

The database refuses a pointer at another user's agent, at a retired agent
or at a version that is not active (migration 0081); a refusal that races a
retire or a delete is answered as a conflict.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from typing import Literal

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.agents.store import DEFAULT_AGENT_NAME, readable_agent
from app.errors import AgentRetired, Conflict, NotFound
from app.models.agent import Agent, AgentVersion
from app.models.chat import Chat


@dataclass(frozen=True)
class AgentChoice:
    """The version a chat's owner asked for."""

    agent_id: uuid.UUID
    version: int


@dataclass(frozen=True)
class ChatAgentView:
    agent_id: uuid.UUID
    name: str
    version: int
    is_default: bool
    state: Literal["active", "retired", "deleted"]
    newer_version: int | None


async def newest_default_version(db: AsyncSession) -> AgentVersion | None:
    """The built-in default agent's newest active version, if one is stored."""
    return (
        await db.execute(
            select(AgentVersion)
            .join(Agent, Agent.id == AgentVersion.agent_id)
            .where(
                Agent.is_builtin.is_(True),
                Agent.name == DEFAULT_AGENT_NAME,
                AgentVersion.state == "active",
            )
            .order_by(AgentVersion.version.desc())
            .limit(1)
        )
    ).scalar_one_or_none()


async def resolve_agent_choice(
    db: AsyncSession, *, user_id: uuid.UUID, choice: AgentChoice | None
) -> tuple[uuid.UUID | None, int | None]:
    """The pointer a chat of ``user_id`` gets for ``choice``.

    ``None`` means the default agent's newest active version, or no agent
    when none is stored. Raises :class:`NotFound` for an agent the caller
    may not read or a version that does not exist or is deleted,
    :class:`AgentRetired` for a retired agent and :class:`Conflict` for a
    withdrawn version.
    """
    if choice is None:
        default = await newest_default_version(db)
        if default is None:
            return None, None
        return default.agent_id, default.version
    agent = await readable_agent(db, agent_id=choice.agent_id, user_id=user_id)
    if agent.state == "deleted":
        raise NotFound("Agent not found.")
    if agent.state == "retired":
        raise AgentRetired("This agent is retired; no chat can be set to it.")
    version = await db.get(AgentVersion, (agent.id, choice.version))
    if version is None or version.state == "deleted":
        raise NotFound("Agent version not found.")
    if version.state != "active":
        raise Conflict("This agent version is withdrawn; choose another version.")
    return agent.id, version.version


async def set_chat_agent(
    db: AsyncSession, chat: Chat, pointer: tuple[uuid.UUID | None, int | None]
) -> None:
    """Point ``chat`` at ``pointer`` and flush.

    A database refusal (the agent retired or the version removed while the
    request ran) is answered as :class:`Conflict`; the session is rolled
    back.
    """
    chat.agent_id, chat.agent_version = pointer
    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise Conflict("The agent changed while the chat was being set; set it again.") from exc


async def chat_agent_view(db: AsyncSession, chat: Chat) -> ChatAgentView | None:
    """The chat's agent as the chat read reports it, or None with no agent."""
    if chat.agent_id is None or chat.agent_version is None:
        return None
    agent = await db.get(Agent, chat.agent_id)
    if agent is None:
        return None
    newest = (
        await db.execute(
            select(func.max(AgentVersion.version)).where(
                AgentVersion.agent_id == agent.id, AgentVersion.state == "active"
            )
        )
    ).scalar_one_or_none()
    return ChatAgentView(
        agent_id=agent.id,
        name=agent.name,
        version=chat.agent_version,
        is_default=agent.is_builtin,
        state=agent.state,  # type: ignore[arg-type]
        newer_version=newest if newest is not None and newest > chat.agent_version else None,
    )
