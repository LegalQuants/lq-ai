"""A chat's agent: set by creating or editing the chat, reported by reading it.

Agents are in effect in this folder (``conftest.py``) unless a test asks for
``agents_off``. Each test runs in a rolled-back transaction.
"""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator
from typing import Any

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.agents.chat_agent import set_chat_agent
from app.config import Settings
from app.db.session import get_db
from app.errors import Conflict
from app.main import app
from app.models import Chat, User
from app.models.agent import Agent, AgentVersion
from app.models.project import Project
from app.models.project_member import ProjectMember
from tests.agents.test_agent_endpoints import _bearer, _builtin, _make_user, agent_file

pytestmark = pytest.mark.integration


@pytest_asyncio.fixture
async def owner(db_session: AsyncSession) -> User:
    return await _make_user(db_session, "chat-owner")


@pytest_asyncio.fixture
async def other(db_session: AsyncSession) -> User:
    return await _make_user(db_session, "chat-other")


@pytest_asyncio.fixture
async def client(db_session: AsyncSession) -> AsyncIterator[AsyncClient]:
    async def _db() -> AsyncIterator[AsyncSession]:
        yield db_session

    app.dependency_overrides[get_db] = _db
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        yield ac
    app.dependency_overrides.pop(get_db, None)


async def _save(client: AsyncClient, user: User, name: str, body: str = "Go.") -> dict[str, Any]:
    response = await client.post(
        "/api/v1/agents", json={"text": agent_file(name, body=body)}, headers=_bearer(user)
    )
    assert response.status_code in (200, 201), response.text
    result: dict[str, Any] = response.json()
    return result


def _choice(saved: dict[str, Any], version: int | None = None) -> dict[str, Any]:
    return {
        "agent_id": saved["agent"]["id"],
        "version": saved["version"]["version"] if version is None else version,
    }


async def _create(client: AsyncClient, user: User, **body: Any) -> Any:
    return await client.post("/api/v1/chats", json=body, headers=_bearer(user))


# --- Create and read ------------------------------------------------------------


async def test_a_chat_created_without_an_agent_has_none(client: AsyncClient, owner: User) -> None:
    response = await _create(client, owner, title="Plain")
    assert response.status_code == 201, response.text
    assert response.json()["agent"] is None


async def test_a_chat_created_on_an_agent_reports_it(client: AsyncClient, owner: User) -> None:
    saved = await _save(client, owner, "drafter")
    response = await _create(client, owner, agent=_choice(saved))
    assert response.status_code == 201, response.text
    agent = response.json()["agent"]
    assert agent == {
        "agent_id": saved["agent"]["id"],
        "name": "drafter",
        "version": 1,
        "is_default": False,
        "state": "active",
        "newer_version": None,
    }
    read = await client.get(f"/api/v1/chats/{response.json()['id']}", headers=_bearer(owner))
    assert read.json()["agent"] == agent


async def test_a_newer_saved_version_is_reported_and_the_chat_stays(
    client: AsyncClient, owner: User
) -> None:
    saved = await _save(client, owner, "drafter")
    chat = (await _create(client, owner, agent=_choice(saved))).json()
    await _save(client, owner, "drafter", body="Go faster.")
    read = (await client.get(f"/api/v1/chats/{chat['id']}", headers=_bearer(owner))).json()
    assert read["agent"]["version"] == 1
    assert read["agent"]["newer_version"] == 2
    listed = (await client.get("/api/v1/chats", headers=_bearer(owner))).json()["items"]
    assert [c["agent"]["newer_version"] for c in listed if c["id"] == chat["id"]] == [2]


async def test_a_chat_on_an_older_default_version_reports_the_newer_one(
    client: AsyncClient, owner: User, db_session: AsyncSession
) -> None:
    builtin = await _builtin(db_session, versions=2)
    response = await _create(client, owner, agent={"agent_id": str(builtin.id), "version": 1})
    assert response.status_code == 201, response.text
    agent = response.json()["agent"]
    assert agent["is_default"] is True
    assert agent["name"] == "lq-ai"
    assert agent["newer_version"] == 2


