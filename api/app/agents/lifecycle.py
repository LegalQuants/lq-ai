"""Retiring and deleting agents and versions, and moving the chats on them.

These functions write ``agents``, ``agent_versions`` and ``chats`` in the
order docs/db-schema.md gives for migration 0083's triggers. Like the
store's save, they do not commit: the caller's transaction owns the commit,
so the audit rows ride the same boundary.

* **Retiring** an agent takes it out of the lists and out of new chats.
  Chats already on it are not moved here.
* **Deleting** a version, or a whole agent, removes the text and keeps the
  row, the fingerprint and the agent's name, so old replies still say who
  answered. A version that answered in an ordinary chat of a matter that is
  still open is not deleted while that matter is open
  (:class:`AgentInOpenMatter`); a try, which runs in a hidden chat, does not
  count. The hidden try chats that ran the version are removed with it;
  deleting an agent removes all of its try chats. The delete locks the
  version rows before it checks for open matters, so a reply naming the
  version either commits before the check, which then finds it, or waits
  for the delete to commit. A turn already under way may then still write
  its reply naming the deleted version.
* **Moving chats.** A chat may point only at an active version, so a delete
  or a withdrawal first moves every other chat on the version to the
  built-in default agent's newest active version, writing a
  ``chat.agent_reassigned`` audit row for each, with no user as actor. If
  no such version is stored, the chat's pointer is cleared.

A built-in agent, and a built-in agent's version, is never retired or
deleted by a user (:class:`AgentBuiltIn`). Another user's agent, and a
deleted one, is reported as not found.
"""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Literal

from sqlalchemy import and_, delete, exists, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.agents.store import DEFAULT_AGENT_NAME
from app.audit import audit_action
from app.errors import AgentBuiltIn, AgentInOpenMatter, NotFound
from app.models.agent import Agent, AgentVersion
from app.models.chat import Chat, Message
from app.models.project import Project

ReassignReason = Literal["agent_deleted", "version_deleted", "version_withdrawn"]


@dataclass(frozen=True)
class Removed:
    """What a delete did besides marking rows deleted."""

    try_chats_deleted: int
    chats_moved: int


