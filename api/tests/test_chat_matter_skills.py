"""A chat inside a matter applies the matter's attached skills (issue #672)."""

from __future__ import annotations

import json
import uuid
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock, Mock

import httpx
import pytest
import pytest_asyncio
import respx
from fastapi import Request
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api import chats
from app.clients.gateway import GatewayClient, set_gateway_client
from app.db.session import get_db
from app.main import app
from app.models.audit import AuditLog
from app.models.chat import Chat, Message
from app.models.project import Project, ProjectSkill
from app.models.team import Team, TeamMember
from app.models.user import User
from app.models.user_skill import UserSkill
from app.schemas.chats import ATTACHED_SKILLS_MAX_LEN
from app.security import create_access_token, hash_password
from app.skills.loader import load_registry
from app.skills.registry import MutableSkillRegistry
from tests.test_chat_matter_files import complete, gateway_reply
from tests.test_chats_send_message import _success_payload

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


@pytest.mark.integration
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


@pytest.mark.integration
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


@pytest.mark.integration
@pytest.mark.parametrize("stream", [False, True])
@respx.mock
async def test_matter_skill_with_required_inputs_is_left_out_not_refused(
    client: AsyncClient,
    db_session: AsyncSession,
    context: tuple[User, Project, Chat],
    stream: bool,
) -> None:
    user, project, chat = context
    await attach(db_session, project, NEEDS_INPUT, NO_INPUTS)
    route = respx.post(f"{GATEWAY}/v1/chat/completions").mock(return_value=gateway_reply(stream))
    response = await send(client, user, chat, stream=stream)
    assert response.status_code == 200, response.text
    assert sent_skills(route) == [NO_INPUTS]
    assert complete(response, stream)["skipped_matter_skills"] == [NEEDS_INPUT]
    if stream:
        data = (line[5:] for line in response.text.splitlines() if line.startswith("data:"))
        start = json.loads(next(data))
        assert start["type"] == "start"
        assert start["skipped_matter_skills"] == [NEEDS_INPUT]

    message = (
        await db_session.scalars(
            select(Message).where(Message.chat_id == chat.id, Message.role == "user")
        )
    ).one()
    assert message.applied_skills == [NO_INPUTS]
    audit = (
        await db_session.scalars(
            select(AuditLog).where(
                AuditLog.action == "chat.message_sent",
                AuditLog.details["user_message_id"].astext == str(message.id),
            )
        )
    ).one()
    assert audit.details is not None
    assert audit.details["attached_skills"] == [
        {"name": NO_INPUTS, "source": "matter", "kind": "slug"}
    ]


@pytest.mark.integration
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
        skill_inputs={NEEDS_INPUT: {"input_a": "value"}},
    )
    assert response.status_code == 200, response.text
    assert sent_skills(route) == [NEEDS_INPUT]
    body = json.loads(route.calls.last.request.content)
    assert body["lq_ai_skill_inputs"] == {NEEDS_INPUT: {"input_a": "value"}}
    assert response.json()["skipped_matter_skills"] == []


@pytest.mark.integration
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


@pytest.mark.integration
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


@pytest.mark.integration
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


@pytest.mark.integration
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
    assert await chats._load_matter_skill_names(db_session, foreign.id, user) == []
    response = await send(client, user, moved)
    assert response.status_code == 404, response.text
    assert not respx.calls


@pytest.mark.integration
@pytest.mark.parametrize("overflow,set_sticky", [(False, True), (True, True), (True, False)])
@respx.mock
async def test_combined_skill_limit_before_persistence(
    client: AsyncClient,
    db_session: AsyncSession,
    context: tuple[User, Project, Chat],
    overflow: bool,
    set_sticky: bool,
) -> None:
    user, project, chat = context
    await attach(db_session, project, NO_INPUTS)
    count = ATTACHED_SKILLS_MAX_LEN if overflow else ATTACHED_SKILLS_MAX_LEN - 1
    explicit = [f"skill-{i}" for i in range(count)]
    # An overlapping saved selection must survive both a rejected update and a clear.
    chat.sticky_skills = [explicit[0]]
    await db_session.flush()
    route = respx.post(f"{GATEWAY}/v1/chat/completions").mock(return_value=reply())
    response = await send(client, user, chat, skills=explicit, set_sticky=set_sticky)
    await db_session.refresh(chat)
    if overflow:
        assert response.status_code == 400, response.text
        assert f"{ATTACHED_SKILLS_MAX_LEN}-skill limit" in response.text
        assert not respx.calls
        assert chat.sticky_skills == [explicit[0]]
        assert chat.title == "New chat"
        saved = await db_session.scalar(select(Message.id).where(Message.chat_id == chat.id))
        assert saved is None
        receipt = await db_session.scalar(
            select(AuditLog.id).where(
                AuditLog.action == "chat.message_sent",
                AuditLog.details["chat_id"].astext == str(chat.id),
            )
        )
        assert receipt is None
    else:
        assert response.status_code == 200, response.text
        assert sent_skills(route) == [*explicit, NO_INPUTS]
        assert chat.sticky_skills == explicit


