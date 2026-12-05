"""The agent store's rules across tables (migration 0081 triggers).

1. A chat's agent, and a reply's agent, is the chat owner's or the built-in
   agent: checked from the chat, the reply and a change of the chat's owner.
2. A built-in agent's version is never deleted.
3. An agent is deleted only once every version has lost its text.
4. A chat points only at an active version. A reply may name any version.
5. An agent's owner and built-in flag, and a version's agent, never change.
6. A chat is never set to a retired agent; chats already on one are untouched.
7. The built-in agent's only active version never leaves use.

Each rule is tested from every table that can break it, then under two
concurrent sessions, then in the write order docs/db-schema.md gives.
"""

from __future__ import annotations

import asyncio
import hashlib
import uuid
from collections.abc import Mapping
from typing import Any

import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

from app.models import Agent, AgentVersion, Chat, Message, User

pytestmark = pytest.mark.integration

FP = "d" * 64
CHAT_RULE = "a chat's agent must be its owner's or the built-in agent"
REPLY_RULE = "a reply's agent must be its chat owner's or the built-in agent"
BUILTIN_RULE = "a built-in agent's version cannot be deleted"
DELETE_RULE = "a deleted agent's versions must all be deleted first"
ACTIVE_RULE = "a chat may point only at an active agent version"
AGENT_FIXED = "an agent's owner and built-in flag never change"
VERSION_FIXED = "a version's agent never changes"
RETIRED_RULE = "a chat cannot be set to a retired agent"
LAST_DEFAULT_RULE = "the built-in agent's only active version cannot leave use"
REPLY_VERSION_RULE = "a reply cannot name a deleted agent version"


async def _user(db: AsyncSession) -> User:
    user = User(email=f"rules-{uuid.uuid4().hex[:8]}@example.com", hashed_password="x")
    db.add(user)
    await db.flush()
    return user


async def _agent(db: AsyncSession, owner: User | None, *, versions: int = 1) -> Agent:
    agent = Agent(
        owner_id=owner.id if owner else None,
        name="lq-ai" if owner is None else "drafter",
        is_builtin=owner is None,
    )
    db.add(agent)
    await db.flush()
    for number in range(1, versions + 1):
        db.add(AgentVersion(agent_id=agent.id, version=number, text="t", fingerprint=FP))
    await db.flush()
    return agent


async def _chat(db: AsyncSession, owner: User, agent: Agent | None = None) -> Chat:
    chat = Chat(
        owner_id=owner.id,
        agent_id=agent.id if agent else None,
        agent_version=1 if agent else None,
    )
    db.add(chat)
    await db.flush()
    return chat


async def _reply(db: AsyncSession, chat: Chat, agent: Agent, version: int = 1) -> Message:
    reply = Message(
        chat_id=chat.id,
        role="assistant",
        kind="ai",
        content="x",
        agent_id=agent.id,
        agent_version=version,
    )
    db.add(reply)
    await db.flush()
    return reply


async def _run(db: AsyncSession, sql: str, params: Mapping[str, Any]) -> None:
    await db.execute(text(sql), dict(params))


async def _refused(db: AsyncSession, sql: str, params: Mapping[str, Any], message: str) -> None:
    with pytest.raises(DBAPIError) as refusal:
        async with db.begin_nested():
            await db.execute(text(sql), dict(params))
    assert message in str(refusal.value.orig)


# --- rule 1: a chat's agent is its owner's or the built-in one --------------


async def test_a_chat_may_use_its_owner_s_agent_or_the_built_in_one(
    db_session: AsyncSession,
) -> None:
    owner = await _user(db_session)
    await _chat(db_session, owner, await _agent(db_session, owner))
    await _chat(db_session, owner, await _agent(db_session, None))


async def test_a_chat_on_another_user_s_agent_is_refused(db_session: AsyncSession) -> None:
    owner, other = await _user(db_session), await _user(db_session)
    agent = await _agent(db_session, owner)
    sql = "INSERT INTO chats (owner_id, agent_id, agent_version) VALUES (:o, :a, 1)"
    await _refused(db_session, sql, {"o": other.id, "a": agent.id}, CHAT_RULE)
    chat = await _chat(db_session, other)
    await _refused(
        db_session,
        "UPDATE chats SET agent_id = :a, agent_version = 1 WHERE id = :c",
        {"a": agent.id, "c": chat.id},
        CHAT_RULE,
    )


async def test_moving_a_chat_to_another_owner_keeps_the_chat_rule(
    db_session: AsyncSession,
) -> None:
    owner, other = await _user(db_session), await _user(db_session)
    chat = await _chat(db_session, owner, await _agent(db_session, owner))
    await _refused(
        db_session,
        "UPDATE chats SET owner_id = :o WHERE id = :c",
        {"o": other.id, "c": chat.id},
        CHAT_RULE,
    )


