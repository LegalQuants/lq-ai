"""The agents setting: the two variables, the start-up refusal, the route gate.

With agents not in effect every agent route answers exactly as a path that
does not exist, signed in or not. The routes are read from the app, not
listed here, so a route added later without the gate fails this test.
"""

from __future__ import annotations

import re
import uuid
from collections.abc import AsyncIterator

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient, Response
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.agents.setting import store_default_agent_at_start
from app.config import Settings, assert_agents_setting
from app.db.session import get_db
from app.main import app, lifespan
from app.models import User
from app.models.agent import Agent, AgentVersion
from app.security import create_access_token, hash_password
from tests.agents.conftest import settings_with_agents

pytestmark = pytest.mark.integration

AGENTS_PREFIX = "/api/v1/agents"


def _agent_routes() -> list[tuple[str, str]]:
    """Every (method, path) under the agents prefix, read from the schema.

    ``app.routes`` holds included routers lazily, so the OpenAPI schema is the
    complete list, as in ``tests/test_endpoints.py``.
    """
    routes: list[tuple[str, str]] = []
    for path, operations in app.openapi()["paths"].items():
        if path != AGENTS_PREFIX and not path.startswith(AGENTS_PREFIX + "/"):
            continue
        for method in operations:
            routes.append((method.upper(), path))
    return sorted(routes)


def _concrete(path: str) -> str:
    """Fill each path parameter with a value its route accepts."""

    def fill(match: re.Match[str]) -> str:
        return "1" if "version" in match.group(1) else str(uuid.uuid4())

    return re.sub(r"\{([^}]+)\}", fill, path)


async def _call(client: AsyncClient, method: str, path: str, **kwargs: object) -> Response:
    body = {"text": "x"} if method in {"POST", "PUT", "PATCH"} else None
    return await client.request(method, path, json=body, **kwargs)  # type: ignore[arg-type]


@pytest_asyncio.fixture
async def user(db_session: AsyncSession) -> User:
    row = User(
        email=f"agents-setting-{uuid.uuid4().hex[:8]}@example.com",
        display_name="Agents setting",
        hashed_password=hash_password("correct-horse-battery-staple"),
        is_admin=True,
        mfa_enabled=False,
        must_change_password=False,
    )
    db_session.add(row)
    await db_session.flush()
    return row


@pytest_asyncio.fixture
async def client(db_session: AsyncSession) -> AsyncIterator[AsyncClient]:
    async def _db() -> AsyncIterator[AsyncSession]:
        yield db_session

    app.dependency_overrides[get_db] = _db
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        yield ac
    app.dependency_overrides.pop(get_db, None)


def _bearer(user: User) -> dict[str, str]:
    token = create_access_token(user.id, user.email, is_admin=user.is_admin)
    return {"Authorization": f"Bearer {token}"}


def test_the_router_has_the_agent_routes() -> None:
    # Save, list, read, read a version, download, retire and the two deletes:
    # the gate test below is only as good as this list.
    paths = {path for _method, path in _agent_routes()}
    assert AGENTS_PREFIX in paths
    assert len(_agent_routes()) >= 8


async def test_with_agents_off_other_methods_slashes_and_the_schema_are_unchanged(
    agents_off: Settings, client: AsyncClient, user: User
) -> None:
    """The setting gates each route's own method only. Routing is unchanged,
    so it hides nothing: the documents say so, and this pins it."""
    agent_path = f"{AGENTS_PREFIX}/{uuid.uuid4()}"
    for headers in ({}, _bearer(user)):
        wrong_method = await client.put(AGENTS_PREFIX, headers=headers)
        assert wrong_method.status_code == 405
        assert (await client.put(agent_path, headers=headers)).status_code == 405
        slash = await client.get(AGENTS_PREFIX + "/", headers=headers, follow_redirects=False)
        assert slash.status_code == 307
        assert slash.headers["location"].endswith(AGENTS_PREFIX)
    assert any(path.startswith(AGENTS_PREFIX) for path in app.openapi()["paths"])


async def test_with_agents_off_each_agent_route_answers_404_to_its_own_method(
    agents_off: Settings, client: AsyncClient, user: User
) -> None:
    unknown = await client.get("/api/v1/no-such-route-" + uuid.uuid4().hex)
    assert unknown.status_code == 404
    for method, path in _agent_routes():
        concrete = _concrete(path)
        for headers in ({}, _bearer(user)):
            response = await _call(client, method, concrete, headers=headers)
            assert response.status_code == 404, (method, path, response.text)
            assert response.content == unknown.content, (method, path)
            assert response.headers["content-type"] == unknown.headers["content-type"]


