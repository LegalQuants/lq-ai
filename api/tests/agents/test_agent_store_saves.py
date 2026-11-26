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
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.agents.store import describe_version, save_agent_text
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
            paused, go_on = asyncio.Event(), asyncio.Event()
            real_execute = one.execute
            calls = 0

            async def execute(*args: Any, **kwargs: Any) -> Any:
                nonlocal calls
                result = await real_execute(*args, **kwargs)
                calls += 1
                if calls == 2:  # the read of the agent's row
                    paused.set()
                    await go_on.wait()
                return result

            setattr(one, "execute", execute)  # noqa: B010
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


# --- describe_version (no database) ---------------------------------------------


def _agent(*, builtin: bool) -> Agent:
    return Agent(
        id=uuid.uuid4(),
        owner_id=None if builtin else uuid.uuid4(),
        name="drafter",
        is_builtin=builtin,
    )


def _version(body: str | None) -> AgentVersion:
    return AgentVersion(version=1, text=body, fingerprint="0" * 64, state="active")


@pytest.mark.unit
def test_a_users_version_is_read_in_store_mode() -> None:
    described = describe_version(_agent(builtin=False), _version(agent_file("Hi.")))
    assert (described.title, described.description) == ("Drafter", "Drafts.")


@pytest.mark.unit
def test_a_built_in_version_keeps_its_version_line_and_is_read_in_repo_mode() -> None:
    shipped = agent_file("Hi.").replace("schema: 1\n", "schema: 1\nversion: 2\n")
    described = describe_version(_agent(builtin=True), _version(shipped))
    assert described.title == "Drafter"
    # The same text read as a user's would carry a notice, not fail; a
    # built-in text without its version line is refused in repo mode.
    fallback = describe_version(_agent(builtin=True), _version(agent_file("Hi.")))
    assert (fallback.title, fallback.description) == ("drafter", None)


@pytest.mark.unit
def test_a_deleted_version_has_no_title() -> None:
    described = describe_version(_agent(builtin=False), _version(None))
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