# --- rule 1 on replies ------------------------------------------------------


async def test_a_reply_may_name_its_chat_owner_s_agent_or_the_built_in_one(
    db_session: AsyncSession,
) -> None:
    owner = await _user(db_session)
    chat = await _chat(db_session, owner)
    await _reply(db_session, chat, await _agent(db_session, owner))
    await _reply(db_session, chat, await _agent(db_session, None))


async def test_a_reply_naming_another_user_s_agent_is_refused(db_session: AsyncSession) -> None:
    owner, other = await _user(db_session), await _user(db_session)
    agent = await _agent(db_session, owner)
    chat = await _chat(db_session, other)
    insert = (
        "INSERT INTO messages (chat_id, role, kind, content, agent_id, agent_version) "
        "VALUES (:c, 'assistant', 'ai', 'x', :a, 1)"
    )
    await _refused(db_session, insert, {"c": chat.id, "a": agent.id}, REPLY_RULE)
    plain = Message(chat_id=chat.id, role="assistant", kind="ai", content="x")
    db_session.add(plain)
    await db_session.flush()
    await _refused(
        db_session,
        "UPDATE messages SET agent_id = :a, agent_version = 1 WHERE id = :m",
        {"a": agent.id, "m": plain.id},
        REPLY_RULE,
    )


async def test_moving_a_reply_to_another_user_s_chat_is_refused(
    db_session: AsyncSession,
) -> None:
    owner, other = await _user(db_session), await _user(db_session)
    agent = await _agent(db_session, owner)
    reply = await _reply(db_session, await _chat(db_session, owner), agent)
    elsewhere = await _chat(db_session, other)
    await _refused(
        db_session,
        "UPDATE messages SET chat_id = :c WHERE id = :m",
        {"c": elsewhere.id, "m": reply.id},
        REPLY_RULE,
    )


async def test_moving_a_chat_to_another_owner_keeps_the_reply_rule(
    db_session: AsyncSession,
) -> None:
    owner, other = await _user(db_session), await _user(db_session)
    chat = await _chat(db_session, owner)
    await _reply(db_session, chat, await _agent(db_session, owner))
    await _refused(
        db_session,
        "UPDATE chats SET owner_id = :o WHERE id = :c",
        {"o": other.id, "c": chat.id},
        REPLY_RULE,
    )


async def test_a_chat_with_built_in_replies_may_change_owner(db_session: AsyncSession) -> None:
    owner, other = await _user(db_session), await _user(db_session)
    chat = await _chat(db_session, owner)
    await _reply(db_session, chat, await _agent(db_session, None))
    await _run(
        db_session, "UPDATE chats SET owner_id = :o WHERE id = :c", {"o": other.id, "c": chat.id}
    )


# --- rule 2: a built-in agent's version is never deleted --------------------


async def test_a_built_in_version_cannot_be_deleted(db_session: AsyncSession) -> None:
    builtin = await _agent(db_session, None)
    await _refused(
        db_session,
        "UPDATE agent_versions SET state = 'deleted', text = NULL WHERE agent_id = :a",
        {"a": builtin.id},
        BUILTIN_RULE,
    )
    await _refused(
        db_session,
        "INSERT INTO agent_versions (agent_id, version, text, fingerprint, state) "
        "VALUES (:a, 2, NULL, :f, 'deleted')",
        {"a": builtin.id, "f": FP},
        BUILTIN_RULE,
    )


async def test_a_built_in_version_may_be_withdrawn(db_session: AsyncSession) -> None:
    builtin = await _agent(db_session, None, versions=2)
    await _run(
        db_session,
        "UPDATE agent_versions SET state = 'withdrawn' WHERE agent_id = :a AND version = 1",
        {"a": builtin.id},
    )


# --- rule 3: deleted only once every version has lost its text --------------


async def test_an_agent_with_text_left_cannot_be_deleted(db_session: AsyncSession) -> None:
    agent = await _agent(db_session, await _user(db_session), versions=2)
    await _run(
        db_session,
        "UPDATE agent_versions SET state = 'deleted', text = NULL "
        "WHERE agent_id = :a AND version = 1",
        {"a": agent.id},
    )
    await _refused(
        db_session,
        "UPDATE agents SET state = 'deleted' WHERE id = :a",
        {"a": agent.id},
        DELETE_RULE,
    )


async def test_a_deleted_agent_cannot_regain_text(db_session: AsyncSession) -> None:
    agent = await _agent(db_session, await _user(db_session))
    await _run(
        db_session,
        "UPDATE agent_versions SET state = 'deleted', text = NULL WHERE agent_id = :a",
        {"a": agent.id},
    )
    await _run(db_session, "UPDATE agents SET state = 'deleted' WHERE id = :a", {"a": agent.id})
    await _refused(
        db_session,
        "INSERT INTO agent_versions (agent_id, version, text, fingerprint) "
        "VALUES (:a, 2, 'new', :f)",
        {"a": agent.id, "f": FP},
        DELETE_RULE,
    )
    await _refused(
        db_session,
        "UPDATE agent_versions SET state = 'active', text = 'back' WHERE agent_id = :a",
        {"a": agent.id},
        DELETE_RULE,
    )


