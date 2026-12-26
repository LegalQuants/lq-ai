"""Exercise the HTTP boundary with real, independently committing PostgreSQL sessions."""

import asyncio
import base64
import hashlib
import secrets
from collections.abc import AsyncIterator
from datetime import UTC, datetime
from unittest.mock import AsyncMock

import pyotp
import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.clients.gateway import get_gateway_client
from app.config import get_settings
from app.db.session import get_db
from app.main import app
from app.models.user import User, WordGrant
from app.security import hash_password

pytestmark = pytest.mark.integration
ORIGIN = "https://word.example.com:9443"
ROOT = "/api/v1/word-addin/auth/"
PASSWORD = "test-credential-for-local-db"
EMAIL = "word@example.com"


@pytest_asyncio.fixture
async def database(
    isolated_db_url: str, monkeypatch: pytest.MonkeyPatch
) -> AsyncIterator[async_sessionmaker[AsyncSession]]:
    """Use separate connections so concurrent exchange really exercises row locks."""
    monkeypatch.setattr(get_settings(), "lq_ai_word_origin", ORIGIN)
    engine = create_async_engine(isolated_db_url)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    async with sessions.begin() as db:
        db.add(User(email=EMAIL, hashed_password=hash_password(PASSWORD)))

    async def dependency() -> AsyncIterator[AsyncSession]:
        async with sessions() as db:
            yield db

    gateway = AsyncMock()
    gateway.list_models.return_value = {"data": []}
    app.dependency_overrides[get_db] = dependency
    app.dependency_overrides[get_gateway_client] = lambda: gateway
    try:
        yield sessions
    finally:
        app.dependency_overrides.pop(get_db)
        app.dependency_overrides.pop(get_gateway_client)
        await engine.dispose()


@pytest_asyncio.fixture
async def client(database: async_sessionmaker[AsyncSession]) -> AsyncIterator[AsyncClient]:
    """Simulate only the transport, provider and public reverse proxy."""
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url=ORIGIN, headers={"Origin": ORIGIN}
    ) as client:
        yield client


def _bearer(token: str) -> dict[str, str]:
    return {"Authorization": "Bearer " + token}


async def _login(client: AsyncClient, password: str = PASSWORD) -> tuple[str, str]:
    res = await client.post("/api/v1/auth/login", json={"email": EMAIL, "password": password})
    assert res.status_code == 200
    return res.json()["access_token"], res.json()["user"]["id"]


def _challenge(account: str) -> tuple[dict[str, str], dict[str, str]]:
    verifier = secrets.token_urlsafe(32)
    challenge = (
        base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    )
    common = {"state": secrets.token_urlsafe(32), "callback": ORIGIN + "/lq-ai/login"}
    return (
        {
            **common,
            "account": account,
            "code_challenge": challenge,
            "code_challenge_method": "S256",
        },
        {**common, "code_verifier": verifier},
    )


async def _code(client: AsyncClient, token: str, account: str) -> dict[str, str]:
    body, exchange = _challenge(account)
    res = await client.post(ROOT + "authorize", headers=_bearer(token), json=body)
    assert res.status_code == 200
    assert res.headers["cache-control"] == "no-store"
    assert set(res.json()) == {"state", "code"} and res.json()["state"] == body["state"]
    return {**exchange, "code": res.json()["code"]}


async def test_exchange_rotation_and_session_isolation(client: AsyncClient) -> None:
    """Exactly one winner per code and refresh. Logout revokes only its own grant."""
    token, account = await _login(client)
    code = await _code(client, token, account)

    async def race(action: str, payload: dict[str, str]) -> dict[str, str]:
        results = await asyncio.gather(
            *(client.post(ROOT + action, json=payload) for _ in range(2))
        )
        assert sorted(res.status_code for res in results) == [200, 401]
        return next(res.json() for res in results if res.status_code == 200)

    word = await race("exchange", code)
    assert (await client.post(ROOT + "exchange", json=code)).status_code == 401
    assert token not in str(word)
    headers = _bearer(word["access_token"])
    assert (await client.get("/api/v1/models", headers=headers)).status_code == 200
    assert (await client.get("/api/v1/users/me", headers=headers)).status_code == 401
    history = await client.post(
        "/api/v1/enhance-prompt",
        headers=headers,
        json={"raw_input": "test", "chat_id": account},
    )
    assert history.status_code == 403
    assert (await client.post("/api/v1/auth/logout", headers=headers)).status_code == 401
    assert (
        await client.post(ROOT + "authorize", headers=headers, json=_challenge(account)[0])
    ).status_code == 401
    rotated = await race("refresh", {"refresh_token": word["refresh_token"]})
    assert (await client.get("/api/v1/models", headers=headers)).status_code == 401
    headers = _bearer(rotated["access_token"])
    assert (await client.get("/api/v1/models", headers=headers)).status_code == 200
    assert (
        await client.post(ROOT + "logout", json={"logout_token": word["logout_token"]})
    ).status_code == 204
    assert (await client.get("/api/v1/models", headers=headers)).status_code == 401
    assert (
        await client.post(ROOT + "refresh", json={"refresh_token": rotated["refresh_token"]})
    ).status_code == 401
    assert (await client.get("/api/v1/users/me", headers=_bearer(token))).status_code == 200


