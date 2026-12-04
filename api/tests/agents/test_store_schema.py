"""The agent store's schema (migration 0081), on the migrated test database.

What the constraints refuse, written through the ORM where a model maps the
column and as plain SQL where the test is about the database itself.
"""

from __future__ import annotations

import importlib.util
import uuid
from collections.abc import Mapping
from pathlib import Path
from typing import Any

import pytest
from sqlalchemy import select, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncSession

from app.agents import fingerprint_agent_text, parse_agent_file
from app.models import Agent, AgentVersion, Chat, Message, User
from app.models.chat import MESSAGE_ENDED_VALUES
from tests.agents.test_shipped_agent_files import DEFAULT_AGENT

pytestmark = pytest.mark.integration

AGENT_TEXT = "---\nschema: 1\nname: drafter\ndescription: Drafts.\ntools: chat\n---\nDraft.\n"
FINGERPRINT = fingerprint_agent_text(AGENT_TEXT)


async def _user(db: AsyncSession) -> User:
    user = User(email=f"agents-{uuid.uuid4().hex[:8]}@example.com", hashed_password="x")
    db.add(user)
    await db.flush()
    return user


async def _agent(db: AsyncSession, owner: User | None, name: str = "drafter") -> Agent:
    agent = Agent(owner_id=owner.id if owner else None, name=name, is_builtin=owner is None)
    db.add(agent)
    await db.flush()
    return agent


async def _version(db: AsyncSession, agent: Agent, version: int = 1) -> AgentVersion:
    row = AgentVersion(agent_id=agent.id, version=version, text=AGENT_TEXT, fingerprint=FINGERPRINT)
    db.add(row)
    await db.flush()
    return row


async def _refused(db: AsyncSession, sql: str, params: Mapping[str, Any], constraint: str) -> None:
    """The statement fails, and the named constraint is the one that refused it."""
    with pytest.raises(DBAPIError) as refusal:
        async with db.begin_nested():
            await db.execute(text(sql), dict(params))
    assert constraint in str(refusal.value.orig)


async def test_every_new_column_round_trips_through_the_models(db_session: AsyncSession) -> None:
    owner = await _user(db_session)
    agent = await _agent(db_session, owner)
    await _version(db_session, agent)
    chat = Chat(owner_id=owner.id, agent_id=agent.id, agent_version=1, hidden=True)
    db_session.add(chat)
    await db_session.flush()
    reply = Message(
        chat_id=chat.id,
        role="assistant",
        kind="ai",
        content="Done.",
        agent_id=agent.id,
        agent_version=1,
        ended="rounds_limit",
    )
    db_session.add(reply)
    await db_session.flush()
    db_session.expunge_all()

    stored = (await db_session.execute(select(Agent).where(Agent.id == agent.id))).scalar_one()
    assert (stored.owner_id, stored.name, stored.is_builtin, stored.state) == (
        owner.id,
        "drafter",
        False,
        "active",
    )
    version = (
        await db_session.execute(select(AgentVersion).where(AgentVersion.agent_id == agent.id))
    ).scalar_one()
    assert (version.version, version.text, version.fingerprint, version.state) == (
        1,
        AGENT_TEXT,
        FINGERPRINT,
        "active",
    )
    chat_row = (await db_session.execute(select(Chat).where(Chat.id == chat.id))).scalar_one()
    assert (chat_row.agent_id, chat_row.agent_version, chat_row.hidden) == (agent.id, 1, True)
    reply_row = (
        await db_session.execute(select(Message).where(Message.id == reply.id))
    ).scalar_one()
    assert (reply_row.agent_id, reply_row.agent_version, reply_row.ended) == (
        agent.id,
        1,
        "rounds_limit",
    )


async def test_a_new_chat_and_message_have_no_agent_and_are_not_hidden(
    db_session: AsyncSession,
) -> None:
    owner = await _user(db_session)
    chat = Chat(owner_id=owner.id)
    db_session.add(chat)
    await db_session.flush()
    message = Message(chat_id=chat.id, role="user", kind="user", content="Hello")
    db_session.add(message)
    await db_session.flush()
    db_session.expunge_all()
    chat_row = (await db_session.execute(select(Chat).where(Chat.id == chat.id))).scalar_one()
    assert (chat_row.agent_id, chat_row.agent_version, chat_row.hidden) == (None, None, False)
    row = (await db_session.execute(select(Message).where(Message.id == message.id))).scalar_one()
    assert (row.agent_id, row.agent_version, row.ended) == (None, None, None)