# --- rule 4: a chat points only at an active version -----------------------


@pytest.mark.parametrize("state", ["withdrawn", "deleted"])
async def test_a_chat_on_a_version_out_of_use_is_refused(
    db_session: AsyncSession, state: str
) -> None:
    owner = await _user(db_session)
    agent = await _agent(db_session, owner)
    body = "NULL" if state == "deleted" else "text"
    await _run(
        db_session,
        f"UPDATE agent_versions SET state = :s, text = {body} WHERE agent_id = :a",
        {"s": state, "a": agent.id},
    )
    await _refused(
        db_session,
        "INSERT INTO chats (owner_id, agent_id, agent_version) VALUES (:o, :a, 1)",
        {"o": owner.id, "a": agent.id},
        ACTIVE_RULE,
    )


@pytest.mark.parametrize("state", ["withdrawn", "deleted"])
async def test_a_version_a_chat_is_on_cannot_leave_use(
    db_session: AsyncSession, state: str
) -> None:
    owner = await _user(db_session)
    agent = await _agent(db_session, owner)
    await _chat(db_session, owner, agent)
    body = "NULL" if state == "deleted" else "text"
    await _refused(
        db_session,
        f"UPDATE agent_versions SET state = :s, text = {body} WHERE agent_id = :a",
        {"s": state, "a": agent.id},
        ACTIVE_RULE,
    )


async def test_a_reply_may_name_a_version_out_of_use(db_session: AsyncSession) -> None:
    """An old reply rightly names the version it ran on, whatever became of
    it. A new reply may name a withdrawn version but not a deleted one
    (migration 0082)."""
    owner = await _user(db_session)
    agent = await _agent(db_session, owner, versions=2)
    chat = await _chat(db_session, owner)
    old = await _reply(db_session, chat, agent, 2)
    await _run(
        db_session,
        "UPDATE agent_versions SET state = 'withdrawn' WHERE agent_id = :a AND version = 1",
        {"a": agent.id},
    )
    await _run(
        db_session,
        "UPDATE agent_versions SET state = 'deleted', text = NULL "
        "WHERE agent_id = :a AND version = 2",
        {"a": agent.id},
    )
    await _reply(db_session, chat, agent, 1)
    await _refused(
        db_session,
        "INSERT INTO messages (chat_id, role, kind, content, agent_id, agent_version) "
        "VALUES (:c, 'assistant', 'ai', 'x', :a, 2)",
        {"c": chat.id, "a": agent.id},
        REPLY_VERSION_RULE,
    )
    # The old reply keeps naming it; an update that leaves the pointer as
    # it is passes, and one that moves a reply onto it is refused.
    await _run(
        db_session,
        "UPDATE messages SET content = 'edited', agent_version = 2 WHERE id = :m",
        {"m": old.id},
    )
    await _refused(
        db_session,
        "UPDATE messages SET agent_version = 2 WHERE chat_id = :c AND agent_version = 1",
        {"c": chat.id},
        REPLY_VERSION_RULE,
    )


# --- the write order --------------------------------------------------------


async def test_withdrawing_a_default_version_moves_its_chats_first(
    db_session: AsyncSession,
) -> None:
    owner = await _user(db_session)
    builtin = await _agent(db_session, None, versions=2)
    chat = await _chat(db_session, owner, builtin)
    await _reply(db_session, chat, builtin, 1)
    # Move the chats, then withdraw: both in one transaction.
    await _run(
        db_session,
        "UPDATE chats SET agent_version = 2 WHERE agent_id = :a AND agent_version = 1",
        {"a": builtin.id},
    )
    await _run(
        db_session,
        "UPDATE agent_versions SET state = 'withdrawn' WHERE agent_id = :a AND version = 1",
        {"a": builtin.id},
    )


async def test_deleting_an_agent_moves_chats_then_empties_versions_then_marks_it(
    db_session: AsyncSession,
) -> None:
    owner = await _user(db_session)
    builtin = await _agent(db_session, None)
    agent = await _agent(db_session, owner, versions=2)
    chat = await _chat(db_session, owner, agent)
    await _reply(db_session, chat, agent, 1)
    await _run(
        db_session,
        "UPDATE chats SET agent_id = :b, agent_version = 1 WHERE agent_id = :a",
        {"b": builtin.id, "a": agent.id},
    )
    await _run(
        db_session,
        "UPDATE agent_versions SET state = 'deleted', text = NULL WHERE agent_id = :a",
        {"a": agent.id},
    )
    await _run(db_session, "UPDATE agents SET state = 'deleted' WHERE id = :a", {"a": agent.id})
    kept = (
        await db_session.execute(
            text(
                "SELECT a.name, count(m.id) FROM agents a "
                "JOIN messages m ON m.agent_id = a.id WHERE a.id = :a GROUP BY a.name"
            ),
            {"a": agent.id},
        )
    ).one()
    assert tuple(kept) == ("drafter", 1)