async def _changeable_agent(
    db: AsyncSession, *, agent_id: uuid.UUID, user_id: uuid.UUID, for_delete: bool
) -> Agent:
    """The caller's own agent, locked, for a retire or a delete.

    A delete locks ``FOR UPDATE`` before anything else, as the write order
    requires, so an open save of the agent finishes first and no new one
    starts. A retirement changes no key and takes ``FOR NO KEY UPDATE``.
    """
    agent = (
        await db.execute(
            select(Agent)
            .where(Agent.id == agent_id)
            # key_share=True is FOR NO KEY UPDATE in SQLAlchemy.
            .with_for_update(key_share=not for_delete)
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if agent is not None and agent.is_builtin:
        raise AgentBuiltIn(
            "This agent is built in to LQ.AI; it cannot be retired or deleted.",
            details={"agent_id": str(agent.id), "name": agent.name},
        )
    if agent is None or agent.owner_id != user_id or agent.state == "deleted":
        raise NotFound("Agent not found.")
    return agent


async def retire_agent(
    db: AsyncSession, *, agent_id: uuid.UUID, user_id: uuid.UUID
) -> tuple[Agent, bool]:
    """Retire the caller's agent. The flag is false if it was already
    retired and nothing was written."""
    agent = await _changeable_agent(db, agent_id=agent_id, user_id=user_id, for_delete=False)
    if agent.state == "retired":
        return agent, False
    agent.state = "retired"
    await db.flush()
    await db.refresh(agent)
    return agent, True


async def open_matter_uses(
    db: AsyncSession, *, agent_id: uuid.UUID, versions: Sequence[int] | None = None
) -> dict[int, list[uuid.UUID]]:
    """Versions of an agent that answered in an ordinary chat of an open
    matter, each with those matters' ids. ``versions`` narrows the search.

    A reply names the version its turn ran on. Hidden chats are tries and do
    not count; a chat in no matter does not count; an archived chat in an
    open matter does.
    """
    query = (
        select(Message.agent_version, Chat.project_id)
        .join(Chat, Chat.id == Message.chat_id)
        .join(Project, Project.id == Chat.project_id)
        .where(
            Message.agent_id == agent_id,
            Chat.hidden.is_(False),
            Project.archived_at.is_(None),
        )
        .distinct()
    )
    if versions is not None:
        query = query.where(Message.agent_version.in_(versions))
    uses: dict[int, list[uuid.UUID]] = {}
    for version, project_id in (await db.execute(query)).all():
        # Both are set on every row the joins and filter keep.
        if version is not None and project_id is not None:
            uses.setdefault(version, []).append(project_id)
    return {v: sorted(ids, key=str) for v, ids in sorted(uses.items())}


async def _refuse_if_in_open_matter(
    db: AsyncSession, agent: Agent, versions: Sequence[int] | None
) -> None:
    uses = await open_matter_uses(db, agent_id=agent.id, versions=versions)
    if not uses:
        return
    numbers = ", ".join(str(v) for v in uses)
    raise AgentInOpenMatter(
        f"Version {numbers} of {agent.name!r} answered in a matter that is still open, "
        "so it is kept until the matter is closed. Retire the agent to take it out of use.",
        details={
            "agent_id": str(agent.id),
            "versions": list(uses),
            "project_ids": sorted({str(p) for ids in uses.values() for p in ids}),
        },
    )


async def _lock_versions(
    db: AsyncSession, agent: Agent, versions: Sequence[int] | None
) -> Sequence[AgentVersion]:
    """Lock the agent's ``versions`` (all of them when ``None``)
    ``FOR UPDATE``, in version order, before the open-matter check.

    A reply naming a version takes ``FOR KEY SHARE`` on that row through
    its foreign key check, and this lock conflicts with it. A reply written
    first is therefore committed before the check reads the replies, and a
    reply written after the lock waits for the delete to commit and then
    names the deleted version, as a turn already under way may.
    """
    query = select(AgentVersion).where(AgentVersion.agent_id == agent.id)
    if versions is not None:
        query = query.where(AgentVersion.version.in_(versions))
    return (
        (
            await db.execute(
                query.order_by(AgentVersion.version)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        )
        .scalars()
        .all()
    )


async def _delete_try_chats(db: AsyncSession, agent: Agent, versions: Sequence[int] | None) -> int:
    """Remove the agent's hidden try chats that ran ``versions`` (all of its
    try chats when ``versions`` is ``None``). Their messages go with them;
    audit rows are kept."""
    ran = Chat.agent_id == agent.id
    if versions is not None:
        ran = and_(
            ran,
            or_(
                Chat.agent_version.in_(versions),
                exists().where(
                    Message.chat_id == Chat.id,
                    Message.agent_id == agent.id,
                    Message.agent_version.in_(versions),
                ),
            ),
        )
    result = await db.execute(
        delete(Chat).where(Chat.hidden.is_(True), ran).execution_options(synchronize_session=False)
    )
    return int(result.rowcount or 0)  # type: ignore[attr-defined]


async def _newest_default_version(
    db: AsyncSession, *, leaving: tuple[uuid.UUID, Sequence[int] | None]
) -> AgentVersion | None:
    """The built-in default agent's newest active version, other than the
    versions a move is leaving."""
    query = (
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
    agent_id, versions = leaving
    if versions is None:
        query = query.where(AgentVersion.agent_id != agent_id)
    else:
        query = query.where(
            or_(AgentVersion.agent_id != agent_id, AgentVersion.version.not_in(versions))
        )
    return (await db.execute(query)).scalar_one_or_none()


async def move_chats(
    db: AsyncSession,
    *,
    agent: Agent,
    versions: Sequence[int] | None,
    reason: ReassignReason,
) -> int:
    """Move every chat on ``versions`` of ``agent`` (on any version when
    ``None``) to the default agent's newest active version.

    Hidden chats are moved too if any are left; callers deleting a version
    remove its try chats first. Archived chats are moved, because they
    still point at the version. Chats are locked (``FOR NO KEY UPDATE``, so
    an open reply's ``KEY SHARE`` is not waited for) in id order, so two
    moves over the same chats wait for each other rather than deadlock. Each move
    writes a ``chat.agent_reassigned`` audit row with no user as actor.
    """
    on = Chat.agent_id == agent.id
    if versions is not None:
        on = and_(on, Chat.agent_version.in_(versions))
    chats = (
        (
            await db.execute(
                select(Chat)
                .where(on)
                .order_by(Chat.id)
                .with_for_update(key_share=True)
                .execution_options(populate_existing=True)
            )
        )
        .scalars()
        .all()
    )
    if not chats:
        return 0
    target = await _newest_default_version(db, leaving=(agent.id, versions))
    for chat in chats:
        left = chat.agent_version
        chat.agent_id = None if target is None else target.agent_id
        chat.agent_version = None if target is None else target.version
        await db.flush()
        await audit_action(
            db,
            user_id=None,
            action="chat.agent_reassigned",
            resource_type="chat",
            resource_id=str(chat.id),
            project_id=chat.project_id,
            details={
                "from": {"agent_id": str(agent.id), "version": left, "name": agent.name},
                "to": None
                if target is None
                else {
                    "agent_id": str(target.agent_id),
                    "version": target.version,
                    "name": DEFAULT_AGENT_NAME,
                },
                "reason": reason,
            },
        )
    return len(chats)


async def delete_agent_version(
    db: AsyncSession, *, agent_id: uuid.UUID, version: int, user_id: uuid.UUID
) -> tuple[Agent, Removed]:
    """Delete one version of the caller's agent: its text goes, its row,
    number and fingerprint stay. The agent and its other versions are kept.

    Raises :class:`AgentInOpenMatter` when the version answered in an open
    matter, :class:`AgentBuiltIn` for a built-in agent, and
    :class:`NotFound` for a version that does not exist or is already
    deleted.
    """
    agent = await _changeable_agent(db, agent_id=agent_id, user_id=user_id, for_delete=True)
    # A savepoint, so a refused delete leaves its try chats in place. Try
    # chats are removed again once the version is locked: one made between
    # the first removal and the lock would otherwise be left on a deleted
    # version. After the lock, a new chat on the version waits.
    async with db.begin_nested():
        tries = await _delete_try_chats(db, agent, [version])
        locked = await _lock_versions(db, agent, [version])
        row = locked[0] if locked else None
        if row is None or row.state == "deleted":
            raise NotFound("Agent version not found.")
        await _refuse_if_in_open_matter(db, agent, [version])
        tries += await _delete_try_chats(db, agent, [version])
    moved = await move_chats(db, agent=agent, versions=[version], reason="version_deleted")
    row.state = "deleted"
    row.text = None
    await db.flush()
    return agent, Removed(try_chats_deleted=tries, chats_moved=moved)


async def delete_agent(
    db: AsyncSession, *, agent_id: uuid.UUID, user_id: uuid.UUID
) -> tuple[Agent, Removed, list[int]]:
    """Delete the caller's agent, active or retired: every version loses its
    text, its try chats are removed, its other chats are moved, and the row
    is kept with its name. Returns the agent, what was removed, and the
    versions this call deleted.

    Raises :class:`AgentInOpenMatter` when any of its versions answered in
    an open matter, :class:`AgentBuiltIn` for a built-in agent, and
    :class:`NotFound` for another user's agent or one already deleted.
    """
    agent = await _changeable_agent(db, agent_id=agent_id, user_id=user_id, for_delete=True)
    # A savepoint, so a refused delete leaves its try chats in place. Try
    # chats are removed again once the versions are locked: one made between
    # the first removal and the lock would otherwise be left on a deleted
    # version. After the lock, a new chat on these versions waits.
    async with db.begin_nested():
        tries = await _delete_try_chats(db, agent, None)
        await _lock_versions(db, agent, None)
        await _refuse_if_in_open_matter(db, agent, None)
        tries += await _delete_try_chats(db, agent, None)
    moved = await move_chats(db, agent=agent, versions=None, reason="agent_deleted")
    deleted = (
        (
            await db.execute(
                update(AgentVersion)
                .where(AgentVersion.agent_id == agent.id, AgentVersion.state != "deleted")
                .values(state="deleted", text=None)
                .returning(AgentVersion.version)
                .execution_options(synchronize_session=False)
            )
        )
        .scalars()
        .all()
    )
    agent.state = "deleted"
    await db.flush()
    await db.refresh(agent)
    return agent, Removed(try_chats_deleted=tries, chats_moved=moved), sorted(deleted)
