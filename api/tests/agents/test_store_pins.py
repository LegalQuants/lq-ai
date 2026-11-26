"""Pins on migration 0080 that the constraint tests alone would not catch.

- The seven ways a reply's turn can end, written out here rather than read
  from the code, so renaming one in both the migration and the model fails.
- A version row without a fingerprint is refused by NOT NULL alone.
- The two pointer indexes exist.
- The models declare the same check constraints and foreign keys as the
  migrated database, for the agent tables and the new chat and message
  columns only.
"""

from __future__ import annotations

import uuid
from typing import Any

import pytest
from sqlalchemy import CheckConstraint, ForeignKeyConstraint, Table, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Agent, AgentVersion, Chat, Message, User
from app.models.chat import MESSAGE_ENDED_VALUES

pytestmark = pytest.mark.integration

# As listed in the ruling on how a turn ends; a refused turn is not on it.
SEVEN_ENDINGS = (
    "completed",
    "rounds_limit",
    "spend_limit",
    "stopped_by_user",
    "connection_closed",
    "failed",
    "pause_expired",
)

# Constraints migration 0080 adds to the two existing tables.
NEW_ON_CHATS = {
    "chk_chats_agent_pointer_pair",
    "chk_chats_hidden_has_agent",
    "fk_chats_agent_version",
}
NEW_ON_MESSAGES = {
    "chk_messages_agent_pointer_pair",
    "chk_messages_agent_on_reply",
    "chk_messages_ended",
    "fk_messages_agent_version",
}

_DELETE_RULES = {"a": "NO ACTION", "r": "RESTRICT", "c": "CASCADE", "n": "SET NULL"}


async def test_the_seven_endings_are_the_ruled_ones(db_session: AsyncSession) -> None:
    assert MESSAGE_ENDED_VALUES == SEVEN_ENDINGS
    definition = (
        await db_session.execute(
            text(
                "SELECT pg_get_constraintdef(oid) FROM pg_constraint "
                "WHERE conname = 'chk_messages_ended'"
            )
        )
    ).scalar_one()
    listed = definition.split("ARRAY[", 1)[1].split("]", 1)[0]
    in_database = tuple(
        item.strip().removesuffix("::text").strip("'") for item in listed.split(",")
    )
    assert in_database == SEVEN_ENDINGS


async def test_a_version_without_a_fingerprint_is_refused(db_session: AsyncSession) -> None:
    user = User(email=f"pins-{uuid.uuid4().hex[:8]}@example.com", hashed_password="x")
    db_session.add(user)
    await db_session.flush()
    agent = Agent(owner_id=user.id, name="drafter")
    db_session.add(agent)
    await db_session.flush()
    with pytest.raises(DBAPIError) as refusal:
        async with db_session.begin_nested():
            await db_session.execute(
                text(
                    "INSERT INTO agent_versions (agent_id, version, text, fingerprint) "
                    "VALUES (:a, 1, 'x', NULL)"
                ),
                {"a": agent.id},
            )
    assert "fingerprint" in str(refusal.value.orig)
    assert "not-null" in str(refusal.value.orig)


@pytest.mark.parametrize("table", ["chats", "messages"])
async def test_the_pointer_index_exists(db_session: AsyncSession, table: str) -> None:
    definition = (
        await db_session.execute(
            text("SELECT indexdef FROM pg_indexes WHERE indexname = :n"),
            {"n": f"idx_{table}_agent_version"},
        )
    ).scalar_one()
    assert f"ON public.{table} USING btree (agent_id, agent_version)" in definition
    assert definition.endswith("WHERE (agent_id IS NOT NULL)")


def _declared(table: Table) -> dict[str, Any]:
    """Check-constraint names and foreign keys the model declares, by name."""
    found: dict[str, Any] = {}
    for constraint in table.constraints:
        if isinstance(constraint, CheckConstraint):
            found[str(constraint.name)] = "check"
        elif isinstance(constraint, ForeignKeyConstraint):
            found[str(constraint.name)] = (
                tuple(c.name for c in constraint.columns),
                constraint.elements[0].column.table.name,
                tuple(e.column.name for e in constraint.elements),
                (constraint.ondelete or "NO ACTION").upper(),
            )
    return found


async def _in_database(db: AsyncSession, table: str) -> dict[str, Any]:
    rows = (
        await db.execute(
            text(
                "SELECT c.conname, c.contype::text AS contype, "
                "  c.confdeltype::text AS confdeltype, "
                "  ARRAY(SELECT a.attname FROM unnest(c.conkey) WITH ORDINALITY k(n, i) "
                "        JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.n "
                "        ORDER BY k.i) AS cols, "
                "  r.relname AS ref, "
                "  ARRAY(SELECT a.attname FROM unnest(c.confkey) WITH ORDINALITY k(n, i) "
                "        JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.n "
                "        ORDER BY k.i) AS ref_cols "
                "FROM pg_constraint c "
                "JOIN pg_class t ON t.oid = c.conrelid "
                "LEFT JOIN pg_class r ON r.oid = c.confrelid "
                "WHERE t.relname = :t AND c.contype IN ('c', 'f')"
            ),
            {"t": table},
        )
    ).all()
    found: dict[str, Any] = {}
    for row in rows:
        if row.contype == "c":
            # NOT NULL may show as a check on newer servers; models express it
            # through nullable instead.
            if row.conname.endswith("_not_null"):
                continue
            found[row.conname] = "check"
        else:
            found[row.conname] = (
                tuple(row.cols),
                row.ref,
                tuple(row.ref_cols),
                _DELETE_RULES[row.confdeltype],
            )
    return found


@pytest.mark.parametrize(
    ("model", "only"),
    [
        (Agent, None),
        (AgentVersion, None),
        (Chat, NEW_ON_CHATS),
        (Message, NEW_ON_MESSAGES),
    ],
    ids=["agents", "agent_versions", "chats", "messages"],
)
async def test_the_models_match_the_migration(
    db_session: AsyncSession, model: Any, only: set[str] | None
) -> None:
    table: Table = model.__table__
    declared = _declared(table)
    actual = await _in_database(db_session, table.name)
    if only is not None:
        declared = {name: value for name, value in declared.items() if name in only}
        actual = {name: value for name, value in actual.items() if name in only}
        assert set(actual) == only
    assert declared == actual


@pytest.mark.parametrize(
    ("model", "columns"),
    [
        (Chat, ("agent_id", "agent_version", "hidden")),
        (Message, ("agent_id", "agent_version", "ended")),
    ],
    ids=["chats", "messages"],
)
async def test_the_new_columns_match_the_migration(
    db_session: AsyncSession, model: Any, columns: tuple[str, ...]
) -> None:
    table: Table = model.__table__
    rows = (
        await db_session.execute(
            text(
                "SELECT column_name, is_nullable FROM information_schema.columns "
                "WHERE table_name = :t AND column_name = ANY(:c)"
            ),
            {"t": table.name, "c": list(columns)},
        )
    ).all()
    assert {row.column_name: row.is_nullable == "YES" for row in rows} == {
        name: bool(table.c[name].nullable) for name in columns
    }
