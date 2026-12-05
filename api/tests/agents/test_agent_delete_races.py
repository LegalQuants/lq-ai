"""A delete of an agent or a version against a reply that names it.

Each test drives two real sessions on a database of its own. Nothing in the
API writes a reply's agent yet, so the reply is inserted directly, as the
future reply writer will insert it. Exactly one of two outcomes is allowed:
the reply commits and the delete is refused because the version answered in
an open matter, or the delete commits and the reply is refused because the
version it names is deleted.
"""

from __future__ import annotations

import asyncio
import uuid
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass
from typing import Any

import pytest
from sqlalchemy import func, select, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

import app.agents.lifecycle as lifecycle
from app.agents.store import save_agent_text
from app.errors import AgentInOpenMatter
from app.models import Chat, Message, Project, User
from app.models.agent import AgentVersion

pytestmark = pytest.mark.integration

FILE = (
    "---\nschema: 1\nname: drafter\ntitle: Drafter\ndescription: Drafts.\n"
    "knowledge: none\ntools: chat\n---\nVersion {n}.\n"
)
REFUSED = "a reply cannot name a deleted agent version"
WAIT = 0.5


@dataclass(frozen=True)
class World:
    user: uuid.UUID
    agent: uuid.UUID
    chat: uuid.UUID


async def _world(sessions: async_sessionmaker[AsyncSession]) -> World:
    """A user with an agent of two versions and an ordinary chat in an open
    matter, with no reply yet."""
    async with sessions() as db:
        user = User(
            email=f"race-{uuid.uuid4().hex[:8]}@example.com",
            display_name="Owner",
            hashed_password="x",
            is_admin=False,
            mfa_enabled=False,
            must_change_password=False,
        )
        db.add(user)
        await db.flush()
        await save_agent_text(db, owner_id=user.id, text=FILE.format(n=1))
        saved = await save_agent_text(db, owner_id=user.id, text=FILE.format(n=2))
        matter = Project(owner_id=user.id, name="Matter", slug=f"m-{uuid.uuid4().hex[:8]}")
        db.add(matter)
        await db.flush()
        chat = Chat(owner_id=user.id, project_id=matter.id)
        db.add(chat)
        await db.flush()
        world = World(user=user.id, agent=saved.agent.id, chat=chat.id)
        await db.commit()
    return world


def _reply_sql(world: World) -> tuple[Any, dict[str, Any]]:
    return (
        text(
            "INSERT INTO messages (chat_id, role, kind, content, agent_id, agent_version) "
            "VALUES (:c, 'assistant', 'ai', 'An answer.', :a, 1)"
        ),
        {"c": world.chat, "a": world.agent},
    )


async def _state(sessions: async_sessionmaker[AsyncSession], world: World) -> tuple[str, int]:
    """Version 1's state and how many replies name it."""
    async with sessions() as db:
        state = await db.scalar(
            select(AgentVersion.state).where(
                AgentVersion.agent_id == world.agent, AgentVersion.version == 1
            )
        )
        replies = await db.scalar(
            select(func.count())
            .select_from(Message)
            .where(Message.agent_id == world.agent, Message.agent_version == 1)
        )
    assert state is not None
    return state, int(replies or 0)


Delete = Callable[[AsyncSession, World], Awaitable[object]]


async def _delete_version(db: AsyncSession, world: World) -> object:
    return await lifecycle.delete_agent_version(
        db, agent_id=world.agent, version=1, user_id=world.user
    )


async def _delete_agent(db: AsyncSession, world: World) -> object:
    return await lifecycle.delete_agent(db, agent_id=world.agent, user_id=world.user)


DELETES = pytest.mark.parametrize(
    "remove", [_delete_version, _delete_agent], ids=["version", "agent"]
)


