"""Scope Word credentials to the document chat routes and the configured deployment."""

import hashlib
import re
from datetime import UTC, datetime

from fastapi import Request
from pydantic import HttpUrl, ValidationError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.models.user import User, UserSession, WordGrant


def digest(value: str) -> str:
    """Index only high-entropy random secrets, never plaintext credentials."""
    return hashlib.sha256(value.encode()).hexdigest()


def valid_word_origin(origin: str) -> bool:
    """Accept only an exact HTTPS origin as a browser would send it, without a path."""
    try:
        url = HttpUrl(origin)
    except ValidationError:
        return False
    if not url.host or not url.port or len(url.host) > 253:
        return False
    if not all(
        re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", label)
        for label in url.host.split(".")
    ):
        return False
    # Reject credentials, paths and spellings a browser normalizes (such as :443).
    port = "" if url.port == 443 else f":{url.port}"
    return origin == f"https://{url.host}{port}"


def word_origin(request: Request) -> str | None:
    """Require an exact configured origin. Browsers omit Origin on same-origin GETs."""
    origin = get_settings().lq_ai_word_origin
    if not valid_word_origin(origin):
        return None
    origins = request.headers.getlist("origin")
    if origins != [origin] and (origins or request.method != "GET"):
        return None
    return origin


def word_scope(request: Request) -> str | None:
    """Use the matched server route, never a client-provided target or prefix."""
    if not request.headers.get("authorization", "").partition(" ")[2].startswith("lqw_"):
        return None

    from app.api.enhance_prompt import enhance_prompt
    from app.api.models import list_models
    from app.api.skills import get_skill_inputs, list_skills
    from app.api.word_addin_edits import document_edits

    allowed = (list_models, list_skills, get_skill_inputs, enhance_prompt, document_edits)
    if request.scope.get("endpoint") not in allowed:
        return None
    request.state.word_credential = True
    return word_origin(request)


async def word_user(db: AsyncSession, token: str, origin: str | None) -> User | None:
    """Recheck both revocation scopes and the credential version on each read or write."""
    if not origin or not re.fullmatch(r"lqw_[\w-]{43}", token, re.ASCII):
        return None
    now = datetime.now(UTC)
    return await db.scalar(
        select(User)
        .join(UserSession, User.id == UserSession.user_id)
        .join(WordGrant, UserSession.id == WordGrant.session_id)
        .where(
            WordGrant.origin == origin,
            WordGrant.access_hash == digest(token),
            WordGrant.access_expires_at > now,
            WordGrant.expires_at > now,
            WordGrant.revoked_at.is_(None),
            UserSession.revoked_at.is_(None),
            UserSession.expires_at > now,
            UserSession.absolute_expires_at > now,
            User.deleted_at.is_(None),
            User.credential_version == WordGrant.credential_version,
        )
    )