# --- Edit -----------------------------------------------------------------------


async def test_editing_moves_the_chat_and_null_puts_it_on_the_newest_default(
    client: AsyncClient, owner: User, db_session: AsyncSession
) -> None:
    builtin = await _builtin(db_session, versions=2)
    first = await _save(client, owner, "drafter")
    second = await _save(client, owner, "checker")
    chat = (await _create(client, owner, agent=_choice(first))).json()
    url = f"/api/v1/chats/{chat['id']}"

    moved = await client.patch(url, json={"agent": _choice(second)}, headers=_bearer(owner))
    assert moved.status_code == 200, moved.text
    assert moved.json()["agent"]["name"] == "checker"

    cleared = await client.patch(url, json={"agent": None}, headers=_bearer(owner))
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["agent"]["agent_id"] == str(builtin.id)
    assert cleared.json()["agent"]["version"] == 2

    untouched = await client.patch(url, json={"title": "Renamed"}, headers=_bearer(owner))
    assert untouched.json()["agent"]["version"] == 2


async def test_null_with_no_default_agent_stored_leaves_the_chat_with_none(
    client: AsyncClient, owner: User
) -> None:
    saved = await _save(client, owner, "drafter")
    chat = (await _create(client, owner, agent=_choice(saved))).json()
    cleared = await client.patch(
        f"/api/v1/chats/{chat['id']}", json={"agent": None}, headers=_bearer(owner)
    )
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["agent"] is None


async def test_another_users_agent_is_not_found(
    client: AsyncClient, owner: User, other: User, db_session: AsyncSession
) -> None:
    theirs = await _save(client, other, "private")
    response = await _create(client, owner, agent=_choice(theirs))
    assert response.status_code == 404
    count = select(func.count()).select_from(Chat).where(Chat.owner_id == owner.id)
    assert (await db_session.execute(count)).scalar_one() == 0


async def test_an_unknown_or_deleted_version_is_not_found(client: AsyncClient, owner: User) -> None:
    saved = await _save(client, owner, "drafter")
    await _save(client, owner, "drafter", body="Second.")
    assert (await _create(client, owner, agent=_choice(saved, 9))).status_code == 404
    deleted = await client.delete(
        f"/api/v1/agents/{saved['agent']['id']}/versions/1", headers=_bearer(owner)
    )
    assert deleted.status_code == 204, deleted.text
    assert (await _create(client, owner, agent=_choice(saved, 1))).status_code == 404
    unknown = {"agent_id": str(uuid.uuid4()), "version": 1}
    assert (await _create(client, owner, agent=unknown)).status_code == 404


async def test_a_retired_agent_is_refused(client: AsyncClient, owner: User) -> None:
    saved = await _save(client, owner, "drafter")
    retired = await client.post(
        f"/api/v1/agents/{saved['agent']['id']}/retire", headers=_bearer(owner)
    )
    assert retired.status_code == 200, retired.text
    response = await _create(client, owner, agent=_choice(saved))
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "agent_retired"


async def test_a_withdrawn_version_is_refused(
    client: AsyncClient, owner: User, db_session: AsyncSession
) -> None:
    builtin = await _builtin(db_session, versions=2)
    await db_session.execute(
        update(AgentVersion)
        .where(AgentVersion.agent_id == builtin.id, AgentVersion.version == 1)
        .values(state="withdrawn")
    )
    response = await _create(client, owner, agent={"agent_id": str(builtin.id), "version": 1})
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "conflict"


async def test_another_users_chat_cannot_be_edited(
    client: AsyncClient, owner: User, other: User
) -> None:
    saved = await _save(client, other, "mine")
    chat = (await _create(client, owner)).json()
    response = await client.patch(
        f"/api/v1/chats/{chat['id']}", json={"agent": _choice(saved)}, headers=_bearer(other)
    )
    assert response.status_code == 404


