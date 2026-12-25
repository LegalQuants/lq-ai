"""A delete of an agent or a version against a reply that names it.

Each test drives two real sessions on a database of its own. Nothing in the
API writes a reply's agent yet, so the reply is inserted directly, as the
future reply writer will insert it. The delete locks the version rows
before its open-matter check, and a reply takes a lock on its version that
waits for that one. So a reply committed first is seen by the check and the
delete is refused; a reply written while the delete is open waits for it,
and a turn already under way then writes its reply naming the deleted
version.
"""

from __future__ import annotations

import asyncio
import uuid
from collections.abc import AsyncIterator, Awaitable, Callable, Sequence
from dataclasses import dataclass
from typing import Any

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

import app.agents.lifecycle as lifecycle
from app.agents.store import save_agent_text
from app.db.session import get_db
from app.errors import AgentInOpenMatter
from app.main import app
from app.models import Chat, Message, Project, User
from app.models.agent import AgentVersion
from tests.agents.test_agent_endpoints import _bearer

pytestmark = pytest.mark.integration

FILE = (
    "---\nschema: 1\nname: drafter\ntitle: Drafter\ndescription: Drafts.\n"
    "knowledge: none\ntools: chat\n---\nVersion {n}.\n"
)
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
async def test_a_reply_written_after_the_check_waits_for_the_delete(
    isolated_db_url: str, monkeypatch: pytest.MonkeyPatch, remove: Delete
) -> None:
    """The delete has run its open-matter check and found nothing; a reply
    naming the version is then written from another session, as a turn
    already under way would write it. The reply waits for the delete, the
    delete is not refused, and the reply then commits naming the deleted
    version."""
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

            await reply_done[0]
            await replier.commit()

        assert await _state(sessions, world) == ("deleted", 1)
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
async def test_a_try_chat_made_before_the_lock_is_removed_with_the_rest(
    isolated_db_url: str, monkeypatch: pytest.MonkeyPatch, remove: Delete
) -> None:
    """A try chat committed from another session after the delete's first
    removal of try chats and before its version lock is removed too; with
    no default agent stored, a hidden chat cannot be moved."""
    engine = create_async_engine(isolated_db_url)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    try:
        world = await _world(sessions)
        lock = lifecycle._lock_versions
        made: list[uuid.UUID] = []

        async def try_then_lock(
            db: AsyncSession, agent: Any, versions: Sequence[int] | None
        ) -> Sequence[AgentVersion]:
            if not made:
                async with sessions() as other:
                    chat = Chat(
                        owner_id=world.user, agent_id=world.agent, agent_version=1, hidden=True
                    )
                    other.add(chat)
                    await other.commit()
                    made.append(chat.id)
            return await lock(db, agent, versions)

        monkeypatch.setattr(lifecycle, "_lock_versions", try_then_lock)
        async with sessions() as deleter:
            result = await remove(deleter, world)
            await deleter.commit()
        assert isinstance(result, tuple)
        removed = result[1]
        assert isinstance(removed, lifecycle.Removed)
        assert removed.try_chats_deleted == 1
        async with sessions() as check:
            assert await check.scalar(select(Chat.id).where(Chat.id == made[0])) is None
        assert (await _state(sessions, world))[0] == "deleted"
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


# --- Through the routes, on a database of the test's own ----------------------


async def _routed(
    sessions: async_sessionmaker[AsyncSession],
) -> AsyncIterator[AsyncClient]:
    async def _db() -> AsyncIterator[AsyncSession]:
        async with sessions() as session:
            yield session

    app.dependency_overrides[get_db] = _db
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
            yield ac
    finally:
        app.dependency_overrides.pop(get_db, None)


ROUTES = pytest.mark.parametrize(
    "path", ["/api/v1/agents/{a}/versions/1", "/api/v1/agents/{a}"], ids=["version", "agent"]
)


@ROUTES
async def test_a_refused_delete_through_the_route_leaves_the_try_chats(
    isolated_db_url: str, path: str
) -> None:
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
            owner = await db.get(User, world.user)
        assert owner is not None
        async for client in _routed(sessions):
            response = await client.delete(path.format(a=world.agent), headers=_bearer(owner))
            assert response.status_code == 409
            assert response.json()["detail"]["code"] == "agent_in_open_matter"
        async with sessions() as check:
            assert await check.scalar(select(Chat.id).where(Chat.id == try_chat.id)) == try_chat.id
        assert await _state(sessions, world) == ("active", 1)
    finally:
        await engine.dispose()


@ROUTES
async def test_a_deadlocked_delete_answers_409_try_again(isolated_db_url: str, path: str) -> None:
    """A turn has updated its chat and then writes its reply while the
    delete holds the version and waits to move that chat (the interleaving
    docs/db-schema.md gives). The database stops one of the two with a
    deadlock; the delete, which waited first, is the one stopped, and the
    route answers 409 ``agent_change_conflict`` with nothing changed."""
    engine = create_async_engine(isolated_db_url)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    try:
        world = await _world(sessions)
        async with sessions() as db:
            await db.execute(
                text("UPDATE chats SET agent_id = :a, agent_version = 1 WHERE id = :c"),
                {"a": world.agent, "c": world.chat},
            )
            await db.commit()
            owner = await db.get(User, world.user)
        assert owner is not None
        async for client in _routed(sessions):
            async with engine.connect() as turn:
                await turn.begin()
                await turn.execute(
                    text("UPDATE chats SET title = 'Turn' WHERE id = :c"), {"c": world.chat}
                )
                deleting = asyncio.ensure_future(
                    client.delete(path.format(a=world.agent), headers=_bearer(owner))
                )
                await asyncio.sleep(0.3)
                assert not deleting.done(), "the delete did not wait for the turn's chat"
                sql, params = _reply_sql(world)
                replying = asyncio.ensure_future(turn.execute(sql, params))
                response = await deleting
                assert response.status_code == 409, response.text
                assert response.json()["detail"]["code"] == "agent_change_conflict"
                await replying
                await turn.rollback()
        assert await _state(sessions, world) == ("active", 0)
    finally:
        await engine.dispose()