# --- account deletion -------------------------------------------------------


async def test_account_deletion_is_never_blocked_by_an_agent_pointer(
    db_session: AsyncSession,
) -> None:
    """Every kind of pointer the database admits, around two users; deleting
    one of them runs the deletion job's steps to the end."""
    from app.workers.user_deletion import hard_delete_user_for_test

    leaving, staying = await _user(db_session), await _user(db_session)
    builtin = await _agent(db_session, None, versions=2)
    mine = await _agent(db_session, leaving, versions=3)
    theirs = await _agent(db_session, staying)
    # The leaving user's chats: on their own agent and on the built-in one,
    # with replies naming their versions, one later withdrawn, one deleted.
    own_chat = await _chat(db_session, leaving, mine)
    for version in (1, 2, 3):
        await _reply(db_session, own_chat, mine, version)
    await _reply(db_session, await _chat(db_session, leaving, builtin), builtin)
    await _run(
        db_session,
        "UPDATE agent_versions SET state = 'withdrawn' WHERE agent_id = :a AND version = 2",
        {"a": mine.id},
    )
    await _run(
        db_session,
        "UPDATE agent_versions SET state = 'deleted', text = NULL "
        "WHERE agent_id = :a AND version = 3",
        {"a": mine.id},
    )
    # The staying user's chats: on their own agent and on the built-in one.
    other_chat = await _chat(db_session, staying, theirs)
    await _reply(db_session, other_chat, theirs)
    await _reply(db_session, other_chat, builtin, 2)
    await _chat(db_session, staying, builtin)

    await hard_delete_user_for_test(db_session, leaving)
    await db_session.flush()

    counts = (
        await db_session.execute(
            text(
                "SELECT (SELECT count(*) FROM agents WHERE owner_id = :l), "
                "(SELECT count(*) FROM agent_versions WHERE agent_id = :m), "
                "(SELECT count(*) FROM users WHERE id = :l), "
                "(SELECT count(*) FROM messages WHERE chat_id = :c)"
            ),
            {"l": leaving.id, "m": mine.id, "c": other_chat.id},
        )
    ).one()
    assert tuple(counts) == (0, 0, 0, 2)


# --- the triggers themselves -----------------------------------------------


async def test_the_rule_triggers_are_the_ones_the_migration_creates(
    db_session: AsyncSession,
) -> None:
    rows = (
        await db_session.execute(
            text(
                "SELECT t.tgname, pg_get_triggerdef(t.oid) FROM pg_trigger t "
                "JOIN pg_class c ON c.oid = t.tgrelid "
                "JOIN pg_proc p ON p.oid = t.tgfoid "
                "WHERE NOT t.tgisinternal AND ("
                "  c.relname IN ('agents', 'agent_versions') "
                "  OR (c.relname IN ('chats', 'messages') AND p.proname LIKE 'enforce\\_%')"
                ") ORDER BY t.tgname"
            )
        )
    ).all()
    assert dict(rows) == {
        "trg_agent_versions_rules": (
            "CREATE TRIGGER trg_agent_versions_rules AFTER INSERT OR UPDATE OF agent_id, "
            "state, text ON public.agent_versions FOR EACH ROW EXECUTE FUNCTION "
            "enforce_agent_version_rules()"
        ),
        "trg_agents_rules": (
            "CREATE TRIGGER trg_agents_rules AFTER UPDATE OF owner_id, is_builtin, state "
            "ON public.agents FOR EACH ROW WHEN ((((old.owner_id IS DISTINCT FROM "
            "new.owner_id) OR (old.is_builtin IS DISTINCT FROM new.is_builtin)) OR "
            "((new.state = 'deleted'::text) AND (old.state <> 'deleted'::text)))) "
            "EXECUTE FUNCTION "
            "enforce_agent_rules()"
        ),
        "trg_agents_set_updated_at": (
            "CREATE TRIGGER trg_agents_set_updated_at BEFORE UPDATE ON public.agents "
            "FOR EACH ROW EXECUTE FUNCTION set_updated_at()"
        ),
        "trg_chats_agent_pointer": (
            "CREATE TRIGGER trg_chats_agent_pointer AFTER INSERT OR UPDATE OF agent_id, "
            "agent_version, owner_id ON public.chats FOR EACH ROW WHEN ((new.agent_id IS "
            "NOT NULL)) EXECUTE FUNCTION enforce_chat_agent()"
        ),
        "trg_chats_owner_replies": (
            "CREATE TRIGGER trg_chats_owner_replies AFTER UPDATE OF owner_id ON "
            "public.chats FOR EACH ROW WHEN ((old.owner_id IS DISTINCT FROM "
            "new.owner_id)) EXECUTE FUNCTION enforce_chat_owner_replies()"
        ),
        "trg_messages_agent_pointer": (
            "CREATE TRIGGER trg_messages_agent_pointer AFTER INSERT OR UPDATE OF "
            "agent_id, agent_version, chat_id ON public.messages FOR EACH ROW WHEN "
            "((new.agent_id IS NOT NULL)) EXECUTE FUNCTION enforce_reply_agent()"
        ),
        # Migration 0082.
        "trg_messages_reply_version": (
            "CREATE TRIGGER trg_messages_reply_version AFTER INSERT OR UPDATE OF "
            "agent_id, agent_version ON public.messages FOR EACH ROW WHEN "
            "((new.agent_id IS NOT NULL)) EXECUTE FUNCTION enforce_reply_version()"
        ),
    }


