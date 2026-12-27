"""Office dialog handoff. The pane never receives an application bearer or refresh token."""

from __future__ import annotations

import base64
import hashlib
import secrets
from datetime import UTC, datetime, timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from sqlalchemy import select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import ActiveUser, get_active_user, oauth2_scheme
from app.audit import audit_action
from app.config import get_settings
from app.db.session import get_db
from app.models.user import User, UserSession, WordGrant
from app.security.jwt import decode_access_token
from app.security.word import digest, word_origin

router = APIRouter(prefix="/word-addin/auth", tags=["word-addin"])
Db = Annotated[AsyncSession, Depends(get_db)]
Nonce = Annotated[str, Field(pattern=r"^[a-zA-Z0-9_-]{43}$")]


class Binding(BaseModel):
    """The callback is a fixed app page, never a redirect destination."""

    model_config = ConfigDict(extra="forbid")
    state: Nonce
    callback: str


class Authorization(Binding):
    """The selected account must still own the app login."""

    code_challenge: Nonce
    code_challenge_method: Literal["S256"]
    account: str


class Redemption(Binding):
    """Redeem in the pane over HTTPS, with the in-memory verifier."""

    code: Nonce
    code_verifier: Nonce


class Rotation(BaseModel):
    """One-use refresh credential."""

    model_config = ConfigDict(extra="forbid")
    refresh_token: str = Field(pattern=r"^lqr_[a-zA-Z0-9_-]{43}$")


class Revocation(BaseModel):
    """Revocation alone survives rotation, including an in-flight refresh."""

    model_config = ConfigDict(extra="forbid")
    logout_token: str = Field(pattern=r"^lqx_[a-zA-Z0-9_-]{43}$")


class WordCode(BaseModel):
    """Only this pair can go from the login window to the pane."""

    code: Nonce
    state: Nonce


class WordTokens(BaseModel):
    """Opaque credentials for the Word routes."""

    access_token: str
    refresh_token: str
    expires_in: int


class WordAccount(BaseModel):
    """Identity shown in the pane."""

    id: str
    email: str
    display_name: str | None
    is_admin: bool
    role: str
    mfa_enabled: bool


class WordSession(WordTokens):
    """The revocation handle stays fixed during rotation."""

    user: WordAccount
    logout_token: str


def _contract(schema: type[BaseModel]) -> dict[str, object]:
    # _read handles validation without reflecting credentials on errors.
    content = {"application/json": {"schema": schema.model_json_schema()}}
    return {"requestBody": {"required": True, "content": content}}


def _deny() -> HTTPException:
    return HTTPException(401, "Word authorization failed", headers={"Cache-Control": "no-store"})


async def _read[T: BaseModel](
    request: Request, response: Response, schema: type[T]
) -> tuple[str, T]:
    # Avoid FastAPI's default validation response, which echoes invalid input.
    response.headers["Cache-Control"] = "no-store"
    origin = word_origin(request)
    if (
        not origin
        or request.query_params
        or request.headers.get("content-type", "").split(";")[0] != "application/json"
    ):
        raise _deny()
    try:
        payload = schema.model_validate_json(await request.body())
    except ValidationError:
        raise _deny() from None
    if isinstance(payload, Binding) and payload.callback != origin + "/lq-ai/login":
        raise _deny()
    return origin, payload


@router.post("/authorize", openapi_extra=_contract(Authorization), response_model=WordCode)
async def authorize(
    request: Request,
    response: Response,
    db: Db,
    user: ActiveUser,
    token: Annotated[str, Depends(oauth2_scheme)],
) -> dict[str, str]:
    """Bind the challenge to a live main-app login after all account gates."""
    origin, body = await _read(request, response, Authorization)
    claims = decode_access_token(token)
    if not claims or not claims.session_id or body.account != str(user.id):
        raise _deny()
    now = datetime.now(UTC)
    login = await db.scalar(
        select(UserSession)
        .where(
            UserSession.id == claims.session_id,
            UserSession.user_id == user.id,
            UserSession.revoked_at.is_(None),
            UserSession.expires_at > now,
            UserSession.absolute_expires_at > now,
            UserSession.last_active_at
            > now - timedelta(seconds=get_settings().session_idle_timeout_seconds),
        )
        .with_for_update()
    )
    if not login:
        raise _deny()
    code = secrets.token_urlsafe(32)
    added = await db.scalar(
        insert(WordGrant)
        .values(
            code_hash=digest(code),
            session_id=login.id,
            credential_version=user.credential_version,
            origin=origin,
            state_hash=digest(body.state),
            challenge=body.code_challenge,
            expires_at=now + timedelta(seconds=60),
        )
        .on_conflict_do_nothing()
        .returning(WordGrant.session_id)
    )
    if added is None:
        raise _deny()
    # Correlate by the issuing session UUID. No grant material or request body
    # belongs in audit_log, including the grant's secret-derived primary key.
    await audit_action(
        db,
        user_id=user.id,
        action="word_addin.authorize",
        resource_type="user_session",
        resource_id=str(login.id),
        request=request,
    )
    await db.commit()
    return {"code": code, "state": body.state}


