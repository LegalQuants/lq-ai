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
  text as its newest active version, which is then returned as it is.
* A retired agent: refused. A retired agent keeps its name.

A built-in agent's name is refused: the default agent's name is reserved
even before its row is stored. A deleted agent keeps its row and name but
is not found by the save, so its name makes a new agent; that includes an
agent deleted while the save runs, after its insert found the name taken.

Two saves of the same agent at once are taken one after the other: each
locks the agent's row (``FOR NO KEY UPDATE``) before it reads the newest
version, so they never pick the same version number. A delete that locks
the agent's row ``FOR UPDATE`` before anything else waits for an open save,
and a save waits for an open delete, so neither deadlocks.

Reading does not check stored text again: it was checked when it was saved.
Lists and screens read only the front matter, for the title and description.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import Final

import yaml
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.agents.file_format import (
    MAX_FRONT_MATTER_BYTES,
    AgentFileInvalid,
    AgentFileNote,
    normalise_line_endings,
    validate_agent_file,
)
from app.errors import AgentNameReserved, AgentRetired, AgentSaveConflict, NotFound
from app.models.agent import Agent, AgentVersion

DEFAULT_AGENT_NAME: Final = "lq-ai"
"""The built-in default agent's name. Reserved even before its row is stored."""

# Enough characters to hold a whole front matter and its two "---" lines in
# the usual case: a character is at least one byte, and a front matter is
# at most MAX_FRONT_MATTER_BYTES bytes. A delimiter line padded with white
# space can push the closing line past the cut; such a version is read in
# full (agent_version_heads).
_HEAD_CHARS: Final = MAX_FRONT_MATTER_BYTES + 16


@dataclass(frozen=True)
class SavedAgentVersion:
    """The outcome of a save. ``created`` is false when the text was the
    same as the agent's newest active version and nothing was written."""

    agent: Agent
    version: AgentVersion
    created: bool
    new_agent: bool
    notices: tuple[AgentFileNote, ...]


@dataclass(frozen=True)
class VersionHead:
    """A version's columns and the start of its text (``None`` if deleted)."""

    version: int
    state: str
    fingerprint: str
    created_at: datetime
    head: str | None


@dataclass(frozen=True)
class VersionDescription:
    """What a list or screen shows of a version, read from its saved text."""

    title: str | None
    description: str | None


async def reserved_agent_names(db: AsyncSession) -> frozenset[str]:
    """Names no user's agent may take: the default agent's, and every stored
    built-in agent's. Holds before any built-in row is stored."""
    stored = (await db.execute(select(Agent.name).where(Agent.is_builtin.is_(True)))).scalars()
    return frozenset({DEFAULT_AGENT_NAME, *stored})


