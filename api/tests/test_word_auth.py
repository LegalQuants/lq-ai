"""Exercise the HTTP boundary with real, independently committing PostgreSQL sessions."""

import asyncio
import base64
import hashlib
import secrets
from collections.abc import AsyncIterator, Awaitable, Callable, Sequence
from datetime import UTC, datetime
from typing import Never
from unittest.mock import AsyncMock

import pyotp
import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import RowMapping, select, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.api import word_auth
from app.clients.gateway import get_gateway_client
from app.config import get_settings
from app.db.session import get_db
from app.main import app
from app.models.audit import AuditLog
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


async def _events(db: AsyncSession) -> list[AuditLog]:
    return list(await db.scalars(select(AuditLog).where(AuditLog.action.like("word_addin.%"))))


async def test_audit_only_committed_transitions(
    client: AsyncClient, database: async_sessionmaker[AsyncSession]
) -> None:
    token, account = await _login(client)
    body, redeem = _challenge(account)
    client.headers["X-Request-ID"] = "word-test"
    logout = ""
    for operation in ("authorize", "exchange", "refresh", "logout"):
        headers = _bearer(token) if operation == "authorize" else {}
        responses = await asyncio.gather(
            *(client.post(ROOT + operation, headers=headers, json=body) for _ in range(2))
        )
        if operation == "logout":
            assert [r.status_code for r in responses] == [204, 204]
            assert (await client.post(ROOT + operation, json=body)).status_code == 204
            break
        assert sorted(r.status_code for r in responses) == [200, 401]
        result = next(r.json() for r in responses if r.status_code == 200)
        if operation == "authorize":
            body = {**redeem, "code": result["code"]}
        elif operation == "exchange":
            logout = result["logout_token"]
            body = {"refresh_token": result["refresh_token"]}
        else:
            body = {"logout_token": logout}

    async with database() as db:
        events = await _events(db)
        grant = (await db.scalars(select(WordGrant))).one()
        assert grant.revoked_at is not None
        assert sorted(event.action for event in events) == [
            "word_addin.authorize",
            "word_addin.exchange",
            "word_addin.logout",
            "word_addin.refresh",
        ]
        for event in events:
            assert str(event.user_id) == account
            assert event.resource_type == "user_session"
            assert event.resource_id == str(grant.session_id)
            assert event.request_id == "word-test"
            assert event.details is None


@pytest.mark.parametrize("step", ["authorize", "exchange", "refresh", "logout"])
async def test_audit_failure_rolls_back_word_change(
    database: async_sessionmaker[AsyncSession], monkeypatch: pytest.MonkeyPatch, step: str
) -> None:
    # Fail after both rows have actually reached PostgreSQL. A fresh transaction
    # must see neither change, and the same request must remain usable.
    transport = ASGITransport(app=app, raise_app_exceptions=False)
    async with AsyncClient(transport=transport, base_url=ORIGIN, headers={"Origin": ORIGIN}) as c:
        token, account = await _login(c)
        auth, _ = _challenge(account)
        headers = _bearer(token) if step == "authorize" else {}
        body = auth
        if step != "authorize":
            body = await _code(c, token, account)
        if step in ("refresh", "logout"):
            word = (await c.post(ROOT + "exchange", json=body)).json()
            key = "refresh_token" if step == "refresh" else "logout_token"
            body = {key: word[key]}

        async def snapshot() -> tuple[Sequence[RowMapping], set[str]]:
            async with database() as db:
                grants = (await db.execute(select(WordGrant.__table__))).mappings().all()
                return grants, {str(event.id) for event in await _events(db)}

        prior = await snapshot()
        failed = False

        def fail_after[**P](
            write: Callable[P, Awaitable[AuditLog]],
        ) -> Callable[P, Awaitable[Never]]:
            async def fail(*args: P.args, **kwargs: P.kwargs) -> Never:
                nonlocal failed
                await write(*args, **kwargs)
                failed = True
                raise RuntimeError("synthetic audit failure")

            return fail

        with monkeypatch.context() as patch:
            patch.setattr(word_auth, "audit_action", fail_after(word_auth.audit_action))
            res = await c.post(ROOT + step, headers=headers, json=body)
            assert failed and res.status_code == 500
        assert await snapshot() == prior
        retry = await c.post(ROOT + step, headers=headers, json=body)
        assert retry.status_code == (204 if step == "logout" else 200)
        assert len((await snapshot())[1]) == len(prior[1]) + 1
