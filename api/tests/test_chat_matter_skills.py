"""A chat inside a matter applies the matter's attached skills (issue #672)."""

from __future__ import annotations

import json
import uuid
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

import httpx
import pytest
import pytest_asyncio
import respx
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.clients.gateway import GatewayClient, set_gateway_client
from app.db.session import get_db
from app.main import app
from app.models.chat import Chat
from app.models.project import Project, ProjectSkill
from app.models.user import User
from app.security import create_access_token, hash_password
from app.skills.loader import load_registry
from app.skills.registry import MutableSkillRegistry
from tests.test_chats_send_message import _success_payload

pytestmark = pytest.mark.integration
GATEWAY = "http://matter-skills-gateway"
FIXTURES_DIR = Path(__file__).resolve().parent / "fixtures" / "skills"

# ``beta-minimal`` declares no inputs; ``alpha-test-skill`` requires ``input_a``.
NO_INPUTS = "beta-minimal"
NEEDS_INPUT = "alpha-test-skill"
OTHER_NO_INPUTS = "gamma-tagged"


async def make_user(db: AsyncSession) -> User:
    user = User(
        email=f"matter-skills-{uuid.uuid4().hex}@example.com",
        display_name="Matter Skills",
        hashed_password=hash_password("test-password"),
        must_change_password=False,
        is_admin=False,
        mfa_enabled=False,
    )
    db.add(user)
    await db.flush()
    return user


async def make_project(db: AsyncSession, owner: User) -> Project:
    project = Project(owner_id=owner.id, name="Matter", slug=uuid.uuid4().hex)
    db.add(project)
    await db.flush()
    return project


async def attach(db: AsyncSession, project: Project, *names: str) -> None:
    for name in names:
        db.add(ProjectSkill(project_id=project.id, skill_name=name))
    await db.flush()


@pytest_asyncio.fixture
async def context(db_session: AsyncSession) -> tuple[User, Project, Chat]:
    user = await make_user(db_session)
    project = await make_project(db_session, user)
    chat = Chat(owner_id=user.id, project_id=project.id, title="New chat")
    db_session.add(chat)
    await db_session.flush()
    return user, project, chat


@pytest_asyncio.fixture
async def client(db_session: AsyncSession) -> AsyncIterator[AsyncClient]:
    async def override() -> AsyncIterator[AsyncSession]:
        yield db_session

    app.dependency_overrides[get_db] = override
    prior_holder = getattr(app.state, "skill_registry", None)
    app.state.skill_registry = MutableSkillRegistry(load_registry(FIXTURES_DIR))
    gateway = GatewayClient(base_url=GATEWAY, gateway_key="test")
    set_gateway_client(gateway)
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as value:
            yield value
    finally:
        set_gateway_client(None)
        await gateway.aclose()
        if prior_holder is None:
            delattr(app.state, "skill_registry")
        else:
            app.state.skill_registry = prior_holder
        app.dependency_overrides.pop(get_db, None)


def reply() -> httpx.Response:
    return httpx.Response(200, json=_success_payload(content="answer"))


async def send(client: AsyncClient, user: User, chat: Chat, **payload: Any) -> httpx.Response:
    return await client.post(
        f"/api/v1/chats/{chat.id}/messages",
        headers={
            "Authorization": f"Bearer {create_access_token(user.id, user.email, is_admin=user.is_admin)}"
        },
        json={"content": "Please help with this.", **payload},
    )


def sent_skills(route: respx.Route) -> list[str]:
    return json.loads(route.calls.last.request.content).get("lq_ai_skills", [])


@respx.mock
async def test_skill_attached_only_to_the_matter_is_applied(
    client: AsyncClient,
    db_session: AsyncSession,
    context: tuple[User, Project, Chat],
) -> None:
    user, project, chat = context
    await attach(db_session, project, NO_INPUTS)
    route = respx.post(f"{GATEWAY}/v1/chat/completions").mock(return_value=reply())
    response = await send(client, user, chat)
    assert response.status_code == 200, response.text
    assert sent_skills(route) == [NO_INPUTS]