@pytest.mark.integration
@pytest.mark.parametrize("value,skip", [(None, True), ("", True), (0, False), (False, False)])
@respx.mock
async def test_matter_skill_required_values(
    client: AsyncClient,
    db_session: AsyncSession,
    context: tuple[User, Project, Chat],
    value: Any,
    skip: bool,
) -> None:
    user, project, chat = context
    await attach(db_session, project, NEEDS_INPUT)
    route = respx.post(f"{GATEWAY}/v1/chat/completions").mock(return_value=reply())
    response = await send(client, user, chat, skill_inputs={NEEDS_INPUT: {"input_a": value}})
    assert response.status_code == 200, response.text
    assert sent_skills(route) == ([] if skip else [NEEDS_INPUT])
    assert response.json()["skipped_matter_skills"] == ([NEEDS_INPUT] if skip else [])


@pytest.mark.integration
@pytest.mark.parametrize("scope", ["user", "team"])
@respx.mock
async def test_sender_overrides_can_add_or_remove_required_inputs(
    client: AsyncClient,
    db_session: AsyncSession,
    context: tuple[User, Project, Chat],
    scope: str,
) -> None:
    user, project, chat = context
    await attach(db_session, project, NO_INPUTS, NEEDS_INPUT)
    team_id = None
    if scope == "team":
        team = Team(name="Matter team", slug=uuid.uuid4().hex, created_by_user_id=user.id)
        db_session.add(team)
        await db_session.flush()
        team_id = team.id
        db_session.add(
            TeamMember(team_id=team_id, user_id=user.id, role="member", added_by_user_id=user.id)
        )
    for slug in (NO_INPUTS, NEEDS_INPUT):
        db_session.add(
            UserSkill(
                scope=scope,
                owner_user_id=user.id if scope == "user" else None,
                owner_team_id=team_id,
                slug=slug,
                display_name=slug,
                description="Sender-specific skill",
                body="Use the sender's instructions.",
                frontmatter_extra=(
                    {"inputs": {"required": ["new_field"]}} if slug == NO_INPUTS else {}
                ),
            )
        )
    await db_session.flush()
    route = respx.post(f"{GATEWAY}/v1/chat/completions").mock(return_value=reply())
    response = await send(client, user, chat)
    assert response.status_code == 200, response.text
    assert sent_skills(route) == [NEEDS_INPUT]
    assert response.json()["skipped_matter_skills"] == [NO_INPUTS]


@pytest.mark.unit
async def test_no_registry_skips_only_unselected_matter_skills() -> None:
    request = Request({"type": "http", "app": Mock(state=object())})
    result = await chats._split_matter_skills(
        request,
        AsyncMock(spec=AsyncSession),
        [NO_INPUTS, NEEDS_INPUT, NEEDS_INPUT],
        already_applied=[NO_INPUTS],
        supplied_inputs={},
        user_id=uuid.uuid4(),
    )
    assert result == ([], [NEEDS_INPUT])


@pytest.mark.unit
async def test_stale_attachment_does_not_block_known_matter_skill() -> None:
    holder = MutableSkillRegistry(load_registry(FIXTURES_DIR))
    request = Request({"type": "http", "app": Mock(state=Mock(skill_registry=holder))})
    db = AsyncMock(spec=AsyncSession)
    db.execute.return_value = Mock()
    db.execute.return_value.scalar_one_or_none.return_value = None
    result = await chats._split_matter_skills(
        request,
        db,
        ["retired-skill", NO_INPUTS],
        already_applied=[],
        supplied_inputs={},
        user_id=uuid.uuid4(),
    )
    assert result == ([NO_INPUTS], ["retired-skill"])
