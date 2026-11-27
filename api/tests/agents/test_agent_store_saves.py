"""Saving to the agent store: two saves at once, and reading a version's title.

The concurrent tests use two real sessions on a database of their own. The
first save is held open; the second must wait for it and then take the next
version number, never the same one.
"""

from __future__ import annotations

import asyncio
import uuid
from typing import Any

import pytest
from sqlalchemy import select, text
from sqlalchemy.dialects import postgresql
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.agents.store import describe_text, save_agent_text
from app.models.agent import Agent, AgentVersion


def agent_file(body: str, name: str = "drafter") -> str:
    return (
        f"---\nschema: 1\nname: {name}\ntitle: Drafter\ndescription: Drafts.\n"
        f"knowledge: none\ntools: chat\n---\n{body}\n"
    )


async def _user(url: str) -> uuid.UUID:
    owner = uuid.uuid4()
    engine = create_async_engine(url)
    try:
        async with engine.begin() as conn:
            await conn.execute(
                text("INSERT INTO users (id, email, hashed_password) VALUES (:i, :e, 'x')"),
                {"i": owner, "e": f"{owner.hex[:10]}@example.com"},
            )
    finally:
        await engine.dispose()
    return owner


def _pause_after(session: AsyncSession, marker: str) -> tuple[asyncio.Event, asyncio.Event]:
    """Pause ``session`` after the first statement whose SQL holds ``marker``.

    Returns ``(paused, go_on)``: ``paused`` is set once the statement has
    run; the session goes on when the test sets ``go_on``.
    """
    paused, go_on = asyncio.Event(), asyncio.Event()
    real_execute = session.execute

    async def execute(statement: Any, *args: Any, **kwargs: Any) -> Any:
        result = await real_execute(statement, *args, **kwargs)
        sql = str(statement.compile(dialect=postgresql.dialect()))
        if not paused.is_set() and marker in sql:
            paused.set()
            await go_on.wait()
        return result

    setattr(session, "execute", execute)  # noqa: B010
    return paused, go_on


async def _saved(url: str, owner: uuid.UUID, body: str) -> uuid.UUID:
    engine = create_async_engine(url)
    try:
        async with async_sessionmaker(engine)() as setup:
            saved = await save_agent_text(setup, owner_id=owner, text=agent_file(body))
            agent_id = saved.agent.id
            await setup.commit()
            return agent_id
    finally:
        await engine.dispose()


# A delete as an agent delete must write it: every version loses its text,
# then the agent is marked deleted. ``lock_first`` takes the agent's row
# FOR UPDATE before anything else.
def _delete_statements(agent: uuid.UUID, *, lock_first: bool) -> list[tuple[str, dict[str, Any]]]:
    statements = [
        (
            "UPDATE agent_versions SET state = 'deleted', text = NULL WHERE agent_id = :a",
            {"a": agent},
        ),
        ("UPDATE agents SET state = 'deleted' WHERE id = :a", {"a": agent}),
    ]
    if lock_first:
        statements.insert(0, ("SELECT 1 FROM agents WHERE id = :a FOR UPDATE", {"a": agent}))
    return statements


@pytest.mark.integration
async def test_a_delete_committed_inside_a_save_makes_the_save_a_new_agent(
    isolated_db_url: str,
) -> None:
    """The save has found the name taken (its insert did nothing); the agent
    is then deleted and committed before the save reads it. The name is free
    again, so the save makes a new agent."""
    owner = await _user(isolated_db_url)
    old = await _saved(isolated_db_url, owner, "Zero.")
    engine = create_async_engine(isolated_db_url)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    try:
        async with sessions() as one:
            paused, go_on = _pause_after(one, "INSERT INTO agents")
            task = asyncio.ensure_future(
                save_agent_text(one, owner_id=owner, text=agent_file("One."))
            )
            await asyncio.wait_for(paused.wait(), timeout=5)
            async with engine.begin() as deleter:
                for sql, params in _delete_statements(old, lock_first=False):
                    await deleter.execute(text(sql), params)
            go_on.set()
            saved = await asyncio.wait_for(task, timeout=5)
            await one.commit()
            assert saved.agent.id != old
            assert saved.new_agent and saved.created
            assert saved.version.version == 1
    finally:
        await engine.dispose()