# --- two sessions at once ---------------------------------------------------


async def _race(
    url: str,
    setup: list[tuple[str, dict[str, Any]]],
    first: tuple[str, dict[str, Any]],
    second: tuple[str, dict[str, Any]],
    message: str,
) -> None:
    """Session one writes and holds its transaction open; session two's write
    must wait for it, then see it and be refused. Without the row lock, both
    would pass and the committed state would break the rule."""
    engine = create_async_engine(url)
    try:
        async with engine.begin() as conn:
            for sql, params in setup:
                await conn.execute(text(sql), params)
        async with engine.connect() as one, engine.connect() as two:
            await one.begin()
            await one.execute(text(first[0]), first[1])
            await two.begin()
            waiting = asyncio.ensure_future(two.execute(text(second[0]), second[1]))
            await asyncio.sleep(0.5)
            assert not waiting.done(), "session two did not wait for session one"
            await one.commit()
            with pytest.raises(DBAPIError) as refusal:
                await waiting
            assert message in str(refusal.value.orig)
            await two.rollback()
    finally:
        await engine.dispose()


def _people(*ids: uuid.UUID) -> list[tuple[str, dict[str, Any]]]:
    return [
        (
            "INSERT INTO users (id, email, hashed_password) VALUES (:i, :e, 'x')",
            {"i": i, "e": f"{i.hex[:10]}@example.com"},
        )
        for i in ids
    ]


def _agent_rows(agent: uuid.UUID, owner: uuid.UUID | None) -> list[tuple[str, dict[str, Any]]]:
    return [
        (
            "INSERT INTO agents (id, owner_id, name, is_builtin) VALUES (:a, :o, 'drafter', :b)",
            {"a": agent, "o": owner, "b": owner is None},
        ),
        (
            "INSERT INTO agent_versions (agent_id, version, text, fingerprint) "
            "VALUES (:a, 1, 't', :f)",
            {"a": agent, "f": FP},
        ),
    ]


async def test_race_chat_changes_owner_while_a_reply_names_the_old_owner_s_agent(
    isolated_db_url: str,
) -> None:
    owner, other, agent, chat = uuid.uuid4(), uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    await _race(
        isolated_db_url,
        _people(owner, other)
        + _agent_rows(agent, owner)
        + [("INSERT INTO chats (id, owner_id) VALUES (:c, :o)", {"c": chat, "o": owner})],
        ("UPDATE chats SET owner_id = :o WHERE id = :c", {"o": other, "c": chat}),
        (
            "INSERT INTO messages (chat_id, role, kind, content, agent_id, agent_version) "
            "VALUES (:c, 'assistant', 'ai', 'x', :a, 1)",
            {"c": chat, "a": agent},
        ),
        REPLY_RULE,
    )


async def test_race_agent_is_deleted_while_a_version_is_saved(isolated_db_url: str) -> None:
    owner, agent = uuid.uuid4(), uuid.uuid4()
    await _race(
        isolated_db_url,
        _people(owner)
        + _agent_rows(agent, owner)
        + [
            (
                "UPDATE agent_versions SET state = 'deleted', text = NULL WHERE agent_id = :a",
                {"a": agent},
            )
        ],
        ("UPDATE agents SET state = 'deleted' WHERE id = :a", {"a": agent}),
        (
            "INSERT INTO agent_versions (agent_id, version, text, fingerprint) "
            "VALUES (:a, 2, 'new', :f)",
            {"a": agent, "f": FP},
        ),
        DELETE_RULE,
    )