@DELETES
async def test_a_reply_written_after_the_check_waits_and_is_refused(
    isolated_db_url: str, monkeypatch: pytest.MonkeyPatch, remove: Delete
) -> None:
    """The delete has run its open-matter check and found nothing; a reply
    naming the version is then written from another session. The reply
    waits for the delete, and once the delete commits it is refused."""
    engine = create_async_engine(isolated_db_url)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    try:
        world = await _world(sessions)
        checked = lifecycle.open_matter_uses
        reply_done: list[asyncio.Future[Any]] = []

        async with engine.connect() as replier:

            async def check_then_reply(
                db: AsyncSession, *, agent_id: uuid.UUID, versions: Sequence[int] | None = None
            ) -> dict[int, list[uuid.UUID]]:
                uses = await checked(db, agent_id=agent_id, versions=versions)
                await replier.begin()
                sql, params = _reply_sql(world)
                pending = asyncio.ensure_future(replier.execute(sql, params))
                await asyncio.sleep(WAIT)
                assert not pending.done(), "the reply did not wait for the delete"
                reply_done.append(pending)
                return uses

            monkeypatch.setattr(lifecycle, "open_matter_uses", check_then_reply)
            async with sessions() as deleter:
                await remove(deleter, world)
                await deleter.commit()
            monkeypatch.setattr(lifecycle, "open_matter_uses", checked)

            with pytest.raises(DBAPIError) as refusal:
                await reply_done[0]
            assert REFUSED in str(refusal.value.orig)
            await replier.rollback()

        assert await _state(sessions, world) == ("deleted", 0)
    finally:
        await engine.dispose()


@DELETES
async def test_a_reply_written_before_the_delete_holds_it_and_the_delete_is_refused(
    isolated_db_url: str, remove: Delete
) -> None:
    """A reply naming the version is written and not yet committed; the
    delete waits for it, then finds it and is refused."""
    engine = create_async_engine(isolated_db_url)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    try:
        world = await _world(sessions)
        async with engine.connect() as replier, sessions() as deleter:
            await replier.begin()
            sql, params = _reply_sql(world)
            await replier.execute(sql, params)

            pending = asyncio.ensure_future(remove(deleter, world))
            await asyncio.sleep(WAIT)
            assert not pending.done(), "the delete did not wait for the reply"
            await replier.commit()

            with pytest.raises(AgentInOpenMatter):
                await pending
            await deleter.rollback()

        assert await _state(sessions, world) == ("active", 1)
    finally:
        await engine.dispose()


@DELETES
async def test_a_refused_delete_leaves_the_try_chats_in_its_transaction(
    isolated_db_url: str, remove: Delete
) -> None:
    """The try chats are removed before the open-matter check; a refusal
    takes that removal back, so a caller that went on and committed would
    commit nothing of the delete."""
    engine = create_async_engine(isolated_db_url)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    try:
        world = await _world(sessions)
        async with sessions() as db:
            sql, params = _reply_sql(world)
            await db.execute(sql, params)
            try_chat = Chat(owner_id=world.user, agent_id=world.agent, agent_version=1, hidden=True)
            db.add(try_chat)
            await db.commit()
            with pytest.raises(AgentInOpenMatter):
                await remove(db, world)
            assert await db.scalar(select(Chat.id).where(Chat.id == try_chat.id)) == try_chat.id
            await db.rollback()
    finally:
        await engine.dispose()


@DELETES
async def test_a_reply_after_the_delete_has_committed_is_refused(
    isolated_db_url: str, remove: Delete
) -> None:
    engine = create_async_engine(isolated_db_url)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    try:
        world = await _world(sessions)
        async with sessions() as deleter:
            await remove(deleter, world)
            await deleter.commit()
        async with engine.connect() as replier:
            sql, params = _reply_sql(world)
            with pytest.raises(DBAPIError) as refusal:
                await replier.execute(sql, params)
            assert REFUSED in str(refusal.value.orig)
        assert await _state(sessions, world) == ("deleted", 0)
    finally:
        await engine.dispose()