@pytest.mark.integration
async def test_a_save_waits_for_an_open_delete_that_locked_first_then_makes_a_new_agent(
    isolated_db_url: str,
) -> None:
    owner = await _user(isolated_db_url)
    old = await _saved(isolated_db_url, owner, "Zero.")
    engine = create_async_engine(isolated_db_url)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    try:
        async with engine.connect() as deleter, sessions() as one:
            await deleter.begin()
            for sql, params in _delete_statements(old, lock_first=True):
                await deleter.execute(text(sql), params)
            task = asyncio.ensure_future(
                save_agent_text(one, owner_id=owner, text=agent_file("One."))
            )
            done, _ = await asyncio.wait({task}, timeout=1)
            assert not done, "the save did not wait for the open delete"
            await deleter.commit()
            saved = await asyncio.wait_for(task, timeout=5)
            await one.commit()
            assert saved.agent.id != old and saved.version.version == 1
    finally:
        await engine.dispose()


@pytest.mark.integration
async def test_a_delete_that_locks_first_waits_for_an_open_save_and_deletes_its_version(
    isolated_db_url: str,
) -> None:
    owner = await _user(isolated_db_url)
    old = await _saved(isolated_db_url, owner, "Zero.")
    engine = create_async_engine(isolated_db_url)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    try:
        async with sessions() as one, engine.connect() as deleter:
            saved = await save_agent_text(one, owner_id=owner, text=agent_file("One."))
            assert saved.version.version == 2

            async def delete() -> None:
                await deleter.begin()
                for sql, params in _delete_statements(old, lock_first=True):
                    await deleter.execute(text(sql), params)
                await deleter.commit()

            task = asyncio.ensure_future(delete())
            done, _ = await asyncio.wait({task}, timeout=1)
            assert not done, "the delete did not wait for the open save"
            await one.commit()
            await asyncio.wait_for(task, timeout=5)
        async with engine.connect() as check:
            rows = (
                await check.execute(
                    text(
                        "SELECT version, state FROM agent_versions WHERE agent_id = :a ORDER BY 1"
                    ),
                    {"a": old},
                )
            ).all()
            assert [tuple(r) for r in rows] == [(1, "deleted"), (2, "deleted")]
    finally:
        await engine.dispose()


@pytest.mark.integration
async def test_a_delete_that_does_not_lock_first_is_refused_by_the_rule_not_deadlocked(
    isolated_db_url: str,
) -> None:
    """A delete written without the lock clears the versions it can see,
    then waits on the agent's row behind the open save. Once the save
    commits, its new version still has text, so the agent's delete is
    refused by the store's own rule (SQLSTATE 23514), not by a deadlock."""
    owner = await _user(isolated_db_url)
    old = await _saved(isolated_db_url, owner, "Zero.")
    engine = create_async_engine(isolated_db_url)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    try:
        async with sessions() as one, engine.connect() as deleter:
            await save_agent_text(one, owner_id=owner, text=agent_file("One."))

            async def delete() -> None:
                await deleter.begin()
                for sql, params in _delete_statements(old, lock_first=False):
                    await deleter.execute(text(sql), params)

            task = asyncio.ensure_future(delete())
            done, _ = await asyncio.wait({task}, timeout=1)
            assert not done, "the delete did not wait for the open save"
            await one.commit()
            with pytest.raises(DBAPIError) as refused:
                await asyncio.wait_for(task, timeout=5)
            assert getattr(refused.value.orig, "sqlstate", None) == "23514"
            await deleter.rollback()
    finally:
        await engine.dispose()