async def test_race_version_is_withdrawn_while_a_chat_takes_it(isolated_db_url: str) -> None:
    owner, agent = uuid.uuid4(), uuid.uuid4()
    await _race(
        isolated_db_url,
        _people(owner) + _agent_rows(agent, owner),
        (
            "UPDATE agent_versions SET state = 'withdrawn' WHERE agent_id = :a",
            {"a": agent},
        ),
        (
            "INSERT INTO chats (owner_id, agent_id, agent_version) VALUES (:o, :a, 1)",
            {"o": owner, "a": agent},
        ),
        ACTIVE_RULE,
    )


async def test_race_a_chat_takes_a_version_while_it_is_withdrawn(isolated_db_url: str) -> None:
    owner, agent = uuid.uuid4(), uuid.uuid4()
    await _race(
        isolated_db_url,
        _people(owner) + _agent_rows(agent, owner),
        (
            "INSERT INTO chats (owner_id, agent_id, agent_version) VALUES (:o, :a, 1)",
            {"o": owner, "a": agent},
        ),
        (
            "UPDATE agent_versions SET state = 'withdrawn' WHERE agent_id = :a",
            {"a": agent},
        ),
        ACTIVE_RULE,
    )


async def test_race_a_reply_is_saved_while_its_chat_changes_owner(isolated_db_url: str) -> None:
    owner, other, agent, chat = uuid.uuid4(), uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    await _race(
        isolated_db_url,
        _people(owner, other)
        + _agent_rows(agent, owner)
        + [("INSERT INTO chats (id, owner_id) VALUES (:c, :o)", {"c": chat, "o": owner})],
        (
            "INSERT INTO messages (chat_id, role, kind, content, agent_id, agent_version) "
            "VALUES (:c, 'assistant', 'ai', 'x', :a, 1)",
            {"c": chat, "a": agent},
        ),
        ("UPDATE chats SET owner_id = :o WHERE id = :c", {"o": other, "c": chat}),
        REPLY_RULE,
    )


async def test_race_a_version_is_saved_while_its_agent_is_deleted(isolated_db_url: str) -> None:
    owner, agent = uuid.uuid4(), uuid.uuid4()
    await _race(
        isolated_db_url,
        _people(owner)
        + _agent_rows(agent, owner)
        + [
            (
                "UPDATE agent_versions SET state = 'deleted', text = NULL WHERE agent_id = :a",
                {"a": agent},
            )
        ],
        (
            "INSERT INTO agent_versions (agent_id, version, text, fingerprint) "
            "VALUES (:a, 2, 'new', :f)",
            {"a": agent, "f": FP},
        ),
        ("UPDATE agents SET state = 'deleted' WHERE id = :a", {"a": agent}),
        DELETE_RULE,
    )


# --- rule 5: what never moves ------------------------------------------------


@pytest.mark.parametrize("change", ["owner", "built_in", "both"])
async def test_an_agent_never_changes_owner_or_built_in_flag(
    db_session: AsyncSession, change: str
) -> None:
    owner, other = await _user(db_session), await _user(db_session)
    agent = await _agent(db_session, owner)
    builtin = await _agent(db_session, None)
    sql, params = {
        "owner": (
            "UPDATE agents SET owner_id = :o WHERE id = :a",
            {"o": other.id, "a": agent.id},
        ),
        "built_in": (
            "UPDATE agents SET owner_id = NULL, is_builtin = true WHERE id = :a",
            {"a": agent.id},
        ),
        "both": (
            "UPDATE agents SET owner_id = :o, is_builtin = false WHERE id = :a",
            {"o": owner.id, "a": builtin.id},
        ),
    }[change]
    await _refused(db_session, sql, params, AGENT_FIXED)


async def test_a_version_never_moves_to_another_agent(db_session: AsyncSession) -> None:
    owner = await _user(db_session)
    agent = await _agent(db_session, owner)
    other = Agent(owner_id=owner.id, name="reviewer")
    db_session.add(other)
    await db_session.flush()
    await _refused(
        db_session,
        "UPDATE agent_versions SET agent_id = :b WHERE agent_id = :a",
        {"b": other.id, "a": agent.id},
        VERSION_FIXED,
    )


async def test_restoring_a_deleted_agent_or_version_stays_possible(
    db_session: AsyncSession,
) -> None:
    """Restoring is the API's to allow or refuse; the database permits it."""
    agent = await _agent(db_session, await _user(db_session), versions=2)
    await _run(
        db_session,
        "UPDATE agent_versions SET state = 'withdrawn' WHERE agent_id = :a AND version = 2",
        {"a": agent.id},
    )
    await _run(
        db_session,
        "UPDATE agent_versions SET state = 'active' WHERE agent_id = :a AND version = 2",
        {"a": agent.id},
    )
    await _run(
        db_session,
        "UPDATE agent_versions SET state = 'deleted', text = NULL WHERE agent_id = :a",
        {"a": agent.id},
    )
    await _run(db_session, "UPDATE agents SET state = 'deleted' WHERE id = :a", {"a": agent.id})
    await _run(db_session, "UPDATE agents SET state = 'active' WHERE id = :a", {"a": agent.id})
    await _run(
        db_session,
        "UPDATE agent_versions SET state = 'active', text = 'back' WHERE agent_id = :a",
        {"a": agent.id},
    )