async def _issue(
    db: AsyncSession, request: Request, origin: str, body: Redemption | Rotation
) -> dict[str, object]:
    # FOR UPDATE serializes code redemption and rotation across all API replicas.
    # Recheck the deadline after waiting and lock the issuing login against logout.
    match = (
        WordGrant.code_hash == digest(body.code)
        if isinstance(body, Redemption)
        else WordGrant.refresh_hash == digest(body.refresh_token)
    )
    row = (
        await db.execute(
            select(WordGrant, UserSession, User)
            .join(UserSession, WordGrant.session_id == UserSession.id)
            .join(User, UserSession.user_id == User.id)
            .where(match, WordGrant.origin == origin)
            .with_for_update()
        )
    ).one_or_none()
    if row is None:
        raise _deny()
    grant, login, user = row
    now = datetime.now(UTC)
    deadline = min(login.expires_at, login.absolute_expires_at)
    if (
        login.revoked_at
        or grant.revoked_at
        or now >= min(grant.expires_at, deadline)
        or user.deleted_at
        or grant.credential_version != user.credential_version
    ):
        raise _deny()
    await get_active_user(user)
    result: dict[str, object] = {}
    if isinstance(body, Redemption):
        challenge = (
            base64.urlsafe_b64encode(hashlib.sha256(body.code_verifier.encode("ascii")).digest())
            .decode()
            .rstrip("=")
        )
        if (
            grant.access_hash is not None
            or not secrets.compare_digest(grant.state_hash, digest(body.state))
            or not secrets.compare_digest(grant.challenge, challenge)
        ):
            raise _deny()
        logout_token = "lqx_" + secrets.token_urlsafe(32)
        grant.logout_hash = digest(logout_token)
        result["logout_token"] = logout_token
        result["user"] = {
            "id": str(user.id),
            "email": user.email,
            "display_name": user.display_name,
            "is_admin": user.is_admin,
            "role": user.role,
            "mfa_enabled": user.mfa_enabled,
        }
    settings = get_settings()
    grant.expires_at = min(deadline, now + timedelta(seconds=settings.session_idle_timeout_seconds))
    grant.access_expires_at = min(
        grant.expires_at, now + timedelta(seconds=settings.jwt_access_token_ttl_seconds)
    )
    access = "lqw_" + secrets.token_urlsafe(32)
    refresh = "lqr_" + secrets.token_urlsafe(32)
    grant.access_hash = digest(access)
    grant.refresh_hash = digest(refresh)
    result.update(
        access_token=access,
        refresh_token=refresh,
        expires_in=int((grant.access_expires_at - now).total_seconds()),
    )
    await audit_action(
        db,
        user_id=user.id,
        action="word_addin.exchange" if isinstance(body, Redemption) else "word_addin.refresh",
        resource_type="user_session",
        resource_id=str(login.id),
        request=request,
    )
    await db.commit()
    return result


@router.post("/exchange", openapi_extra=_contract(Redemption), response_model=WordSession)
async def exchange(request: Request, response: Response, db: Db) -> dict[str, object]:
    """Consume a bound code exactly once."""
    origin, body = await _read(request, response, Redemption)
    return await _issue(db, request, origin, body)


@router.post("/refresh", openapi_extra=_contract(Rotation), response_model=WordTokens)
async def refresh(request: Request, response: Response, db: Db) -> dict[str, object]:
    """Rotate Word credentials, preserving the original absolute expiry."""
    origin, body = await _read(request, response, Rotation)
    return await _issue(db, request, origin, body)


@router.post("/logout", status_code=204, openapi_extra=_contract(Revocation))
async def logout(request: Request, response: Response, db: Db) -> None:
    """Revoke one Word session without affecting browser or sibling logins."""
    origin, body = await _read(request, response, Revocation)
    # Only the caller that changed a row can record a successful revocation.
    changed = await db.scalar(
        update(WordGrant)
        .where(
            WordGrant.logout_hash == digest(body.logout_token),
            WordGrant.origin == origin,
            WordGrant.revoked_at.is_(None),
        )
        .values(revoked_at=datetime.now(UTC))
        .returning(WordGrant.session_id)
    )
    if changed is None:
        return
    owner = await db.get_one(UserSession, changed)
    await audit_action(
        db,
        user_id=owner.user_id,
        action="word_addin.logout",
        resource_type="user_session",
        resource_id=str(owner.id),
        request=request,
    )
    await db.commit()
