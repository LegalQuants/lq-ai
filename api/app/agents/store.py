"""The agent store: save an agent file as a version, and read agents back.

These functions write and read ``agents`` and ``agent_versions``
(``app/models/agent.py``, migration 0080). They do not commit: the caller's
transaction owns the commit, so an audit row can ride the same boundary.

Who may reach what:

* A user's agent is readable by its owner only. Another user's agent is
  reported as not found, so an id cannot be probed.
* A built-in agent is readable by every user and is never written here:
  a save only ever looks among the caller's own agents.

Saving (:func:`save_agent_text`) takes the file text, reads it with the
agent file format in ``store`` mode, and files it under the file's ``name``
among the caller's agents that are not deleted:

* No such agent: a new agent is made, with the text as version 1.
* An active agent: the text becomes its next version, unless it is the same
  text as its newest version, which is then returned as it is.
* A retired agent: refused. A retired agent keeps its name.

A deleted agent keeps its row and name but is not found by the save, so its
name makes a new agent.

Two saves of the same agent at once are taken one after the other: each
locks the agent's row before it reads the newest version, so they never
pick the same version number. Taking that lock first, before the version
row is written, is also the order the agent's delete uses, so a save and a
delete wait for each other instead of deadlocking.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.agents.file_format import (
    AgentFileInvalid,
    AgentFileNote,
    validate_agent_file,
)
from app.errors import Conflict, NotFound
from app.models.agent import Agent, AgentVersion

CODE_AGENT_RETIRED = "agent_retired"


class AgentRetired(Conflict):
    """The file's name belongs to one of the caller's retired agents."""

    code = CODE_AGENT_RETIRED


@dataclass(frozen=True)
class SavedAgentVersion:
    """The outcome of a save. ``created`` is false when the text was the
    same as the agent's newest version and nothing was written."""

    agent: Agent
    version: AgentVersion
    created: bool
    new_agent: bool
    notices: tuple[AgentFileNote, ...]


@dataclass(frozen=True)
class VersionDescription:
    """What a list or screen shows of a version, read from its saved text."""

    title: str | None
    description: str | None


async def save_agent_text(db: AsyncSession, *, owner_id: uuid.UUID, text: str) -> SavedAgentVersion:
    """Save ``text`` as a version of the owner's agent named in the file.

    Raises :class:`AgentFileInvalid` when the file is refused and
    :class:`AgentRetired` when its name is a retired agent's.
    """
    check = validate_agent_file(text, mode="store")
    if check.agent is None:
        raise AgentFileInvalid(check.problems)
    parsed = check.agent

    # Make the agent if the owner has none by this name. Another save of the
    # same new name waits here until the first commits, then inserts nothing.
    inserted = await db.execute(
        pg_insert(Agent)
        .values(owner_id=owner_id, name=parsed.name)
        .on_conflict_do_nothing()
        .returning(Agent.id)
    )
    new_agent = inserted.scalar_one_or_none() is not None

    agent = (
        await db.execute(
            select(Agent)
            .where(
                Agent.owner_id == owner_id,
                Agent.name == parsed.name,
                Agent.state != "deleted",
            )
            .with_for_update(key_share=True)
            .execution_options(populate_existing=True)
        )
    ).scalar_one()

    if agent.state == "retired":
        raise AgentRetired(
            f"You have a retired agent named {parsed.name!r}. "
            "A retired agent keeps its name; save this file under another name.",
            details={"agent_id": str(agent.id), "name": agent.name},
        )

    newest = (
        await db.execute(
            select(AgentVersion)
            .where(AgentVersion.agent_id == agent.id)
            .order_by(AgentVersion.version.desc())
            .limit(1)
        )
    ).scalar_one_or_none()

    if newest is not None and newest.state == "active" and newest.fingerprint == parsed.fingerprint:
        return SavedAgentVersion(
            agent=agent,
            version=newest,
            created=False,
            new_agent=False,
            notices=check.notices,
        )

    version = AgentVersion(
        agent_id=agent.id,
        version=1 if newest is None else newest.version + 1,
        text=parsed.text,
        fingerprint=parsed.fingerprint,
    )
    db.add(version)
    agent.updated_at = func.now()
    await db.flush()
    await db.refresh(agent)
    await db.refresh(version)
    return SavedAgentVersion(
        agent=agent,
        version=version,
        created=True,
        new_agent=new_agent,
        notices=check.notices,
    )


async def readable_agent(db: AsyncSession, *, agent_id: uuid.UUID, user_id: uuid.UUID) -> Agent:
    """The caller's own agent, in any state, or a built-in agent.

    Raises :class:`NotFound` for an id that does not exist and for another
    user's agent alike.
    """
    agent = await db.get(Agent, agent_id)
    if agent is None or not (agent.is_builtin or agent.owner_id == user_id):
        raise NotFound("Agent not found.")
    return agent


async def agent_versions(db: AsyncSession, agent: Agent) -> list[AgentVersion]:
    """Every version of ``agent``, newest first."""
    rows = await db.execute(
        select(AgentVersion)
        .where(AgentVersion.agent_id == agent.id)
        .order_by(AgentVersion.version.desc())
    )
    return list(rows.scalars().all())


async def agent_version(db: AsyncSession, agent: Agent, version: int) -> AgentVersion:
    """One version of an agent the caller may read; :class:`NotFound` if absent."""
    row = await db.get(AgentVersion, (agent.id, version))
    if row is None:
        raise NotFound("Agent version not found.")
    return row


async def listed_agents(
    db: AsyncSession, *, user_id: uuid.UUID
) -> list[tuple[Agent, AgentVersion | None]]:
    """The agents a user's list shows, each with its newest active version.

    Built-in agents come first, then the user's own active agents, most
    recently saved first. Retired and deleted agents are left out. With no
    built-in row stored, the list holds the user's own agents only.
    """
    agents = (
        (
            await db.execute(
                select(Agent)
                .where(
                    (Agent.is_builtin.is_(True))
                    | ((Agent.owner_id == user_id) & (Agent.state == "active"))
                )
                .order_by(
                    Agent.is_builtin.desc(),
                    Agent.updated_at.desc(),
                    Agent.id.desc(),
                )
            )
        )
        .scalars()
        .all()
    )
    if not agents:
        return []

    newest_numbers = (
        select(
            AgentVersion.agent_id,
            func.max(AgentVersion.version).label("version"),
        )
        .where(
            AgentVersion.agent_id.in_([a.id for a in agents]),
            AgentVersion.state == "active",
        )
        .group_by(AgentVersion.agent_id)
        .subquery()
    )
    newest_rows = (
        (
            await db.execute(
                select(AgentVersion).join(
                    newest_numbers,
                    (AgentVersion.agent_id == newest_numbers.c.agent_id)
                    & (AgentVersion.version == newest_numbers.c.version),
                )
            )
        )
        .scalars()
        .all()
    )
    newest = {row.agent_id: row for row in newest_rows}
    return [(agent, newest.get(agent.id)) for agent in agents]


def describe_version(agent: Agent, version: AgentVersion) -> VersionDescription:
    """The title and description written in a version's saved text.

    A built-in agent's text is the file as shipped, ``version`` line
    included, so it is read in ``repo`` mode; a user's in ``store`` mode. A
    deleted version has no text, and a text the format no longer accepts is
    shown by the agent's name alone.
    """
    if version.text is None:
        return VersionDescription(title=None, description=None)
    check = validate_agent_file(version.text, mode="repo" if agent.is_builtin else "store")
    if check.agent is None:
        return VersionDescription(title=agent.name, description=None)
    return VersionDescription(title=check.agent.title, description=check.agent.description)
