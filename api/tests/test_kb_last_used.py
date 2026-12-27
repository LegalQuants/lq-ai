"""Knowledge base "Used in" and "Last used" (interface redesign C49).

Two halves:

* the recorder (:mod:`app.knowledge.usage`): a short write of its own that
  stores ``knowledge_base_usage.last_used_at``, moves at most once a minute,
  leaves ``knowledge_bases.updated_at`` alone, is not held up by a run's
  share lock on the knowledge base, and never raises. These run against
  ``isolated_db_url`` because the write commits through its own engine;
* the list and fetch responses: ``used_in`` names only the matters the
  caller can read, and ``last_used_at`` comes from the usage row. Retrieval
  call sites are checked through the ``kb_use_calls`` recorder.
"""

from __future__ import annotations

import asyncio
import logging
import uuid
from collections.abc import AsyncIterator, Awaitable, Callable
from datetime import UTC, datetime, timedelta
from unittest.mock import MagicMock

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select, text, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.api.chats import _retrieve_kb_context_for_chat
from app.db.session import get_db
from app.knowledge import usage
from app.knowledge.usage import record_kb_use as real_record_kb_use, write_last_used
from app.main import app
from app.models.chat import Chat
from app.models.knowledge import KnowledgeBase, KnowledgeBaseUsage
from app.models.project import Project
from app.models.project_knowledge_base import ProjectKnowledgeBase
from app.models.project_member import ProjectMember
from app.models.user import User
from app.security import create_access_token, hash_password

# ---------------------------------------------------------------------------
# Shared helpers
# ---------------------------------------------------------------------------


def _new_user() -> User:
    return User(
        email=f"u-{uuid.uuid4().hex[:10]}@example.com",
        display_name="Test User",
        hashed_password=hash_password("s3cr3t-battery-staple"),
        is_admin=False,
        role="member",
        mfa_enabled=False,
        must_change_password=False,
    )


# ---------------------------------------------------------------------------
# The recorder, against a database of its own
# ---------------------------------------------------------------------------


@pytest_asyncio.fixture
async def iso_factory(isolated_db_url: str) -> AsyncIterator[async_sessionmaker[AsyncSession]]:
    engine = create_async_engine(isolated_db_url)
    try:
        yield async_sessionmaker(bind=engine, expire_on_commit=False)
    finally:
        await engine.dispose()


async def _seed_kbs(factory: async_sessionmaker[AsyncSession], n: int = 1) -> list[uuid.UUID]:
    async with factory() as s:
        owner = _new_user()
        s.add(owner)
        await s.flush()
        kbs = [KnowledgeBase(owner_id=owner.id, name=f"KB {i}") for i in range(n)]
        s.add_all(kbs)
        await s.commit()
        return [kb.id for kb in kbs]


def factory_for(url: str) -> async_sessionmaker[AsyncSession]:
    """A fresh, unpooled reader, so checks never queue behind a held pool."""

    return async_sessionmaker(bind=create_async_engine(url, poolclass=NullPool))


async def _last_used(
    factory: async_sessionmaker[AsyncSession], kb_id: uuid.UUID
) -> datetime | None:
    async with factory() as s:
        return await s.scalar(
            select(KnowledgeBaseUsage.last_used_at).where(
                KnowledgeBaseUsage.knowledge_base_id == kb_id
            )
        )


@pytest.mark.asyncio
async def test_write_records_use_without_touching_updated_at(
    iso_factory: async_sessionmaker[AsyncSession],
) -> None:
    (kb_id,) = await _seed_kbs(iso_factory)
    async with iso_factory() as s:
        before = await s.scalar(select(KnowledgeBase.updated_at).where(KnowledgeBase.id == kb_id))

    assert await _last_used(iso_factory, kb_id) is None
    await write_last_used(iso_factory, [kb_id])

    assert await _last_used(iso_factory, kb_id) is not None
    async with iso_factory() as s:
        after = await s.scalar(select(KnowledgeBase.updated_at).where(KnowledgeBase.id == kb_id))
    assert after == before