@respx.mock
async def test_matter_skill_the_client_also_sent_is_applied_once(
    client: AsyncClient,
    db_session: AsyncSession,
    context: tuple[User, Project, Chat],
) -> None:
    user, project, chat = context
    await attach(db_session, project, NO_INPUTS, OTHER_NO_INPUTS)
    route = respx.post(f"{GATEWAY}/v1/chat/completions").mock(return_value=reply())
    response = await send(client, user, chat, skills=[NO_INPUTS])
    assert response.status_code == 200, response.text
    assert sent_skills(route) == [NO_INPUTS, OTHER_NO_INPUTS]


@respx.mock
async def test_matter_skill_with_required_inputs_is_left_out_not_refused(
    client: AsyncClient,
    db_session: AsyncSession,
    context: tuple[User, Project, Chat],
) -> None:
    user, project, chat = context
    await attach(db_session, project, NEEDS_INPUT, NO_INPUTS)
    route = respx.post(f"{GATEWAY}/v1/chat/completions").mock(return_value=reply())
    response = await send(client, user, chat)
    assert response.status_code == 200, response.text
    assert sent_skills(route) == [NO_INPUTS]


@respx.mock
async def test_matter_skill_with_required_inputs_runs_when_the_request_supplies_them(
    client: AsyncClient,
    db_session: AsyncSession,
    context: tuple[User, Project, Chat],
) -> None:
    user, project, chat = context
    await attach(db_session, project, NEEDS_INPUT)
    route = respx.post(f"{GATEWAY}/v1/chat/completions").mock(return_value=reply())
    response = await send(
        client,
        user,
        chat,
        skills=[NEEDS_INPUT],
        skill_inputs={NEEDS_INPUT: {"input_a": "value"}},
    )
    assert response.status_code == 200, response.text
    assert sent_skills(route) == [NEEDS_INPUT]


@respx.mock
async def test_matter_skill_is_not_kept_on_for_later_turns(
    client: AsyncClient,
    db_session: AsyncSession,
    context: tuple[User, Project, Chat],
) -> None:
    user, project, chat = context
    await attach(db_session, project, NO_INPUTS)
    respx.post(f"{GATEWAY}/v1/chat/completions").mock(return_value=reply())
    response = await send(client, user, chat, set_sticky=True)
    assert response.status_code == 200, response.text
    await db_session.refresh(chat)
    assert chat.sticky_skills == []


@respx.mock
async def test_chat_outside_a_matter_applies_no_matter_skills(
    client: AsyncClient,
    db_session: AsyncSession,
    context: tuple[User, Project, Chat],
) -> None:
    user, project, _ = context
    await attach(db_session, project, NO_INPUTS)
    loose = Chat(owner_id=user.id, title="Loose chat")
    db_session.add(loose)
    await db_session.flush()
    route = respx.post(f"{GATEWAY}/v1/chat/completions").mock(return_value=reply())
    response = await send(client, user, loose)
    assert response.status_code == 200, response.text
    assert sent_skills(route) == []


@respx.mock
async def test_skills_of_another_matter_are_not_applied(
    client: AsyncClient,
    db_session: AsyncSession,
    context: tuple[User, Project, Chat],
) -> None:
    user, project, chat = context
    other = await make_project(db_session, user)
    await attach(db_session, other, NO_INPUTS)
    route = respx.post(f"{GATEWAY}/v1/chat/completions").mock(return_value=reply())
    response = await send(client, user, chat)
    assert response.status_code == 200, response.text
    assert sent_skills(route) == []
    assert project.id != other.id


@respx.mock
async def test_skills_of_a_matter_the_caller_cannot_read_are_not_applied(
    client: AsyncClient,
    db_session: AsyncSession,
    context: tuple[User, Project, Chat],
) -> None:
    user, _, _ = context
    stranger = await make_user(db_session)
    foreign = await make_project(db_session, stranger)
    await attach(db_session, foreign, NO_INPUTS)
    moved = Chat(owner_id=user.id, project_id=foreign.id, title="Moved chat")
    db_session.add(moved)
    await db_session.flush()
    route = respx.post(f"{GATEWAY}/v1/chat/completions").mock(return_value=reply())
    response = await send(client, user, moved)
    if response.status_code == 200:
        assert sent_skills(route) == []
    else:
        assert not respx.calls