# --- rule 6: never set a chat to a retired agent ----------------------------


async def _retire(db: AsyncSession, agent: Agent) -> None:
    await _run(db, "UPDATE agents SET state = 'retired' WHERE id = :a", {"a": agent.id})


async def test_a_new_chat_on_a_retired_agent_is_refused(db_session: AsyncSession) -> None:
    owner = await _user(db_session)
    agent = await _agent(db_session, owner)
    await _retire(db_session, agent)
    await _refused(
        db_session,
        "INSERT INTO chats (owner_id, agent_id, agent_version) VALUES (:o, :a, 1)",
        {"o": owner.id, "a": agent.id},
        RETIRED_RULE,
    )


async def test_a_chat_cannot_be_moved_onto_a_retired_agent(db_session: AsyncSession) -> None:
    owner = await _user(db_session)
    agent = await _agent(db_session, owner)
    chat = await _chat(db_session, owner)
    await _retire(db_session, agent)
    await _refused(
        db_session,
        "UPDATE chats SET agent_id = :a, agent_version = 1 WHERE id = :c",
        {"a": agent.id, "c": chat.id},
        RETIRED_RULE,
    )


async def test_another_version_of_a_retired_agent_counts_as_a_move(
    db_session: AsyncSession,
) -> None:
    owner = await _user(db_session)
    agent = await _agent(db_session, owner, versions=2)
    chat = await _chat(db_session, owner, agent)
    await _retire(db_session, agent)
    await _refused(
        db_session,
        "UPDATE chats SET agent_version = 2 WHERE id = :c",
        {"c": chat.id},
        RETIRED_RULE,
    )


async def test_chats_on_an_agent_being_retired_are_untouched(db_session: AsyncSession) -> None:
    """Retiring is not refused because chats point at the agent, and those
    chats stay writable until the server moves them off it."""
    owner = await _user(db_session)
    agent = await _agent(db_session, owner)
    builtin = await _agent(db_session, None)
    chat = await _chat(db_session, owner, agent)
    await _retire(db_session, agent)
    await _run(db_session, "UPDATE chats SET title = 'Renamed' WHERE id = :c", {"c": chat.id})
    await _run(db_session, "UPDATE chats SET updated_at = now() WHERE id = :c", {"c": chat.id})
    # The pointer named in an update but left as it is: not a move.
    await _run(
        db_session,
        "UPDATE chats SET agent_id = agent_id, agent_version = agent_version WHERE id = :c",
        {"c": chat.id},
    )
    await _reply(db_session, chat, agent)
    # Moving it off the retired agent is allowed.
    await _run(
        db_session,
        "UPDATE chats SET agent_id = :b, agent_version = 1 WHERE id = :c",
        {"b": builtin.id, "c": chat.id},
    )


async def test_race_a_chat_set_while_its_agent_is_retired(isolated_db_url: str) -> None:
    """Retiring never reads chats, so a chat set while a retirement is open
    goes through, as if it had been set just before; neither side waits."""
    await _concurrent_both_commit(
        isolated_db_url,
        first="retire",
    )


async def test_race_an_agent_retired_while_a_chat_is_set_to_it(isolated_db_url: str) -> None:
    await _concurrent_both_commit(
        isolated_db_url,
        first="chat",
    )


async def _concurrent_both_commit(url: str, *, first: str) -> None:
    owner, agent = uuid.uuid4(), uuid.uuid4()
    engine = create_async_engine(url)
    retire = ("UPDATE agents SET state = 'retired' WHERE id = :a", {"a": agent})
    chat = (
        "INSERT INTO chats (owner_id, agent_id, agent_version) VALUES (:o, :a, 1)",
        {"o": owner, "a": agent},
    )
    order = [retire, chat] if first == "retire" else [chat, retire]
    try:
        async with engine.begin() as conn:
            for sql, params in _people(owner) + _agent_rows(agent, owner):
                await conn.execute(text(sql), params)
        async with engine.connect() as one, engine.connect() as two:
            await one.begin()
            await one.execute(text(order[0][0]), order[0][1])
            await two.begin()
            await asyncio.wait_for(two.execute(text(order[1][0]), order[1][1]), timeout=2)
            await one.commit()
            await two.commit()
        async with engine.connect() as conn:
            state, chats = (
                await conn.execute(
                    text(
                        "SELECT a.state, (SELECT count(*) FROM chats WHERE agent_id = a.id) "
                        "FROM agents a WHERE a.id = :a"
                    ),
                    {"a": agent},
                )
            ).one()
        assert (state, chats) == ("retired", 1)
        # Once the retirement has committed, a new chat is refused.
        with pytest.raises(DBAPIError) as refusal:
            async with engine.begin() as conn:
                await conn.execute(text(chat[0]), chat[1])
        assert RETIRED_RULE in str(refusal.value.orig)
    finally:
        await engine.dispose()