async def _insert_and_lock(
    db: AsyncSession, *, owner_id: uuid.UUID, name: str
) -> tuple[Agent, bool] | None:
    """Make the owner's agent of this name if there is none, then lock it.

    Returns the locked agent and whether this call made it, or ``None`` when
    the agent the insert found was deleted before it could be locked.
    Another save of the same new name waits at the insert until the first
    commits, then inserts nothing.
    """
    inserted = await db.execute(
        pg_insert(Agent)
        .values(owner_id=owner_id, name=name)
        .on_conflict_do_nothing()
        .returning(Agent.id)
    )
    made = inserted.scalar_one_or_none() is not None
    agent = (
        await db.execute(
            select(Agent)
            .where(
                Agent.owner_id == owner_id,
                Agent.name == name,
                Agent.state != "deleted",
            )
            .with_for_update(key_share=True)
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    return None if agent is None else (agent, made)


async def save_agent_text(db: AsyncSession, *, owner_id: uuid.UUID, text: str) -> SavedAgentVersion:
    """Save ``text`` as a version of the owner's agent named in the file.

    Raises :class:`AgentFileInvalid` when the file is refused,
    :class:`AgentNameReserved` when its name is a built-in agent's,
    :class:`AgentRetired` when it is a retired agent's, and
    :class:`AgentSaveConflict` when the agent it found was deleted on both
    tries.
    """
    check = validate_agent_file(text, mode="store")
    if check.agent is None:
        raise AgentFileInvalid(check.problems)
    parsed = check.agent

    if parsed.name in await reserved_agent_names(db):
        raise AgentNameReserved(
            f"{parsed.name!r} is the name of an agent built in to LQ.AI. "
            "Save this file under another name.",
            details={"name": parsed.name},
        )

    # If the agent the insert found is deleted before the lock is taken, its
    # name is free again, and the second try makes a new agent.
    locked = await _insert_and_lock(db, owner_id=owner_id, name=parsed.name)
    if locked is None:
        locked = await _insert_and_lock(db, owner_id=owner_id, name=parsed.name)
    if locked is None:
        raise AgentSaveConflict(
            "The agent changed while it was being saved. Save it again.",
            details={"name": parsed.name},
        )
    agent, new_agent = locked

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


async def agent_version_heads(db: AsyncSession, agent: Agent) -> list[VersionHead]:
    """Every version of ``agent``, newest first, with only the start of its
    text: enough for the front matter, not the instructions."""
    rows = await db.execute(
        select(
            AgentVersion.version,
            AgentVersion.state,
            AgentVersion.fingerprint,
            AgentVersion.created_at,
            func.left(AgentVersion.text, _HEAD_CHARS),
        )
        .where(AgentVersion.agent_id == agent.id)
        .order_by(AgentVersion.version.desc())
    )
    heads = [
        VersionHead(version=v, state=st, fingerprint=fp, created_at=at, head=head)
        for v, st, fp, at, head in rows.all()
    ]
    # The delimiter lines may carry any amount of trailing white space,
    # which the front matter's limit does not count, so a cut can end
    # before the closing line. Those versions are read in full.
    # The last line of a cut may itself be cut, so a closing line is trusted
    # only among the lines before it.
    cut_short = [
        h.version
        for h in heads
        if h.head is not None
        and len(h.head) >= _HEAD_CHARS
        and _closing_line(normalise_line_endings(h.head).split("\n")[:-1]) is None
    ]
    if not cut_short:
        return heads
    full = await _full_texts(db, agent, cut_short)
    return [
        VersionHead(
            version=h.version,
            state=h.state,
            fingerprint=h.fingerprint,
            created_at=h.created_at,
            head=full.get(h.version, h.head),
        )
        for h in heads
    ]


async def _full_texts(db: AsyncSession, agent: Agent, versions: list[int]) -> dict[int, str | None]:
    """The whole saved text of some versions of ``agent``."""
    rows = await db.execute(
        select(AgentVersion.version, AgentVersion.text).where(
            AgentVersion.agent_id == agent.id, AgentVersion.version.in_(versions)
        )
    )
    return {row.version: row.text for row in rows}


def _closing_line(lines: list[str]) -> int | None:
    """The index of the line that closes the front matter, if there is one."""
    if not lines or lines[0].rstrip(" \t") != "---":
        return None
    return next((i for i in range(1, len(lines)) if lines[i].rstrip(" \t") == "---"), None)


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


def describe_text(name: str, text: str | None) -> VersionDescription:
    """The title and description in a saved text's front matter.

    Only the front matter is read; the text was checked when it was saved.
    ``title`` falls back to the agent's name, as in the file format. A
    deleted version has no text. A front matter that cannot be read is shown
    by the name alone.
    """
    if text is None:
        return VersionDescription(title=None, description=None)
    lines = normalise_line_endings(text).split("\n")
    close = _closing_line(lines)
    if close is None:
        return VersionDescription(title=name, description=None)
    try:
        data = yaml.safe_load("\n".join(lines[1:close]))
    except yaml.YAMLError:
        return VersionDescription(title=name, description=None)
    if not isinstance(data, dict):
        return VersionDescription(title=name, description=None)
    title = data.get("title")
    description = data.get("description")
    return VersionDescription(
        title=title if isinstance(title, str) and title.strip() else name,
        description=description if isinstance(description, str) else None,
    )