async def _second_waits_for_first(url: str, owner: uuid.UUID) -> list[int]:
    """Save "One." in session one and hold it open; start "Two." in session
    two and check it is still waiting; then commit one, and two finishes."""
    engine = create_async_engine(url)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    try:
        async with sessions() as one, sessions() as two:
            first = await save_agent_text(one, owner_id=owner, text=agent_file("One."))
            second_task = asyncio.ensure_future(
                save_agent_text(two, owner_id=owner, text=agent_file("Two."))
            )
            done, _ = await asyncio.wait({second_task}, timeout=1)
            assert not done, "the second save did not wait for the first"
            await one.commit()
            second = await asyncio.wait_for(second_task, timeout=5)
            await two.commit()
            assert first.version.agent_id == second.version.agent_id
        async with sessions() as check:
            versions = (
                await check.execute(
                    select(AgentVersion.version)
                    .join(Agent, Agent.id == AgentVersion.agent_id)
                    .where(Agent.owner_id == owner)
                    .order_by(AgentVersion.version)
                )
            ).scalars()
            return list(versions)
    finally:
        await engine.dispose()


@pytest.mark.integration
async def test_a_save_waits_for_one_that_has_read_the_agent_but_written_nothing(
    isolated_db_url: str,
) -> None:
    """The first save is paused just after it reads the agent's row, before
    it reads the newest version or writes anything. The second save must
    still wait, or both would read the same newest version."""
    owner = await _user(isolated_db_url)
    engine = create_async_engine(isolated_db_url)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    try:
        async with sessions() as setup:
            await save_agent_text(setup, owner_id=owner, text=agent_file("Zero."))
            await setup.commit()

        async with sessions() as one, sessions() as two:
            paused, go_on = _pause_after(one, "FOR NO KEY UPDATE")
            first_task = asyncio.ensure_future(
                save_agent_text(one, owner_id=owner, text=agent_file("One."))
            )
            await asyncio.wait_for(paused.wait(), timeout=5)
            second_task = asyncio.ensure_future(
                save_agent_text(two, owner_id=owner, text=agent_file("Two."))
            )
            done, _ = await asyncio.wait({second_task}, timeout=1)
            assert not done, "the second save did not wait for the first"
            go_on.set()
            first = await asyncio.wait_for(first_task, timeout=5)
            await one.commit()
            second = await asyncio.wait_for(second_task, timeout=5)
            await two.commit()
            assert (first.version.version, second.version.version) == (2, 3)
    finally:
        await engine.dispose()


@pytest.mark.integration
async def test_two_first_saves_of_a_new_name_make_one_agent_and_two_versions(
    isolated_db_url: str,
) -> None:
    owner = await _user(isolated_db_url)
    assert await _second_waits_for_first(isolated_db_url, owner) == [1, 2]


@pytest.mark.integration
async def test_two_saves_of_an_existing_agent_take_consecutive_numbers(
    isolated_db_url: str,
) -> None:
    owner = await _user(isolated_db_url)
    engine = create_async_engine(isolated_db_url)
    try:
        async with async_sessionmaker(engine)() as setup:
            await save_agent_text(setup, owner_id=owner, text=agent_file("Zero."))
            await setup.commit()
    finally:
        await engine.dispose()
    assert await _second_waits_for_first(isolated_db_url, owner) == [1, 2, 3]


@pytest.mark.integration
async def test_saving_one_agent_does_not_wait_for_another_agents_save(
    isolated_db_url: str,
) -> None:
    owner = await _user(isolated_db_url)
    engine = create_async_engine(isolated_db_url)
    sessions = async_sessionmaker(engine)
    try:
        async with sessions() as one, sessions() as two:
            await save_agent_text(one, owner_id=owner, text=agent_file("A.", name="first"))
            await asyncio.wait_for(
                save_agent_text(two, owner_id=owner, text=agent_file("B.", name="second")),
                timeout=2,
            )
            await two.commit()
            await one.commit()
    finally:
        await engine.dispose()