# --- rule 7: the built-in agent keeps an active version ---------------------


async def test_the_built_in_agent_s_only_active_version_cannot_be_withdrawn(
    db_session: AsyncSession,
) -> None:
    builtin = await _agent(db_session, None, versions=2)
    await _run(
        db_session,
        "UPDATE agent_versions SET state = 'withdrawn' WHERE agent_id = :a AND version = 1",
        {"a": builtin.id},
    )
    await _refused(
        db_session,
        "UPDATE agent_versions SET state = 'withdrawn' WHERE agent_id = :a AND version = 2",
        {"a": builtin.id},
        LAST_DEFAULT_RULE,
    )


async def test_a_release_adds_the_new_default_then_withdraws_the_old(
    db_session: AsyncSession,
) -> None:
    owner = await _user(db_session)
    builtin = await _agent(db_session, None)
    chat = await _chat(db_session, owner, builtin)
    db_session.add(AgentVersion(agent_id=builtin.id, version=2, text="t2", fingerprint=FP))
    await db_session.flush()
    await _run(
        db_session,
        "UPDATE chats SET agent_version = 2 WHERE id = :c",
        {"c": chat.id},
    )
    await _run(
        db_session,
        "UPDATE agent_versions SET state = 'withdrawn' WHERE agent_id = :a AND version = 1",
        {"a": builtin.id},
    )


async def test_the_built_in_agent_may_exist_before_its_first_version(
    db_session: AsyncSession,
) -> None:
    """The start-up write inserts the agent row, then its first version."""
    builtin = Agent(owner_id=None, name="lq-ai", is_builtin=True)
    db_session.add(builtin)
    await db_session.flush()
    db_session.add(AgentVersion(agent_id=builtin.id, version=1, text="t", fingerprint=FP))
    await db_session.flush()


async def test_a_user_s_only_active_version_may_be_withdrawn(db_session: AsyncSession) -> None:
    agent = await _agent(db_session, await _user(db_session))
    await _run(
        db_session,
        "UPDATE agent_versions SET state = 'withdrawn' WHERE agent_id = :a",
        {"a": agent.id},
    )


async def test_race_two_default_versions_withdrawn_at_once(isolated_db_url: str) -> None:
    builtin = uuid.uuid4()
    await _race(
        isolated_db_url,
        [
            *_agent_rows(builtin, None),
            (
                "INSERT INTO agent_versions (agent_id, version, text, fingerprint) "
                "VALUES (:a, 2, 't2', :f)",
                {"a": builtin, "f": FP},
            ),
        ],
        (
            "UPDATE agent_versions SET state = 'withdrawn' WHERE agent_id = :a AND version = 1",
            {"a": builtin},
        ),
        (
            "UPDATE agent_versions SET state = 'withdrawn' WHERE agent_id = :a AND version = 2",
            {"a": builtin},
        ),
        LAST_DEFAULT_RULE,
    )


# The bodies of the rule functions, as SHA-256 of pg_proc.prosrc. A change to
# any function's body changes its hash: update the hash with the migration,
# after the behaviour tests above pass.
FUNCTION_BODIES = {
    "enforce_agent_rules": "54b85764566462f96224477e8c1d9fb1173789b1c65d2de3d9e8dff9a4dff00e",
    "enforce_agent_version_rules": (
        "1dc6dcd1f69c88530e257e0fa8105cb33f96ee19102602ad6d67b4ccc4872a22"
    ),
    "enforce_chat_agent": "3f7be89fa4fb1c9070d547307667f275843b18f3a01df89eef168649a32c979c",
    "enforce_chat_owner_replies": (
        "731e0289c0ff7cab8c0cdf429002053dd798d3b8fb92f380859db5ee18001fdc"
    ),
    "enforce_reply_agent": "60c39964ae5a5e29b369acec73b49844dbdc47fd7ccc3d11b5bef112264081b5",
    # Migration 0082.
    "enforce_reply_version": ("b05d27f6805a721691e49bc2c2a3451e3097f223659d1ff6de9c2d73c6357be5"),
}


async def test_the_rule_function_bodies_are_pinned(db_session: AsyncSession) -> None:
    rows = (
        await db_session.execute(
            text("SELECT proname, prosrc FROM pg_proc WHERE proname = ANY(:n)"),
            {"n": list(FUNCTION_BODIES)},
        )
    ).all()
    found = {name: hashlib.sha256(body.encode()).hexdigest() for name, body in rows}
    assert found == FUNCTION_BODIES