@pytest.mark.asyncio
async def test_write_moves_at_most_once_a_minute(
    iso_factory: async_sessionmaker[AsyncSession],
) -> None:
    (kb_id,) = await _seed_kbs(iso_factory)
    await write_last_used(iso_factory, [kb_id])
    first = await _last_used(iso_factory, kb_id)

    await write_last_used(iso_factory, [kb_id])
    assert await _last_used(iso_factory, kb_id) == first  # within the minute

    stale = datetime.now(UTC) - timedelta(minutes=5)
    async with iso_factory() as s:
        await s.execute(
            update(KnowledgeBaseUsage)
            .where(KnowledgeBaseUsage.knowledge_base_id == kb_id)
            .values(last_used_at=stale)
        )
        await s.commit()
    await write_last_used(iso_factory, [kb_id])
    moved = await _last_used(iso_factory, kb_id)
    assert moved is not None and moved > stale + timedelta(minutes=4)


@pytest.mark.asyncio
async def test_write_ignores_ids_that_no_longer_exist(
    iso_factory: async_sessionmaker[AsyncSession],
) -> None:
    kb_a, kb_b = await _seed_kbs(iso_factory, n=2)
    gone = uuid.uuid4()
    await write_last_used(iso_factory, [kb_a, gone, kb_b, kb_a])
    assert await _last_used(iso_factory, kb_a) is not None
    assert await _last_used(iso_factory, kb_b) is not None
    assert await _last_used(iso_factory, gone) is None


@pytest.mark.asyncio
async def test_write_is_not_held_up_by_a_runs_share_lock(
    iso_factory: async_sessionmaker[AsyncSession], isolated_db_url: str
) -> None:
    """A governed run share-locks the knowledge bases it searches until it
    commits; the recorder must neither wait for that lock nor give up."""

    (kb_id,) = await _seed_kbs(iso_factory)
    engine = create_async_engine(isolated_db_url)
    try:
        async with engine.connect() as conn:
            trans = await conn.begin()
            await conn.execute(
                text("SELECT id FROM knowledge_bases WHERE id = :id FOR SHARE"), {"id": kb_id}
            )
            await asyncio.wait_for(write_last_used(iso_factory, [kb_id]), timeout=5)
            assert await _last_used(iso_factory, kb_id) is not None
            await trans.rollback()
    finally:
        await engine.dispose()


@pytest.mark.asyncio
async def test_write_never_raises_when_the_database_is_unreachable(
    caplog: pytest.LogCaptureFixture,
) -> None:
    engine = create_async_engine("postgresql+asyncpg://nobody:nothing@127.0.0.1:1/none")
    try:
        factory = async_sessionmaker(bind=engine)
        with caplog.at_level(logging.WARNING, logger="app.knowledge.usage"):
            await write_last_used(factory, [uuid.uuid4()])
    finally:
        await engine.dispose()
    assert any(r.__dict__.get("event") == "kb_last_used_write_failed" for r in caplog.records)


@pytest.mark.asyncio
async def test_write_with_no_ids_does_nothing() -> None:
    opened: list[bool] = []

    def _factory() -> AsyncSession:
        # The write swallows exceptions, so record the call rather than raise.
        opened.append(True)
        raise RuntimeError("no session should be opened")

    await write_last_used(_factory, [])  # type: ignore[arg-type]
    assert opened == []