@pytest.mark.unit
async def test_an_agent_deleted_on_both_tries_is_a_clean_conflict(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.agents import store
    from app.errors import AgentSaveConflict

    async def no_reserved_names(db: object) -> frozenset[str]:
        return frozenset()

    async def always_deleted(db: object, **kwargs: object) -> None:
        return None

    monkeypatch.setattr(store, "reserved_agent_names", no_reserved_names)
    monkeypatch.setattr(store, "_insert_and_lock", always_deleted)
    with pytest.raises(AgentSaveConflict) as conflict:
        await save_agent_text(
            object(),  # type: ignore[arg-type]
            owner_id=uuid.uuid4(),
            text=agent_file("One."),
        )
    assert conflict.value.http_status == 409
    assert conflict.value.effective_code == "agent_save_conflict"


# --- describe_text (no database) ------------------------------------------------


@pytest.mark.unit
def test_the_title_and_description_come_from_the_front_matter() -> None:
    described = describe_text("drafter", agent_file("Hi."))
    assert (described.title, described.description) == ("Drafter", "Drafts.")


@pytest.mark.unit
def test_a_shipped_text_with_its_version_line_reads_the_same() -> None:
    shipped = agent_file("Hi.").replace("schema: 1\n", "schema: 1\nversion: 2\n")
    assert describe_text("drafter", shipped).title == "Drafter"


@pytest.mark.unit
def test_with_no_title_the_name_is_the_title() -> None:
    untitled = agent_file("Hi.").replace("title: Drafter\n", "")
    assert describe_text("drafter", untitled).title == "drafter"


@pytest.mark.unit
def test_only_the_front_matter_is_read() -> None:
    # A body that is not YAML at all does not matter.
    described = describe_text("drafter", agent_file("key: [unclosed\n: : :"))
    assert described.title == "Drafter"


@pytest.mark.unit
@pytest.mark.parametrize(
    "unreadable",
    ["no front matter", "---\ntitle: open\n", "---\n: : [\n---\n", "---\n- a list\n---\n"],
)
def test_an_unreadable_front_matter_is_shown_by_the_name(unreadable: str) -> None:
    described = describe_text("drafter", unreadable)
    assert (described.title, described.description) == ("drafter", None)


@pytest.mark.unit
def test_a_crlf_text_reads_like_its_lf_text() -> None:
    crlf = agent_file("Hi.").replace("\n", "\r\n")
    described = describe_text("drafter", crlf)
    assert (described.title, described.description) == ("Drafter", "Drafts.")


@pytest.mark.integration
async def test_an_ordinary_front_matter_is_read_from_the_start_of_the_text_alone(
    db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A front matter of a few kilobytes, with plain delimiter lines, fits in
    the start of the text the read takes: no version is read in full."""
    from app.agents import store

    owner = uuid.uuid4()
    await db_session.execute(
        text("INSERT INTO users (id, email, hashed_password) VALUES (:i, :e, 'x')"),
        {"i": owner, "e": f"{owner.hex[:10]}@example.com"},
    )
    notes = "".join(f"# note {i:03d} " + "x" * 60 + "\n" for i in range(60))
    long_front = agent_file("Hi.").replace("schema: 1\n", "schema: 1\n" + notes)
    saved = await save_agent_text(db_session, owner_id=owner, text=long_front + "y" * 30_000)

    async def not_full(*args: object, **kwargs: object) -> None:
        raise AssertionError("a version was read in full")

    monkeypatch.setattr(store, "_full_texts", not_full)
    heads = await store.agent_version_heads(db_session, saved.agent)
    assert len(heads) == 1
    assert heads[0].head is not None and len(heads[0].head) < 30_000
    assert describe_text("drafter", heads[0].head).title == "Drafter"


@pytest.mark.unit
def test_a_deleted_version_has_no_title() -> None:
    described = describe_text("drafter", None)
    assert (described.title, described.description) == (None, None)


@pytest.mark.unit
async def test_a_refused_file_is_refused_before_the_database_is_touched() -> None:
    from app.agents import AgentFileInvalid

    class _NoDatabase:
        def __getattr__(self, name: str) -> object:
            raise AssertionError(f"the database was used: {name}")

    with pytest.raises(AgentFileInvalid):
        await save_agent_text(
            _NoDatabase(),  # type: ignore[arg-type]
            owner_id=uuid.uuid4(),
            text="not an agent file",
        )