async def test_the_shipped_default_file_is_stored_as_shipped(db_session: AsyncSession) -> None:
    """A built-in version keeps the repository file's text, ``version`` line
    included, under the fingerprint the file format gives it."""
    shipped = DEFAULT_AGENT.read_text(encoding="utf-8")
    parsed = parse_agent_file(shipped, mode="repo")
    assert parsed.version is not None
    builtin = await _agent(db_session, None, name=parsed.name)
    db_session.add(
        AgentVersion(
            agent_id=builtin.id,
            version=parsed.version,
            text=parsed.text,
            fingerprint=parsed.fingerprint,
        )
    )
    await db_session.flush()
    stored = (
        await db_session.execute(
            select(AgentVersion.text, AgentVersion.fingerprint).where(
                AgentVersion.agent_id == builtin.id
            )
        )
    ).one()
    assert "version: 1" in stored.text
    assert stored.fingerprint == fingerprint_agent_text(stored.text)


async def test_a_second_row_at_the_same_agent_and_version_is_refused(
    db_session: AsyncSession,
) -> None:
    agent = await _agent(db_session, await _user(db_session))
    await _version(db_session, agent)
    await _refused(
        db_session,
        "INSERT INTO agent_versions (agent_id, version, text, fingerprint) "
        "VALUES (:a, 1, 'other text', :f)",
        {"a": agent.id, "f": "b" * 64},
        "pk_agent_versions",
    )


@pytest.mark.parametrize(
    ("version", "fingerprint", "state", "body", "constraint"),
    [
        (0, "a" * 64, "active", "x", "chk_agent_versions_version_positive"),
        (1, "A" * 64, "active", "x", "chk_agent_versions_fingerprint"),
        (1, "a" * 63, "active", "x", "chk_agent_versions_fingerprint"),
        (1, "a" * 64, "retired", "x", "chk_agent_versions_state"),
        (1, "a" * 64, "active", None, "chk_agent_versions_text_kept"),
        (1, "a" * 64, "withdrawn", None, "chk_agent_versions_text_kept"),
        (1, "a" * 64, "deleted", "x", "chk_agent_versions_text_kept"),
    ],
)
async def test_version_rows_refuse_bad_values(
    db_session: AsyncSession,
    version: int,
    fingerprint: str,
    state: str,
    body: str | None,
    constraint: str,
) -> None:
    agent = await _agent(db_session, await _user(db_session))
    await _refused(
        db_session,
        "INSERT INTO agent_versions (agent_id, version, text, fingerprint, state) "
        "VALUES (:a, :v, :t, :f, :s)",
        {"a": agent.id, "v": version, "t": body, "f": fingerprint, "s": state},
        constraint,
    )


async def test_a_deleted_version_keeps_its_row_and_fingerprint(db_session: AsyncSession) -> None:
    agent = await _agent(db_session, await _user(db_session))
    await _version(db_session, agent)
    await db_session.execute(
        text(
            "UPDATE agent_versions SET state = 'deleted', text = NULL "
            "WHERE agent_id = :a AND version = 1"
        ),
        {"a": agent.id},
    )
    row = (
        await db_session.execute(
            text("SELECT fingerprint, text FROM agent_versions WHERE agent_id = :a"),
            {"a": agent.id},
        )
    ).one()
    assert (row.fingerprint, row.text) == (FINGERPRINT, None)


@pytest.mark.parametrize("table", ["chats", "messages"])
async def test_a_pointer_to_a_version_that_does_not_exist_is_refused(
    db_session: AsyncSession, table: str
) -> None:
    owner = await _user(db_session)
    agent = await _agent(db_session, owner)
    await _version(db_session, agent)
    if table == "chats":
        sql = "INSERT INTO chats (owner_id, agent_id, agent_version) VALUES (:o, :a, 2)"
        params: dict[str, Any] = {"o": owner.id, "a": agent.id}
    else:
        chat = Chat(owner_id=owner.id)
        db_session.add(chat)
        await db_session.flush()
        sql = (
            "INSERT INTO messages (chat_id, role, kind, content, agent_id, agent_version) "
            "VALUES (:c, 'assistant', 'ai', 'x', :a, 2)"
        )
        params = {"c": chat.id, "a": agent.id}
    await _refused(db_session, sql, params, f"fk_{table}_agent_version")