@pytest.mark.asyncio
async def test_record_never_raises_without_a_session_factory(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def _broken() -> async_sessionmaker[AsyncSession]:
        raise RuntimeError("no engine")

    monkeypatch.setattr(usage, "get_session_factory", _broken)
    before = set(usage._pending)
    real_record_kb_use([uuid.uuid4()])
    assert usage._pending == before


@pytest.mark.asyncio
async def test_record_returns_at_once_when_the_pool_is_exhausted(
    isolated_db_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The reviewer's case: one pooled connection, held by the request.
    Scheduling must not wait for it; the write lands once it is free."""

    seed = create_async_engine(isolated_db_url)
    try:
        (kb_id,) = await _seed_kbs(async_sessionmaker(bind=seed, expire_on_commit=False))
    finally:
        await seed.dispose()

    engine = create_async_engine(isolated_db_url, pool_size=1, max_overflow=0)
    factory = async_sessionmaker(bind=engine, expire_on_commit=False)
    monkeypatch.setattr(usage, "get_session_factory", lambda: factory)
    try:
        async with engine.connect() as held:  # the request's own connection
            await held.execute(text("SELECT 1"))
            started = asyncio.get_running_loop().time()
            real_record_kb_use([kb_id])
            elapsed = asyncio.get_running_loop().time() - started
            assert elapsed < 0.1, elapsed
            assert len(usage._pending) >= 1
            await asyncio.sleep(0.2)  # the write is waiting on the pool, not done
            assert await _last_used(factory_for(isolated_db_url), kb_id) is None
        await usage.drain_pending()
        assert await _last_used(factory_for(isolated_db_url), kb_id) is not None
    finally:
        await engine.dispose()


@pytest.mark.asyncio
async def test_drain_cancels_a_write_that_cannot_finish(
    isolated_db_url: str, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    engine = create_async_engine(isolated_db_url, pool_size=1, max_overflow=0)
    factory = async_sessionmaker(bind=engine, expire_on_commit=False)
    monkeypatch.setattr(usage, "get_session_factory", lambda: factory)
    try:
        async with engine.connect() as held:
            await held.execute(text("SELECT 1"))
            real_record_kb_use([uuid.uuid4()])
            started = asyncio.get_running_loop().time()
            with caplog.at_level(logging.WARNING, logger="app.knowledge.usage"):
                await usage.drain_pending(timeout=0.1)
            # Shutdown waits for the drain timeout, not the write's own budget.
            assert asyncio.get_running_loop().time() - started < 1.0
            assert not [t for t in usage._pending if not t.done()]
    finally:
        await engine.dispose()
    assert any(r.__dict__.get("event") == "kb_last_used_write_dropped" for r in caplog.records)


# ---------------------------------------------------------------------------
# The responses and the retrieval call sites
# ---------------------------------------------------------------------------


def _override_get_db(db_session: AsyncSession) -> Callable[[], AsyncIterator[AsyncSession]]:
    async def _override() -> AsyncIterator[AsyncSession]:
        yield db_session

    return _override


def _bearer(user: User) -> dict[str, str]:
    token = create_access_token(user.id, user.email, is_admin=user.is_admin)
    return {"Authorization": f"Bearer {token}"}


@pytest_asyncio.fixture
async def client(db_session: AsyncSession) -> AsyncIterator[AsyncClient]:
    app.dependency_overrides[get_db] = _override_get_db(db_session)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        yield ac
    app.dependency_overrides.pop(get_db, None)


async def _user(db: AsyncSession) -> User:
    user = _new_user()
    db.add(user)
    await db.flush()
    return user


async def _matter(
    db: AsyncSession, owner: User, name: str, *, share_scope: str = "personal"
) -> Project:
    project = Project(
        owner_id=owner.id,
        name=name,
        slug=f"m-{uuid.uuid4().hex[:8]}",
        share_scope=share_scope,
    )
    db.add(project)
    await db.flush()
    db.add(ProjectMember(project_id=project.id, user_id=owner.id, role="lead"))
    await db.flush()
    return project


async def _kb(db: AsyncSession, owner: User, name: str = "Precedents") -> KnowledgeBase:
    kb = KnowledgeBase(owner_id=owner.id, name=name, hybrid_alpha=1.0)
    db.add(kb)
    await db.flush()
    return kb


async def _attach(db: AsyncSession, project: Project, kb: KnowledgeBase) -> None:
    db.add(ProjectKnowledgeBase(project_id=project.id, knowledge_base_id=kb.id))
    await db.flush()


@pytest.mark.asyncio
async def test_used_in_lists_only_matters_the_caller_can_read(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    me = await _user(db_session)
    colleague = await _user(db_session)
    kb = await _kb(db_session, me)

    mine = await _matter(db_session, me, "Bramble NDA")
    firm_wide = await _matter(db_session, colleague, "Acme firm-wide", share_scope="org")
    # Attached while I had a grant on it; the grant is gone now.
    lost = await _matter(db_session, colleague, "Larkspur hidden diligence")
    archived = await _matter(db_session, me, "Old archived matter")
    archived.archived_at = datetime.now(UTC)
    # My try-it sandbox: not on the All matters list, so not a "Used in" pill.
    sandbox = await _matter(db_session, me, "My sandbox")
    sandbox.is_sandbox = True
    await db_session.flush()
    for project in (mine, firm_wide, lost, archived, sandbox):
        await _attach(db_session, project, kb)

    resp = await client.get("/api/v1/knowledge-bases", headers=_bearer(me))
    assert resp.status_code == 200, resp.text
    (row,) = resp.json()
    assert row["used_in"] == [
        {"id": str(firm_wide.id), "name": "Acme firm-wide"},
        {"id": str(mine.id), "name": "Bramble NDA"},
    ]
    # Nothing about the unreadable matter anywhere in the body.
    assert str(lost.id) not in resp.text
    assert "Larkspur" not in resp.text

    single = await client.get(f"/api/v1/knowledge-bases/{kb.id}", headers=_bearer(me))
    assert single.status_code == 200
    assert single.json()["used_in"] == row["used_in"]
    assert str(lost.id) not in single.text


@pytest.mark.asyncio
async def test_used_in_drops_a_matter_once_the_caller_leaves_its_roster(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    me = await _user(db_session)
    colleague = await _user(db_session)
    kb = await _kb(db_session, me)
    other_kb = await _kb(db_session, me, "Clause bank")
    shared = await _matter(db_session, colleague, "Kestrel MSA", share_scope="members")
    db_session.add(ProjectMember(project_id=shared.id, user_id=me.id, role="contributor"))
    await db_session.flush()
    await _attach(db_session, shared, kb)

    resp = await client.get("/api/v1/knowledge-bases", headers=_bearer(me))
    by_id = {r["id"]: r for r in resp.json()}
    assert by_id[str(kb.id)]["used_in"] == [{"id": str(shared.id), "name": "Kestrel MSA"}]

    # Removed from the roster: the link stays, but the matter is no longer mine to see.
    member = await db_session.scalar(
        select(ProjectMember).where(
            ProjectMember.project_id == shared.id, ProjectMember.user_id == me.id
        )
    )
    await db_session.delete(member)
    await db_session.flush()

    resp = await client.get("/api/v1/knowledge-bases", headers=_bearer(me))
    by_id = {r["id"]: r for r in resp.json()}
    assert by_id[str(kb.id)]["used_in"] == []
    assert by_id[str(other_kb.id)]["used_in"] == []
    assert str(shared.id) not in resp.text
    assert "Kestrel" not in resp.text


@pytest.mark.asyncio
async def test_last_used_at_comes_from_the_usage_row(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    me = await _user(db_session)
    used = await _kb(db_session, me, "Used")
    unused = await _kb(db_session, me, "Unused")
    when = datetime(2026, 12, 1, 9, 30, tzinfo=UTC)
    db_session.add(KnowledgeBaseUsage(knowledge_base_id=used.id, last_used_at=when))
    await db_session.flush()

    resp = await client.get("/api/v1/knowledge-bases", headers=_bearer(me))
    by_id = {r["id"]: r for r in resp.json()}
    assert datetime.fromisoformat(by_id[str(used.id)]["last_used_at"]) == when
    assert by_id[str(unused.id)]["last_used_at"] is None
    assert by_id[str(unused.id)]["used_in"] == []


@pytest.mark.asyncio
async def test_query_endpoint_marks_the_knowledge_base_used(
    client: AsyncClient, db_session: AsyncSession, kb_use_calls: list[list[uuid.UUID]]
) -> None:
    me = await _user(db_session)
    kb = await _kb(db_session, me)

    resp = await client.post(
        f"/api/v1/knowledge-bases/{kb.id}/query",
        json={"query": "termination for convenience"},
        headers=_bearer(me),
    )
    assert resp.status_code == 200, resp.text
    assert kb_use_calls == [[kb.id]]


@pytest.mark.asyncio
async def test_chat_retrieval_marks_every_searched_base_in_one_call(
    db_session: AsyncSession, kb_use_calls: list[list[uuid.UUID]]
) -> None:
    me = await _user(db_session)
    matter = await _matter(db_session, me, "Halden MSA")
    kb_a = await _kb(db_session, me, "A")
    kb_b = await _kb(db_session, me, "B")
    await _attach(db_session, matter, kb_a)
    await _attach(db_session, matter, kb_b)
    chat = Chat(owner_id=me.id, project_id=matter.id, title="Liability cap")
    db_session.add(chat)
    await db_session.flush()

    await _retrieve_kb_context_for_chat(
        db_session, chat=chat, query="liability cap", gateway=MagicMock(), request_id=None
    )
    assert len(kb_use_calls) == 1
    assert set(kb_use_calls[0]) == {kb_a.id, kb_b.id}


@pytest.mark.asyncio
async def test_chat_without_a_matter_records_nothing(
    db_session: AsyncSession, kb_use_calls: list[list[uuid.UUID]]
) -> None:
    me = await _user(db_session)
    chat = Chat(owner_id=me.id, title="Loose chat")
    db_session.add(chat)
    await db_session.flush()

    await _retrieve_kb_context_for_chat(
        db_session, chat=chat, query="anything", gateway=MagicMock(), request_id=None
    )
    assert kb_use_calls == []


@pytest.mark.asyncio
async def test_query_endpoint_end_to_end_writes_a_usage_row(
    isolated_db_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    """No replacement recorder: the endpoint schedules the real write, which
    lands a ``knowledge_base_usage`` row in a committed database."""

    monkeypatch.setattr(usage, "record_kb_use", real_record_kb_use)
    engine = create_async_engine(isolated_db_url)
    factory = async_sessionmaker(bind=engine, expire_on_commit=False)
    monkeypatch.setattr(usage, "get_session_factory", lambda: factory)
    try:
        async with factory() as s:
            owner = _new_user()
            s.add(owner)
            await s.flush()
            kb = KnowledgeBase(owner_id=owner.id, name="Precedents", hybrid_alpha=1.0)
            s.add(kb)
            await s.commit()

        async def _override() -> AsyncIterator[AsyncSession]:
            async with factory() as session:
                yield session

        app.dependency_overrides[get_db] = _override
        try:
            async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
                resp = await ac.post(
                    f"/api/v1/knowledge-bases/{kb.id}/query",
                    json={"query": "termination for convenience"},
                    headers=_bearer(owner),
                )
        finally:
            app.dependency_overrides.pop(get_db, None)
        assert resp.status_code == 200, resp.text

        await usage.drain_pending()
        assert await _last_used(factory, kb.id) is not None
        async with factory() as s:
            updated = await s.scalar(
                select(KnowledgeBase.updated_at).where(KnowledgeBase.id == kb.id)
            )
        assert updated == kb.updated_at
    finally:
        await engine.dispose()


# ---------------------------------------------------------------------------
# Coalescing, the no-loop branch, and shutdown wiring
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_record_coalesces_repeat_ids_within_the_minute(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """300 retrievals over three knowledge bases schedule one write each;
    after the resolution has passed, the next retrieval schedules again."""

    clock = [1000.0]
    monkeypatch.setattr(usage, "_monotonic", lambda: clock[0])
    monkeypatch.setattr(usage, "get_session_factory", lambda: MagicMock())
    written: list[list[uuid.UUID]] = []

    async def _write(_factory: object, ids: list[uuid.UUID]) -> None:
        written.append(list(ids))

    monkeypatch.setattr(usage, "write_last_used", _write)
    kbs = [uuid.uuid4() for _ in range(3)]
    before = len(usage._pending)

    for i in range(300):
        real_record_kb_use([kbs[i % 3]])
        clock[0] += 0.01  # three seconds in all: inside the minute
    assert len(usage._pending) - before <= 3
    await usage.drain_pending()
    assert sorted(kb for call in written for kb in call) == sorted(kbs)

    clock[0] += usage.LAST_USED_RESOLUTION.total_seconds()
    real_record_kb_use([kbs[0]])
    await usage.drain_pending()
    assert written[-1] == [kbs[0]]
    # Entries older than the resolution were pruned when the map was touched.
    assert set(usage._last_scheduled) == {kbs[0]}


def test_record_outside_a_running_loop_logs_and_creates_no_coroutine(
    caplog: pytest.LogCaptureFixture,
) -> None:
    import gc
    import warnings

    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        with caplog.at_level(logging.WARNING, logger="app.knowledge.usage"):
            real_record_kb_use([uuid.uuid4()])
        gc.collect()
    assert not [w for w in caught if "never awaited" in str(w.message)]
    assert any(r.__dict__.get("event") == "kb_last_used_write_failed" for r in caplog.records)


@pytest.mark.asyncio
async def test_api_shutdown_drains_writes_before_disposing_the_engine(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from fastapi import FastAPI

    from app import main as main_mod

    order: list[str] = []

    async def _noop() -> None:
        return None

    def _recorder(name: str) -> Callable[[], Awaitable[None]]:
        async def _call() -> None:
            order.append(name)

        return _call

    def _no_db() -> object:
        raise RuntimeError("no database in this test")

    monkeypatch.setattr(main_mod, "assert_production_secrets", lambda _s: None)
    monkeypatch.setattr(main_mod, "ensure_bucket", _noop)
    monkeypatch.setattr(main_mod, "resolve_skill_dirs", lambda _s: (None, None))
    monkeypatch.setattr(main_mod, "install_skill_registry", lambda *_a, **_k: MagicMock())
    monkeypatch.setattr(main_mod, "install_sighup_reload", lambda *_a, **_k: None)
    monkeypatch.setattr(main_mod, "get_session_factory", _no_db)
    monkeypatch.setattr(main_mod, "close_gateway_client", _recorder("gateway"))
    monkeypatch.setattr(main_mod, "close_redis", _recorder("redis"))
    monkeypatch.setattr(main_mod, "dispose_engine", _recorder("dispose"))
    monkeypatch.setattr(main_mod, "drain_kb_use_writes", _recorder("drain"))

    async with main_mod.lifespan(FastAPI()):
        assert order == []
    assert "drain" in order
    assert order.index("drain") < order.index("dispose")


@pytest.mark.asyncio
async def test_worker_shutdown_drains_writes_before_disposing_the_engine(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.workers import arq_setup

    order: list[str] = []

    async def _drain() -> None:
        order.append("drain")

    async def _dispose() -> None:
        order.append("dispose")

    monkeypatch.setattr(arq_setup, "drain_kb_use_writes", _drain)
    monkeypatch.setattr(arq_setup, "dispose_engine", _dispose)
    await arq_setup.on_shutdown({})
    assert order == ["drain", "dispose"]
