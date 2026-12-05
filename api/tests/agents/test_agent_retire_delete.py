"""Retiring an agent, deleting an agent, deleting one version.

Each test runs against the real database in a rolled-back transaction.
Nothing in the API sets a chat's agent or writes a reply's agent yet, so
the chats, replies and matters these tests need are written directly.
"""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator
from datetime import UTC, datetime
from typing import Any

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.agents.lifecycle import open_matter_uses
from app.db.session import get_db
from app.main import app
from app.models import AuditLog, Chat, Message, Project, User
from app.models.agent import Agent, AgentVersion
from tests.agents.test_agent_endpoints import (
    _bearer,
    _builtin,
    _make_user,
    _override_get_db,
    _save,
    agent_file,
)

pytestmark = pytest.mark.integration


@pytest_asyncio.fixture
async def owner(db_session: AsyncSession) -> User:
    return await _make_user(db_session, "owner")


@pytest_asyncio.fixture
async def stranger(db_session: AsyncSession) -> User:
    return await _make_user(db_session, "stranger")


@pytest_asyncio.fixture
async def client(db_session: AsyncSession) -> AsyncIterator[AsyncClient]:
    app.dependency_overrides[get_db] = _override_get_db(db_session)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        yield ac
    app.dependency_overrides.pop(get_db, None)


async def _agent_with_versions(client: AsyncClient, user: User, count: int = 2) -> uuid.UUID:
    saved: dict[str, Any] = {}
    for n in range(1, count + 1):
        saved = await _save(client, user, agent_file(body=f"Version {n}."))
    return uuid.UUID(saved["agent"]["id"])


async def _matter(db: AsyncSession, user: User, *, archived: bool = False) -> Project:
    project = Project(
        owner_id=user.id,
        name="Matter",
        slug=f"matter-{uuid.uuid4().hex[:8]}",
        archived_at=datetime.now(tz=UTC) if archived else None,
    )
    db.add(project)
    await db.flush()
    return project


async def _chat(
    db: AsyncSession,
    user: User,
    agent_id: uuid.UUID | None,
    version: int | None,
    *,
    matter: Project | None = None,
    hidden: bool = False,
    archived: bool = False,
) -> Chat:
    chat = Chat(
        owner_id=user.id,
        project_id=matter.id if matter else None,
        agent_id=agent_id,
        agent_version=version,
        hidden=hidden,
        archived_at=datetime.now(tz=UTC) if archived else None,
    )
    db.add(chat)
    await db.flush()
    return chat


async def _reply(db: AsyncSession, chat: Chat, agent_id: uuid.UUID, version: int) -> Message:
    reply = Message(
        chat_id=chat.id,
        role="assistant",
        kind="ai",
        content="An answer.",
        agent_id=agent_id,
        agent_version=version,
    )
    db.add(reply)
    await db.flush()
    return reply


async def _audits(db: AsyncSession, action: str) -> list[AuditLog]:
    rows = await db.execute(
        select(AuditLog).where(AuditLog.action == action).order_by(AuditLog.timestamp)
    )
    return list(rows.scalars().all())


async def _version(db: AsyncSession, agent_id: uuid.UUID, version: int) -> AgentVersion:
    row = (
        await db.execute(
            select(AgentVersion)
            .where(AgentVersion.agent_id == agent_id, AgentVersion.version == version)
            .execution_options(populate_existing=True)
        )
    ).scalar_one()
    return row