@pytest.mark.parametrize("table", ["chats", "messages"])
@pytest.mark.parametrize("half", ["agent_id", "agent_version"])
async def test_half_a_pointer_is_refused(db_session: AsyncSession, table: str, half: str) -> None:
    """With only one of the pair set the foreign key would not be checked at
    all, so the pair check refuses it."""
    owner = await _user(db_session)
    agent = await _agent(db_session, owner)
    await _version(db_session, agent)
    value = agent.id if half == "agent_id" else 1
    if table == "chats":
        sql = f"INSERT INTO chats (owner_id, {half}) VALUES (:o, :v)"
        params: dict[str, Any] = {"o": owner.id, "v": value}
    else:
        chat = Chat(owner_id=owner.id)
        db_session.add(chat)
        await db_session.flush()
        sql = (
            f"INSERT INTO messages (chat_id, role, kind, content, {half}) "
            "VALUES (:c, 'assistant', 'ai', 'x', :v)"
        )
        params = {"c": chat.id, "v": value}
    await _refused(db_session, sql, params, f"chk_{table}_agent_pointer_pair")


async def test_a_version_something_points_at_cannot_be_removed(db_session: AsyncSession) -> None:
    owner = await _user(db_session)
    agent = await _agent(db_session, owner)
    await _version(db_session, agent)
    db_session.add(Chat(owner_id=owner.id, agent_id=agent.id, agent_version=1))
    await db_session.flush()
    await _refused(
        db_session,
        "DELETE FROM agent_versions WHERE agent_id = :a",
        {"a": agent.id},
        "fk_chats_agent_version",
    )


async def test_every_ended_value_is_accepted_on_a_reply(db_session: AsyncSession) -> None:
    owner = await _user(db_session)
    chat = Chat(owner_id=owner.id)
    db_session.add(chat)
    await db_session.flush()
    for value in MESSAGE_ENDED_VALUES:
        db_session.add(
            Message(chat_id=chat.id, role="assistant", kind="ai", content="x", ended=value)
        )
    await db_session.flush()
    stored = (
        await db_session.execute(select(Message.ended).where(Message.chat_id == chat.id))
    ).scalars()
    assert sorted(str(value) for value in stored) == sorted(MESSAGE_ENDED_VALUES)
    assert len(MESSAGE_ENDED_VALUES) == 7


@pytest.mark.parametrize(
    ("role", "ended"),
    [
        ("assistant", "refused"),
        ("assistant", "stopped"),
        ("assistant", ""),
        ("user", "completed"),
    ],
)
async def test_ended_outside_the_seven_or_on_a_user_message_is_refused(
    db_session: AsyncSession, role: str, ended: str
) -> None:
    owner = await _user(db_session)
    chat = Chat(owner_id=owner.id)
    db_session.add(chat)
    await db_session.flush()
    await _refused(
        db_session,
        "INSERT INTO messages (chat_id, role, kind, content, ended) VALUES (:c, :r, 'ai', 'x', :e)",
        {"c": chat.id, "r": role, "e": ended},
        "chk_messages_ended",
    )


async def test_an_agent_pointer_on_a_user_message_is_refused(db_session: AsyncSession) -> None:
    owner = await _user(db_session)
    agent = await _agent(db_session, owner)
    await _version(db_session, agent)
    chat = Chat(owner_id=owner.id)
    db_session.add(chat)
    await db_session.flush()
    await _refused(
        db_session,
        "INSERT INTO messages (chat_id, role, kind, content, agent_id, agent_version) "
        "VALUES (:c, 'user', 'user', 'x', :a, 1)",
        {"c": chat.id, "a": agent.id},
        "chk_messages_agent_on_reply",
    )


async def test_a_hidden_chat_needs_an_agent(db_session: AsyncSession) -> None:
    owner = await _user(db_session)
    await _refused(
        db_session,
        "INSERT INTO chats (owner_id, hidden) VALUES (:o, true)",
        {"o": owner.id},
        "chk_chats_hidden_has_agent",
    )


async def test_hidden_chats_are_found_by_agent_and_owner(db_session: AsyncSession) -> None:
    """The partial index that finds hidden chats exists with that column order
    and only covers hidden chats."""
    definition = (
        await db_session.execute(
            text("SELECT indexdef FROM pg_indexes WHERE indexname = 'idx_chats_hidden_by_agent'")
        )
    ).scalar_one()
    assert "(agent_id, owner_id, created_at DESC)" in definition
    assert definition.endswith("WHERE hidden")


# --- the built-in agent ------------------------------------------------------