# --- Agents off ------------------------------------------------------------------


async def test_with_agents_off_setting_an_agent_is_refused(
    agents_off: Settings, client: AsyncClient, owner: User, db_session: AsyncSession
) -> None:
    body = {"agent": {"agent_id": str(uuid.uuid4()), "version": 1}}
    created = await _create(client, owner, **body)
    assert created.status_code == 400
    assert created.json()["detail"]["code"] == "validation_error"
    count = select(func.count()).select_from(Chat).where(Chat.owner_id == owner.id)
    assert (await db_session.execute(count)).scalar_one() == 0

    chat = (await _create(client, owner, title="Plain")).json()
    patched = await client.patch(
        f"/api/v1/chats/{chat['id']}", json={"agent": None}, headers=_bearer(owner)
    )
    assert patched.status_code == 400


async def test_with_agents_off_a_chat_read_reports_no_agent(
    client: AsyncClient, owner: User, db_session: AsyncSession, agents_on: Settings
) -> None:
    saved = await _save(client, owner, "drafter")
    chat = (await _create(client, owner, agent=_choice(saved))).json()
    assert chat["agent"] is not None
    from app.config import get_settings
    from tests.agents.conftest import settings_with_agents

    off = settings_with_agents(enabled=False, preview=False)
    app.dependency_overrides[get_settings] = lambda: off
    read = (await client.get(f"/api/v1/chats/{chat['id']}", headers=_bearer(owner))).json()
    assert read["agent"] is None
    listed = (await client.get("/api/v1/chats", headers=_bearer(owner))).json()["items"]
    assert all(c["agent"] is None for c in listed)


# --- Who sees the agent, and a race with retiring --------------------------------


async def test_a_matter_colleague_reading_the_chat_sees_no_agent(
    client: AsyncClient, owner: User, other: User, db_session: AsyncSession
) -> None:
    project = Project(
        owner_id=owner.id, name="Matter", slug=f"m-{uuid.uuid4().hex[:8]}", share_scope="personal"
    )
    db_session.add(project)
    await db_session.flush()
    for user, role in ((owner, "lead"), (other, "reader")):
        db_session.add(
            ProjectMember(
                project_id=project.id, user_id=user.id, role=role, added_by_user_id=owner.id
            )
        )
    await db_session.flush()
    saved = await _save(client, owner, "drafter")
    created = await _create(client, owner, agent=_choice(saved), project_id=str(project.id))
    assert created.status_code == 201, created.text
    chat_id = created.json()["id"]

    as_owner = await client.get(f"/api/v1/chats/{chat_id}", headers=_bearer(owner))
    assert as_owner.json()["agent"]["name"] == "drafter"
    as_colleague = await client.get(f"/api/v1/chats/{chat_id}", headers=_bearer(other))
    assert as_colleague.status_code == 200, as_colleague.text
    assert as_colleague.json()["agent"] is None
    listed = await client.get(
        "/api/v1/chats", params={"project_id": str(project.id)}, headers=_bearer(other)
    )
    assert listed.status_code == 200, listed.text
    assert [c["agent"] for c in listed.json()["items"] if c["id"] == chat_id] in ([], [None])


async def test_a_pointer_the_database_refuses_is_a_conflict(
    client: AsyncClient, owner: User, db_session: AsyncSession
) -> None:
    # As if the agent were retired after the request checked it: the
    # database's rule answers, and the caller gets 409, not a server error.
    saved = await _save(client, owner, "drafter")
    chat = Chat(owner_id=owner.id, title="Race")
    db_session.add(chat)
    await db_session.flush()
    agent_id = uuid.UUID(saved["agent"]["id"])
    await db_session.execute(update(Agent).where(Agent.id == agent_id).values(state="retired"))
    with pytest.raises(Conflict):
        await set_chat_agent(db_session, chat, (agent_id, 1))