async def test_with_agents_on_the_routes_ask_for_a_signed_in_user(
    agents_on: Settings, client: AsyncClient
) -> None:
    for method, path in _agent_routes():
        response = await _call(client, method, _concrete(path))
        assert response.status_code == 401, (method, path, response.text)


async def test_with_the_setting_on_and_no_preview_the_routes_stay_unknown(
    client: AsyncClient, user: User
) -> None:
    settings = settings_with_agents(enabled=True, preview=False)
    from app.config import get_settings

    app.dependency_overrides[get_settings] = lambda: settings
    response = await client.get(AGENTS_PREFIX, headers=_bearer(user))
    assert response.status_code == 404


async def test_with_agents_on_the_list_answers(
    agents_on: Settings, client: AsyncClient, user: User
) -> None:
    response = await client.get(AGENTS_PREFIX, headers=_bearer(user))
    assert response.status_code == 200, response.text


# --- The variables and the start-up refusal -----------------------------------


def test_the_variables_are_read_from_the_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("LQ_AI_AGENTS_ENABLED", "true")
    monkeypatch.setenv("LQ_AI_AGENTS_DEVELOPER_PREVIEW", "true")
    settings = Settings()
    assert settings.agents_enabled and settings.agents_developer_preview
    assert settings.agents_in_effect


def test_agents_are_off_by_default(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("LQ_AI_AGENTS_ENABLED", raising=False)
    monkeypatch.delenv("LQ_AI_AGENTS_DEVELOPER_PREVIEW", raising=False)
    settings = Settings()
    assert not settings.agents_enabled
    assert not settings.agents_developer_preview
    assert not settings.agents_in_effect


@pytest.mark.parametrize(
    ("enabled", "preview", "in_effect"),
    [(False, False, False), (False, True, False), (True, True, True)],
)
def test_the_allowed_combinations_start(enabled: bool, preview: bool, in_effect: bool) -> None:
    settings = settings_with_agents(enabled=enabled, preview=preview)
    assert_agents_setting(settings)
    assert settings.agents_in_effect is in_effect


def test_the_setting_without_the_preview_is_refused() -> None:
    settings = settings_with_agents(enabled=True, preview=False)
    with pytest.raises(RuntimeError, match="LQ_AI_AGENTS_DEVELOPER_PREVIEW"):
        assert_agents_setting(settings)


async def test_the_api_refuses_to_start_with_the_setting_and_no_preview(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    refused = settings_with_agents(enabled=True, preview=False).model_copy(
        update={"lq_ai_dev_mode": True}
    )
    monkeypatch.setattr("app.main.get_settings", lambda: refused)
    with pytest.raises(RuntimeError, match="LQ_AI_AGENTS_ENABLED"):
        async with lifespan(app):
            pass  # pragma: no cover - start-up must refuse first


# --- The default agent's row at start-up --------------------------------------


async def _builtin_rows(db: AsyncSession) -> list[tuple[str, int]]:
    rows = await db.execute(
        select(Agent.name, AgentVersion.version)
        .join(AgentVersion, AgentVersion.agent_id == Agent.id)
        .where(Agent.is_builtin.is_(True))
    )
    return [(name, version) for name, version in rows.all()]


async def test_with_agents_off_start_up_stores_no_agent(db_session: AsyncSession) -> None:
    for enabled, preview in ((False, False), (False, True)):
        settings = settings_with_agents(enabled=enabled, preview=preview)
        assert await store_default_agent_at_start(settings, db_session) is None
    assert await _builtin_rows(db_session) == []
    assert (await db_session.execute(select(func.count()).select_from(Agent))).scalar_one() == 0


async def test_with_agents_on_start_up_stores_the_default_agent(db_session: AsyncSession) -> None:
    settings = settings_with_agents(enabled=True, preview=True)
    result = await store_default_agent_at_start(settings, db_session)
    assert result is not None and result.added
    assert await _builtin_rows(db_session) == [("lq-ai", result.version)]
    # A second start finds it stored and adds nothing.
    again = await store_default_agent_at_start(settings, db_session)
    assert again is not None and not again.added
    # Switching agents off later leaves the row in place.
    off = settings_with_agents(enabled=False, preview=False)
    assert await store_default_agent_at_start(off, db_session) is None
    assert await _builtin_rows(db_session) == [("lq-ai", result.version)]