@pytest.mark.parametrize(
    ("owner", "is_builtin"),
    [("none", False), ("user", True)],
)
async def test_built_in_means_no_owner(
    db_session: AsyncSession, owner: str, is_builtin: bool
) -> None:
    user = await _user(db_session)
    await _refused(
        db_session,
        "INSERT INTO agents (owner_id, name, is_builtin) VALUES (:o, 'drafter', :b)",
        {"o": user.id if owner == "user" else None, "b": is_builtin},
        "chk_agents_builtin_has_no_owner",
    )


@pytest.mark.parametrize("state", ["retired", "deleted"])
async def test_the_built_in_agent_cannot_be_retired_or_deleted(
    db_session: AsyncSession, state: str
) -> None:
    builtin = await _agent(db_session, None, name="lq-ai")
    await _refused(
        db_session,
        "UPDATE agents SET state = :s WHERE id = :a",
        {"s": state, "a": builtin.id},
        "chk_agents_builtin_active",
    )


async def test_one_built_in_agent_per_name(db_session: AsyncSession) -> None:
    await _agent(db_session, None, name="lq-ai")
    await _refused(
        db_session,
        "INSERT INTO agents (owner_id, name, is_builtin) VALUES (NULL, 'lq-ai', true)",
        {},
        "uq_agents_builtin_name",
    )


async def test_a_user_may_use_the_built_in_agent_s_name(db_session: AsyncSession) -> None:
    await _agent(db_session, None, name="lq-ai")
    await _agent(db_session, await _user(db_session), name="lq-ai")


# --- names and states -------------------------------------------------------


async def test_one_live_agent_per_owner_and_name(db_session: AsyncSession) -> None:
    owner = await _user(db_session)
    first = await _agent(db_session, owner)
    await _refused(
        db_session,
        "INSERT INTO agents (owner_id, name) VALUES (:o, 'drafter')",
        {"o": owner.id},
        "uq_agents_owner_name",
    )
    # A deleted agent keeps its name, and the name can be used again.
    await db_session.execute(
        text("UPDATE agents SET state = 'deleted' WHERE id = :a"), {"a": first.id}
    )
    again = await _agent(db_session, owner)
    names = (
        await db_session.execute(
            select(Agent.name, Agent.state).where(Agent.owner_id == owner.id).order_by(Agent.state)
        )
    ).all()
    assert [tuple(row) for row in names] == [("drafter", "active"), ("drafter", "deleted")]
    assert again.id != first.id


@pytest.mark.parametrize(
    ("name", "state", "constraint"),
    [
        ("Drafter", "active", "chk_agents_name"),
        ("1drafter", "active", "chk_agents_name"),
        ("a" * 65, "active", "chk_agents_name"),
        ("drafter", "withdrawn", "chk_agents_state"),
    ],
)
async def test_agent_rows_refuse_bad_values(
    db_session: AsyncSession, name: str, state: str, constraint: str
) -> None:
    owner = await _user(db_session)
    await _refused(
        db_session,
        "INSERT INTO agents (owner_id, name, state) VALUES (:o, :n, :s)",
        {"o": owner.id, "n": name, "s": state},
        constraint,
    )


def test_the_model_and_the_migration_agree_on_the_seven_values() -> None:
    path = Path(__file__).resolve().parents[2] / "alembic" / "versions" / "0081_agent_store.py"
    spec = importlib.util.spec_from_file_location("migration_0081", path)
    assert spec is not None and spec.loader is not None
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    assert tuple(migration.ENDED_VALUES) == MESSAGE_ENDED_VALUES


async def test_deleting_a_user_account_removes_their_agents(db_session: AsyncSession) -> None:
    """The account-deletion job removes chats first, so the owner's agents and
    versions go with the user even when a chat and a reply pointed at them."""
    from app.workers.user_deletion import hard_delete_user_for_test

    owner = await _user(db_session)
    agent = await _agent(db_session, owner)
    await _version(db_session, agent)
    chat = Chat(owner_id=owner.id, agent_id=agent.id, agent_version=1)
    db_session.add(chat)
    await db_session.flush()
    db_session.add(
        Message(
            chat_id=chat.id,
            role="assistant",
            kind="ai",
            content="x",
            agent_id=agent.id,
            agent_version=1,
            ended="completed",
        )
    )
    await db_session.flush()
    agent_id = agent.id

    await hard_delete_user_for_test(db_session, owner)
    await db_session.flush()

    agents = await db_session.execute(
        text("SELECT count(*) FROM agents WHERE id = :a"), {"a": agent_id}
    )
    assert agents.scalar_one() == 0
    left = await db_session.execute(
        text("SELECT count(*) FROM agent_versions WHERE agent_id = :a"), {"a": agent_id}
    )
    assert left.scalar_one() == 0
