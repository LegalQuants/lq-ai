"""The rule triggers' locks must not get in the way of ordinary writes.

A reply is saved and its chat's ``updated_at`` set in one transaction, and a
version will be saved and its agent's ``updated_at`` set the same way. Two
such transactions at once must both finish, with no deadlock, and an
ordinary update of the chat or agent row must not wait for an open one.
Each test uses two real sessions on a database of its own.
"""

from __future__ import annotations

import asyncio
import uuid
from typing import Any

import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection, create_async_engine

pytestmark = pytest.mark.integration

FP = "e" * 64


async def _setup(url: str, statements: list[tuple[str, dict[str, Any]]]) -> None:
    engine = create_async_engine(url)
    try:
        async with engine.begin() as conn:
            for sql, params in statements:
                await conn.execute(text(sql), params)
    finally:
        await engine.dispose()


def _base(owner: uuid.UUID, agent: uuid.UUID, chat: uuid.UUID) -> list[tuple[str, dict[str, Any]]]:
    return [
        (
            "INSERT INTO users (id, email, hashed_password) VALUES (:i, :e, 'x')",
            {"i": owner, "e": f"{owner.hex[:10]}@example.com"},
        ),
        (
            "INSERT INTO agents (id, owner_id, name) VALUES (:a, :o, 'drafter')",
            {"a": agent, "o": owner},
        ),
        (
            "INSERT INTO agent_versions (agent_id, version, text, fingerprint) "
            "VALUES (:a, 1, 't', :f)",
            {"a": agent, "f": FP},
        ),
        ("INSERT INTO chats (id, owner_id) VALUES (:c, :o)", {"c": chat, "o": owner}),
    ]


async def _both_finish(
    url: str,
    first: list[tuple[str, dict[str, Any]]],
    second: list[tuple[str, dict[str, Any]]],
    then: tuple[str, dict[str, Any]],
) -> None:
    """Each session runs its ``first``/``second`` statements, then both run
    ``then`` at once. Both must commit: whichever finishes first commits,
    and the other then finishes too."""
    engine = create_async_engine(url)
    try:
        async with engine.connect() as one, engine.connect() as two:
            sessions: list[AsyncConnection] = [one, two]
            for conn, statements in zip(sessions, (first, second), strict=True):
                await conn.begin()
                for sql, params in statements:
                    await conn.execute(text(sql), params)
            pending = {
                asyncio.ensure_future(conn.execute(text(then[0]), then[1])): conn
                for conn in sessions
            }
            while pending:
                done, _ = await asyncio.wait(
                    pending, timeout=5, return_when=asyncio.FIRST_COMPLETED
                )
                assert done, "neither session could go on"
                for task in done:
                    task.result()  # raises on a deadlock
                    await pending.pop(task).commit()
    finally:
        await engine.dispose()


async def _does_not_wait(
    url: str,
    held: list[tuple[str, dict[str, Any]]],
    ordinary: tuple[str, dict[str, Any]],
) -> None:
    """Session one runs ``held`` and stays open; session two's ``ordinary``
    write must finish at once."""
    engine = create_async_engine(url)
    try:
        async with engine.connect() as one, engine.connect() as two:
            await one.begin()
            for sql, params in held:
                await one.execute(text(sql), params)
            await two.begin()
            await asyncio.wait_for(two.execute(text(ordinary[0]), ordinary[1]), timeout=2)
            await two.commit()
            await one.rollback()
    finally:
        await engine.dispose()


def _reply(chat: uuid.UUID, agent: uuid.UUID) -> tuple[str, dict[str, Any]]:
    return (
        "INSERT INTO messages (chat_id, role, kind, content, agent_id, agent_version) "
        "VALUES (:c, 'assistant', 'ai', 'x', :a, 1)",
        {"c": chat, "a": agent},
    )


async def test_two_replies_then_their_chat_updates_both_finish(isolated_db_url: str) -> None:
    owner, agent, chat = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    await _setup(isolated_db_url, _base(owner, agent, chat))
    await _both_finish(
        isolated_db_url,
        [_reply(chat, agent)],
        [_reply(chat, agent)],
        ("UPDATE chats SET updated_at = now() WHERE id = :c", {"c": chat}),
    )


async def test_a_chat_title_update_does_not_wait_for_an_open_reply(
    isolated_db_url: str,
) -> None:
    owner, agent, chat = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    await _setup(isolated_db_url, _base(owner, agent, chat))
    await _does_not_wait(
        isolated_db_url,
        [_reply(chat, agent)],
        ("UPDATE chats SET title = 'Renamed' WHERE id = :c", {"c": chat}),
    )


def _version(agent: uuid.UUID, number: int) -> tuple[str, dict[str, Any]]:
    return (
        "INSERT INTO agent_versions (agent_id, version, text, fingerprint) "
        "VALUES (:a, :v, 'new', :f)",
        {"a": agent, "v": number, "f": FP},
    )


async def test_two_version_saves_then_their_agent_updates_both_finish(
    isolated_db_url: str,
) -> None:
    owner, agent, chat = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    await _setup(isolated_db_url, _base(owner, agent, chat))
    await _both_finish(
        isolated_db_url,
        [_version(agent, 2)],
        [_version(agent, 3)],
        ("UPDATE agents SET updated_at = now() WHERE id = :a", {"a": agent}),
    )


async def test_an_agent_update_does_not_wait_for_an_open_version_save(
    isolated_db_url: str,
) -> None:
    owner, agent, chat = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    await _setup(isolated_db_url, _base(owner, agent, chat))
    await _does_not_wait(
        isolated_db_url,
        [_version(agent, 2)],
        ("UPDATE agents SET updated_at = now() WHERE id = :a", {"a": agent}),
    )


async def test_two_chats_moved_to_a_version_then_updated_both_finish(
    isolated_db_url: str,
) -> None:
    """The chat trigger locks the version a chat moves to; two chats moving
    to the same version, each then updated, must both finish."""
    owner, agent, chat = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    other = uuid.uuid4()
    await _setup(
        isolated_db_url,
        [
            *_base(owner, agent, chat),
            ("INSERT INTO chats (id, owner_id) VALUES (:c, :o)", {"c": other, "o": owner}),
        ],
    )
    move = "UPDATE chats SET agent_id = :a, agent_version = 1 WHERE id = :c"
    await _both_finish(
        isolated_db_url,
        [(move, {"a": agent, "c": chat})],
        [(move, {"a": agent, "c": other})],
        ("UPDATE agents SET updated_at = now() WHERE id = :a", {"a": agent}),
    )


async def test_a_default_version_save_and_a_withdrawal_then_agent_updates_both_finish(
    isolated_db_url: str,
) -> None:
    """The withdrawal locks the built-in agent row to count its active
    versions; a version save on that agent, then its agent update, must
    still finish alongside it."""
    builtin = uuid.uuid4()
    await _setup(
        isolated_db_url,
        [
            (
                "INSERT INTO agents (id, owner_id, name, is_builtin) "
                "VALUES (:a, NULL, 'lq-ai', true)",
                {"a": builtin},
            ),
            _version(builtin, 1),
            _version(builtin, 2),
        ],
    )
    await _both_finish(
        isolated_db_url,
        [_version(builtin, 3)],
        [
            (
                "UPDATE agent_versions SET state = 'withdrawn' WHERE agent_id = :a AND version = 1",
                {"a": builtin},
            )
        ],
        ("UPDATE agents SET updated_at = now() WHERE id = :a", {"a": builtin}),
    )