async def test_binding_and_expiry(
    client: AsyncClient, database: async_sessionmaker[AsyncSession], monkeypatch: pytest.MonkeyPatch
) -> None:
    """Reject unconfigured, confused, stale and downgraded handoffs without reflecting secrets."""
    token, account = await _login(client)
    body, _ = _challenge(account)
    for overrides in [
        {"account": "someone-else"},
        {"code_challenge_method": "plain"},
        {"callback": ORIGIN + "/redirect"},
    ]:
        res = await client.post(
            ROOT + "authorize", headers=_bearer(token), json={**body, **overrides}
        )
        assert res.status_code == 401
    code = await _code(client, token, account)
    for overrides in [
        {"code_verifier": "X" * 43},
        {"state": "Y" * 43},
        {"callback": ORIGIN + "/other"},
        {"code_verifier": "short"},
    ]:
        res = await client.post(ROOT + "exchange", json={**code, **overrides})
        assert res.status_code == 401 and code["code"] not in res.text
    for origin in ["null", "https://word.example.com", ORIGIN + ".evil", ""]:
        assert (
            await client.post(ROOT + "exchange", headers={"Origin": origin}, json=code)
        ).status_code == 401
    async with database.begin() as db:
        await db.execute(update(WordGrant).values(expires_at=datetime.now(UTC)))
    assert (await client.post(ROOT + "exchange", json=code)).status_code == 401
    monkeypatch.setattr(get_settings(), "lq_ai_word_origin", "")
    assert (
        await client.post(ROOT + "authorize", headers=_bearer(token), json=body)
    ).status_code == 401


async def test_account_revocation(client: AsyncClient) -> None:
    """An app logout invalidates pending codes, old JWT authorization and active Word sessions."""
    token, account = await _login(client)
    pending = await _code(client, token, account)
    word = (await client.post(ROOT + "exchange", json=await _code(client, token, account))).json()
    assert (await client.post("/api/v1/auth/logout", headers=_bearer(token))).status_code == 204
    assert (await client.post(ROOT + "exchange", json=pending)).status_code == 401
    assert (
        await client.post(ROOT + "authorize", headers=_bearer(token), json=_challenge(account)[0])
    ).status_code == 401
    assert (
        await client.get("/api/v1/models", headers=_bearer(word["access_token"]))
    ).status_code == 401


async def test_app_remediation_before_word(
    client: AsyncClient, database: async_sessionmaker[AsyncSession], monkeypatch: pytest.MonkeyPatch
) -> None:
    """Use real password rotation, mandatory enrollment and the real TOTP challenge."""
    async with database.begin() as db:
        await db.execute(update(User).values(must_change_password=True))
    token, account = await _login(client)
    body, _ = _challenge(account)
    assert (
        await client.post(ROOT + "authorize", headers=_bearer(token), json=body)
    ).status_code == 403
    password = PASSWORD + "-new"
    assert (
        await client.post(
            "/api/v1/auth/change-password",
            headers=_bearer(token),
            json={"current_password": PASSWORD, "new_password": password},
        )
    ).status_code == 204
    monkeypatch.setattr(get_settings(), "mfa_mandatory", True)
    token, account = await _login(client, password)
    headers = _bearer(token)
    res = await client.post(ROOT + "authorize", headers=headers, json=body)
    assert res.status_code == 403 and res.json()["detail"]["code"] == "mfa_enrollment_required"
    setup = await client.post("/api/v1/auth/mfa/setup", headers=headers)
    totp = pyotp.TOTP(setup.json()["secret"])
    assert (
        await client.post("/api/v1/auth/mfa/enable", headers=headers, json={"code": totp.now()})
    ).is_success
    challenge = await client.post("/api/v1/auth/login", json={"email": EMAIL, "password": password})
    assert challenge.status_code == 423
    login = await client.post(
        "/api/v1/auth/mfa/verify",
        json={"mfa_token": challenge.json()["mfa_token"], "code": totp.now()},
    )
    code = await _code(client, login.json()["access_token"], account)
    assert (await client.post(ROOT + "exchange", json=code)).status_code == 200