async def _reload(db: AsyncSession, chat: Chat) -> Chat | None:
    return (
        await db.execute(
            select(Chat).where(Chat.id == chat.id).execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()


# --- Retire ---------------------------------------------------------------------


async def test_retiring_takes_the_agent_out_of_the_list_and_writes_one_audit_row(
    client: AsyncClient, db_session: AsyncSession, owner: User
) -> None:
    agent_id = await _agent_with_versions(client, owner, 1)
    response = await client.post(f"/api/v1/agents/{agent_id}/retire", headers=_bearer(owner))
    assert response.status_code == 200, response.text
    assert response.json()["state"] == "retired"
    again = await client.post(f"/api/v1/agents/{agent_id}/retire", headers=_bearer(owner))
    assert again.status_code == 200
    assert again.json()["state"] == "retired"

    audits = await _audits(db_session, "agent.retired")
    assert len(audits) == 1
    assert audits[0].user_id == owner.id
    assert audits[0].resource_id == str(agent_id)
    assert audits[0].details == {"name": "drafter"}

    listed = await client.get("/api/v1/agents", headers=_bearer(owner))
    assert [a["id"] for a in listed.json()] == []
    read = await client.get(f"/api/v1/agents/{agent_id}", headers=_bearer(owner))
    assert read.json()["state"] == "retired"


async def test_retiring_leaves_the_chats_already_on_the_agent_where_they_are(
    client: AsyncClient, db_session: AsyncSession, owner: User
) -> None:
    agent_id = await _agent_with_versions(client, owner, 1)
    chat = await _chat(db_session, owner, agent_id, 1)
    response = await client.post(f"/api/v1/agents/{agent_id}/retire", headers=_bearer(owner))
    assert response.status_code == 200
    moved = await _reload(db_session, chat)
    assert moved is not None and (moved.agent_id, moved.agent_version) == (agent_id, 1)
    assert await _audits(db_session, "chat.agent_reassigned") == []


async def test_a_retired_agent_can_be_deleted(
    client: AsyncClient, db_session: AsyncSession, owner: User
) -> None:
    agent_id = await _agent_with_versions(client, owner, 1)
    await client.post(f"/api/v1/agents/{agent_id}/retire", headers=_bearer(owner))
    response = await client.delete(f"/api/v1/agents/{agent_id}", headers=_bearer(owner))
    assert response.status_code == 204
    agent = await db_session.get(Agent, agent_id, populate_existing=True)
    assert agent is not None and agent.state == "deleted"
    retire = await client.post(f"/api/v1/agents/{agent_id}/retire", headers=_bearer(owner))
    assert retire.status_code == 404


# --- The default agent and other users' agents --------------------------------


async def test_no_user_retires_or_deletes_the_default_agent_or_its_versions(
    client: AsyncClient, db_session: AsyncSession, owner: User
) -> None:
    builtin = await _builtin(db_session, versions=2)
    for method, url in (
        ("POST", f"/api/v1/agents/{builtin.id}/retire"),
        ("DELETE", f"/api/v1/agents/{builtin.id}"),
        ("DELETE", f"/api/v1/agents/{builtin.id}/versions/1"),
    ):
        response = await client.request(method, url, headers=_bearer(owner))
        assert response.status_code == 403, (method, url, response.text)
        assert response.json()["detail"]["code"] == "agent_builtin"
    await db_session.refresh(builtin)
    assert builtin.state == "active"
    states = (
        await db_session.execute(
            select(AgentVersion.state)
            .where(AgentVersion.agent_id == builtin.id)
            .execution_options(populate_existing=True)
        )
    ).scalars()
    assert set(states) == {"active"}


async def test_another_users_agent_is_not_found_for_every_change(
    client: AsyncClient, db_session: AsyncSession, owner: User, stranger: User
) -> None:
    agent_id = await _agent_with_versions(client, owner, 1)
    missing = uuid.uuid4()
    for method, url in (
        ("POST", f"/api/v1/agents/{agent_id}/retire"),
        ("DELETE", f"/api/v1/agents/{agent_id}"),
        ("DELETE", f"/api/v1/agents/{agent_id}/versions/1"),
        ("POST", f"/api/v1/agents/{missing}/retire"),
        ("DELETE", f"/api/v1/agents/{missing}"),
        ("DELETE", f"/api/v1/agents/{missing}/versions/1"),
    ):
        response = await client.request(method, url, headers=_bearer(stranger))
        assert response.status_code == 404, (method, url, response.text)
    agent = await db_session.get(Agent, agent_id, populate_existing=True)
    assert agent is not None and agent.state == "active"


# --- Delete a version ---------------------------------------------------------


async def test_deleting_a_version_keeps_its_row_and_number_and_drops_its_text(
    client: AsyncClient, db_session: AsyncSession, owner: User
) -> None:
    agent_id = await _agent_with_versions(client, owner, 2)
    before = await _version(db_session, agent_id, 1)
    fingerprint = before.fingerprint

    response = await client.delete(f"/api/v1/agents/{agent_id}/versions/1", headers=_bearer(owner))
    assert response.status_code == 204
    assert response.content == b""

    row = await _version(db_session, agent_id, 1)
    assert (row.state, row.text, row.fingerprint) == ("deleted", None, fingerprint)
    other = await _version(db_session, agent_id, 2)
    assert other.state == "active" and other.text is not None
    agent = await db_session.get(Agent, agent_id, populate_existing=True)
    assert agent is not None and agent.state == "active"

    read = await client.get(f"/api/v1/agents/{agent_id}/versions/1", headers=_bearer(owner))
    assert read.status_code == 200 and read.json()["text"] is None
    download = await client.get(
        f"/api/v1/agents/{agent_id}/versions/1/content", headers=_bearer(owner)
    )
    assert download.status_code == 404

    audits = await _audits(db_session, "agent.version_deleted")
    assert len(audits) == 1
    assert audits[0].user_id == owner.id
    assert audits[0].resource_id == str(agent_id)
    assert audits[0].details == {
        "name": "drafter",
        "version": 1,
        "try_chats_deleted": 0,
        "chats_moved": 0,
    }

    again = await client.delete(f"/api/v1/agents/{agent_id}/versions/1", headers=_bearer(owner))
    assert again.status_code == 404
    absent = await client.delete(f"/api/v1/agents/{agent_id}/versions/9", headers=_bearer(owner))
    assert absent.status_code == 404


async def test_a_version_that_answered_in_an_open_matter_is_kept(
    client: AsyncClient, db_session: AsyncSession, owner: User
) -> None:
    agent_id = await _agent_with_versions(client, owner, 2)
    matter = await _matter(db_session, owner)
    chat = await _chat(db_session, owner, agent_id, 2, matter=matter)
    await _reply(db_session, chat, agent_id, 1)

    response = await client.delete(f"/api/v1/agents/{agent_id}/versions/1", headers=_bearer(owner))
    assert response.status_code == 409, response.text
    detail = response.json()["detail"]
    assert detail["code"] == "agent_in_open_matter"
    assert detail["details"] == {
        "agent_id": str(agent_id),
        "versions": [1],
        "project_ids": [str(matter.id)],
    }
    assert (await _version(db_session, agent_id, 1)).state == "active"
    assert await _audits(db_session, "agent.version_deleted") == []

    whole = await client.delete(f"/api/v1/agents/{agent_id}", headers=_bearer(owner))
    assert whole.status_code == 409
    assert whole.json()["detail"]["details"]["versions"] == [1]

    # The other version never answered there, so it may go.
    other = await client.delete(f"/api/v1/agents/{agent_id}/versions/2", headers=_bearer(owner))
    assert other.status_code == 204


async def test_closing_the_matter_lets_the_version_be_deleted(
    client: AsyncClient, db_session: AsyncSession, owner: User
) -> None:
    agent_id = await _agent_with_versions(client, owner, 1)
    matter = await _matter(db_session, owner)
    chat = await _chat(db_session, owner, None, None, matter=matter)
    await _reply(db_session, chat, agent_id, 1)
    assert await open_matter_uses(db_session, agent_id=agent_id) == {1: [matter.id]}

    matter.archived_at = datetime.now(tz=UTC)
    await db_session.flush()
    assert await open_matter_uses(db_session, agent_id=agent_id) == {}
    response = await client.delete(f"/api/v1/agents/{agent_id}/versions/1", headers=_bearer(owner))
    assert response.status_code == 204


async def test_what_counts_as_running_in_an_open_matter(
    client: AsyncClient, db_session: AsyncSession, owner: User
) -> None:
    agent_id = await _agent_with_versions(client, owner, 4)
    open_matter = await _matter(db_session, owner)
    closed = await _matter(db_session, owner, archived=True)
    # A try (hidden chat) in an open matter does not count.
    trial = await _chat(db_session, owner, agent_id, 1, matter=open_matter, hidden=True)
    await _reply(db_session, trial, agent_id, 1)
    # A chat in no matter does not count.
    loose = await _chat(db_session, owner, None, None)
    await _reply(db_session, loose, agent_id, 2)
    # A closed matter does not count.
    old = await _chat(db_session, owner, None, None, matter=closed)
    await _reply(db_session, old, agent_id, 3)
    # An archived chat in an open matter does.
    archived = await _chat(db_session, owner, None, None, matter=open_matter, archived=True)
    await _reply(db_session, archived, agent_id, 4)

    assert await open_matter_uses(db_session, agent_id=agent_id) == {4: [open_matter.id]}
    assert await open_matter_uses(db_session, agent_id=agent_id, versions=[1, 2, 3]) == {}
    for number in (1, 2, 3):
        response = await client.delete(
            f"/api/v1/agents/{agent_id}/versions/{number}", headers=_bearer(owner)
        )
        assert response.status_code == 204, (number, response.text)
    refused = await client.delete(f"/api/v1/agents/{agent_id}/versions/4", headers=_bearer(owner))
    assert refused.status_code == 409


async def test_deleting_a_version_removes_the_try_chats_that_ran_it(
    client: AsyncClient, db_session: AsyncSession, owner: User
) -> None:
    agent_id = await _agent_with_versions(client, owner, 2)
    matter = await _matter(db_session, owner)
    tried = await _chat(db_session, owner, agent_id, 1, matter=matter, hidden=True)
    tried_reply = await _reply(db_session, tried, agent_id, 1)
    kept = await _chat(db_session, owner, agent_id, 2, hidden=True)

    response = await client.delete(f"/api/v1/agents/{agent_id}/versions/1", headers=_bearer(owner))
    assert response.status_code == 204, response.text

    assert await _reload(db_session, tried) is None
    gone = await db_session.scalar(
        select(func.count()).select_from(Message).where(Message.id == tried_reply.id)
    )
    assert gone == 0
    still = await _reload(db_session, kept)
    assert still is not None and still.agent_version == 2
    audit = (await _audits(db_session, "agent.version_deleted"))[0]
    assert audit.details is not None and audit.details["try_chats_deleted"] == 1


async def test_an_admin_cannot_retire_or_delete_another_users_agent(
    client: AsyncClient, db_session: AsyncSession, owner: User
) -> None:
    agent_id = await _agent_with_versions(client, owner, 1)
    admin = await _make_user(db_session, "admin")
    admin.is_admin = True
    await db_session.flush()
    for method, path in (
        ("POST", f"/api/v1/agents/{agent_id}/retire"),
        ("DELETE", f"/api/v1/agents/{agent_id}/versions/1"),
        ("DELETE", f"/api/v1/agents/{agent_id}"),
    ):
        response = await client.request(method, path, headers=_bearer(admin))
        assert response.status_code == 404, (method, path, response.text)
    stored = await db_session.get(Agent, agent_id, populate_existing=True)
    assert stored is not None and stored.state == "active"
    assert (await _version(db_session, agent_id, 1)).state == "active"


async def test_a_try_chat_that_ran_the_version_and_moved_on_is_removed_too(
    client: AsyncClient, db_session: AsyncSession, owner: User
) -> None:
    """A try chat that answered on version 1 and now points at version 2
    still ran version 1, so deleting version 1 removes it."""
    agent_id = await _agent_with_versions(client, owner, 2)
    moved_on = await _chat(db_session, owner, agent_id, 1, hidden=True)
    await _reply(db_session, moved_on, agent_id, 1)
    moved_on.agent_version = 2
    await db_session.flush()
    never_ran = await _chat(db_session, owner, agent_id, 2, hidden=True)

    response = await client.delete(f"/api/v1/agents/{agent_id}/versions/1", headers=_bearer(owner))
    assert response.status_code == 204, response.text

    assert await _reload(db_session, moved_on) is None
    assert await _reload(db_session, never_ran) is not None
    audit = (await _audits(db_session, "agent.version_deleted"))[0]
    assert audit.details is not None and audit.details["try_chats_deleted"] == 1


async def test_deleting_a_version_moves_its_chats_to_the_newest_default_version(
    client: AsyncClient, db_session: AsyncSession, owner: User
) -> None:
    builtin = await _builtin(db_session, versions=2)
    agent_id = await _agent_with_versions(client, owner, 2)
    matter = await _matter(db_session, owner)
    on_one = await _chat(db_session, owner, agent_id, 1, matter=matter)
    archived_on_one = await _chat(db_session, owner, agent_id, 1, archived=True)
    on_two = await _chat(db_session, owner, agent_id, 2)

    response = await client.delete(f"/api/v1/agents/{agent_id}/versions/1", headers=_bearer(owner))
    assert response.status_code == 204, response.text

    for chat in (on_one, archived_on_one):
        moved = await _reload(db_session, chat)
        assert moved is not None and (moved.agent_id, moved.agent_version) == (builtin.id, 2)
    untouched = await _reload(db_session, on_two)
    assert untouched is not None and (untouched.agent_id, untouched.agent_version) == (agent_id, 2)

    rows = await _audits(db_session, "chat.agent_reassigned")
    assert sorted(r.resource_id or "" for r in rows) == sorted(
        str(c.id) for c in (on_one, archived_on_one)
    )
    for row in rows:
        assert row.user_id is None
        assert row.resource_type == "chat"
        assert row.details == {
            "from": {"agent_id": str(agent_id), "version": 1, "name": "drafter"},
            "to": {"agent_id": str(builtin.id), "version": 2, "name": "lq-ai"},
            "reason": "version_deleted",
        }
    audit = (await _audits(db_session, "agent.version_deleted"))[0]
    assert audit.details is not None and audit.details["chats_moved"] == 2


async def test_with_no_default_version_stored_a_moved_chat_is_left_with_no_agent(
    client: AsyncClient, db_session: AsyncSession, owner: User
) -> None:
    agent_id = await _agent_with_versions(client, owner, 1)
    chat = await _chat(db_session, owner, agent_id, 1)
    response = await client.delete(f"/api/v1/agents/{agent_id}/versions/1", headers=_bearer(owner))
    assert response.status_code == 204
    moved = await _reload(db_session, chat)
    assert moved is not None and (moved.agent_id, moved.agent_version) == (None, None)
    (row,) = await _audits(db_session, "chat.agent_reassigned")
    assert row.details is not None and row.details["to"] is None


async def test_with_no_default_agent_stored_deleting_an_agent_leaves_its_chats_with_none(
    client: AsyncClient, db_session: AsyncSession, owner: User
) -> None:
    """Nothing stores the default agent yet: a delete still moves the chats
    off the agent, the list then holds none of the user's agents and no
    default, and the default's name stays refused."""
    builtins = select(func.count()).select_from(Agent).where(Agent.is_builtin.is_(True))
    assert await db_session.scalar(builtins) == 0
    agent_id = await _agent_with_versions(client, owner, 2)
    chats = [await _chat(db_session, owner, agent_id, n) for n in (1, 2)]
    response = await client.delete(f"/api/v1/agents/{agent_id}", headers=_bearer(owner))
    assert response.status_code == 204
    for chat in chats:
        moved = await _reload(db_session, chat)
        assert moved is not None and (moved.agent_id, moved.agent_version) == (None, None)
    rows = await _audits(db_session, "chat.agent_reassigned")
    assert [r.details["to"] for r in rows if r.details is not None] == [None, None]
    listed = await client.get("/api/v1/agents", headers=_bearer(owner))
    assert listed.status_code == 200 and listed.json() == []
    refused = await client.post(
        "/api/v1/agents", json={"text": agent_file("lq-ai")}, headers=_bearer(owner)
    )
    assert refused.status_code == 409
    assert refused.json()["detail"]["code"] == "agent_name_reserved"
    assert await db_session.scalar(builtins) == 0


# --- Delete an agent ----------------------------------------------------------


async def test_deleting_an_agent_keeps_its_name_and_drops_every_versions_text(
    client: AsyncClient, db_session: AsyncSession, owner: User
) -> None:
    builtin = await _builtin(db_session, versions=1)
    agent_id = await _agent_with_versions(client, owner, 3)
    await client.delete(f"/api/v1/agents/{agent_id}/versions/2", headers=_bearer(owner))
    tries = [await _chat(db_session, owner, agent_id, n, hidden=True) for n in (1, 3)]
    chat = await _chat(db_session, owner, agent_id, 3)

    response = await client.delete(f"/api/v1/agents/{agent_id}", headers=_bearer(owner))
    assert response.status_code == 204, response.text

    agent = await db_session.get(Agent, agent_id, populate_existing=True)
    assert agent is not None and (agent.state, agent.name) == ("deleted", "drafter")
    for n in (1, 2, 3):
        row = await _version(db_session, agent_id, n)
        assert (row.state, row.text) == ("deleted", None)
    for trial in tries:
        assert await _reload(db_session, trial) is None
    moved = await _reload(db_session, chat)
    assert moved is not None and (moved.agent_id, moved.agent_version) == (builtin.id, 1)
    (reassigned,) = await _audits(db_session, "chat.agent_reassigned")
    assert reassigned.details is not None and reassigned.details["reason"] == "agent_deleted"

    (audit,) = await _audits(db_session, "agent.deleted")
    assert audit.user_id == owner.id
    assert audit.details == {
        "name": "drafter",
        "versions": [1, 3],
        "try_chats_deleted": 2,
        "chats_moved": 1,
    }

    # The owner still reads it; a second delete finds nothing to delete.
    read = await client.get(f"/api/v1/agents/{agent_id}", headers=_bearer(owner))
    assert read.status_code == 200 and read.json()["state"] == "deleted"
    again = await client.delete(f"/api/v1/agents/{agent_id}", headers=_bearer(owner))
    assert again.status_code == 404
    version = await client.delete(f"/api/v1/agents/{agent_id}/versions/1", headers=_bearer(owner))
    assert version.status_code == 404

    # The name is free again: a save makes a new agent.
    saved = await _save(client, owner, agent_file(body="Fresh."))
    assert saved["agent"]["id"] != str(agent_id)
    assert saved["version"]["version"] == 1


async def test_a_reply_on_a_deleted_version_keeps_naming_it(
    client: AsyncClient, db_session: AsyncSession, owner: User
) -> None:
    agent_id = await _agent_with_versions(client, owner, 1)
    chat = await _chat(db_session, owner, None, None)
    reply = await _reply(db_session, chat, agent_id, 1)
    response = await client.delete(f"/api/v1/agents/{agent_id}", headers=_bearer(owner))
    assert response.status_code == 204
    await db_session.refresh(reply)
    assert (reply.agent_id, reply.agent_version) == (agent_id, 1)
