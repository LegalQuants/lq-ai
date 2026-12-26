"""FastAPI dependencies for authenticated endpoints.

`get_current_user` is the canonical dependency for any handler that needs
"the calling user." It:

1. Pulls the bearer token from the `Authorization` header.
2. Decodes and validates the JWT (signature + expiry + type).
3. Looks up the user in the DB.
4. Raises 401 with a `WWW-Authenticate: Bearer` header for any of the above
   failing — matching the OpenAPI sketch's documented 401 contract and
   RFC 6750's bearer-token error response shape.

A separate `require_admin` would build on this; that lives wherever it is
first needed (admin endpoints land later — see C7, D3, D4, D5, D6, D7).
"""

from __future__ import annotations

import logging
import secrets
from typing import Annotated

from fastapi import Depends, Header, HTTPException, status
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings, get_settings
from app.db.session import get_db
from app.errors import InternalError, PasswordChangeRequired, Unauthorized
from app.models.user import MUTATING_ROLES, User
from app.security.jwt import decode_access_token
from app.security.word import word_scope, word_user

log = logging.getLogger(__name__)

# tokenUrl is the documented login endpoint (per the OpenAPI sketch).
# auto_error=True so a missing Authorization header raises 401 directly;
# we don't rely on the handler to recheck.
oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/v1/auth/login", auto_error=True)


def _unauthorized(detail: str = "Could not validate credentials") -> HTTPException:
    """Build the canonical 401 with the WWW-Authenticate header per RFC 6750."""
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail=detail,
        headers={"WWW-Authenticate": "Bearer"},
    )


async def get_current_user(
    token: Annotated[str, Depends(oauth2_scheme)],
    db: Annotated[AsyncSession, Depends(get_db)],
    word_access: Annotated[str | None, Depends(word_scope)] = None,
) -> User:
    """Resolve the calling user from the bearer token.

    Raises 401 on:
    - missing or malformed Authorization header (handled by oauth2_scheme)
    - bad signature, expired, or wrong-type JWT
    - user id in JWT does not exist in the DB
    - user has been soft-deleted (`deleted_at IS NOT NULL`)
    - token credential version predates a password change or reset
    """
    if token.startswith("lqw_"):
        actor = await word_user(db, token, word_access)
        if actor is None:
            raise _unauthorized()
        return actor

    claims = decode_access_token(token)
    if claims is None:
        raise _unauthorized()

    result = await db.execute(select(User).where(User.id == claims.user_id))
    user = result.scalar_one_or_none()
    if (
        user is None
        or user.deleted_at is not None
        or claims.credential_version != user.credential_version
    ):
        raise _unauthorized()

    return user


CurrentUser = Annotated[User, Depends(get_current_user)]
"""Type alias so handlers can write `user: CurrentUser` rather than
unpacking the Depends() each time."""


async def get_active_user(user: CurrentUser) -> User:
    """`CurrentUser` plus the must-change-password gate and the
    MFA-mandatory gate.

    Used by every authenticated endpoint EXCEPT the small set the user is
    allowed to call before completing a forced password change:

    - `GET  /api/v1/users/me`     — so the client can read the flag
    - `POST /api/v1/auth/change-password` — to actually clear the flag
    - `POST /api/v1/auth/logout`  — to walk away without changing it

    Anything else returns 403 with `error.code = "password_change_required"`,
    instructing the client to redirect to the change-password flow. This
    is the gate that enforces "can't use API beyond the change endpoint
    until password is changed" per Task B2's verification criteria.

    M-Sec.1 — when the deployment has ``LQ_AI_MFA_MANDATORY=true`` and
    the user has not yet enrolled MFA, this dependency raises
    :class:`MfaEnrollmentRequired` (403, ``code='mfa_enrollment_required'``).
    The whitelist endpoints (``/auth/mfa/setup``, ``/auth/mfa/enable``,
    ``/auth/logout``, ``/users/me``) keep using :data:`CurrentUser`
    directly so the user can complete enrollment.
    """
    if user.must_change_password:
        raise PasswordChangeRequired(
            message=(
                "You must change your password before using the API. "
                "POST /api/v1/auth/change-password to set a new password."
            ),
        )

    # M-Sec.1: mandatory-MFA deployment flag. The check fires AFTER
    # password-change so an admin onboarding a brand-new user with a
    # temporary password walks through password rotation first, MFA
    # second.
    from app.config import get_settings
    from app.errors import MfaEnrollmentRequired

    settings = get_settings()
    if settings.mfa_mandatory and not user.mfa_enabled:
        raise MfaEnrollmentRequired(
            message=(
                "This deployment requires MFA enrollment. "
                "POST /api/v1/auth/mfa/setup to begin enrollment."
            ),
        )
    return user


ActiveUser = Annotated[User, Depends(get_active_user)]
"""Type alias for endpoints that require both a valid bearer token AND a
user who has cleared the must_change_password gate."""


async def get_admin_user(user: ActiveUser) -> User:
    """`ActiveUser` plus the ``is_admin == True`` gate.

    Used by every admin-only endpoint (D0.5 alias-CRUD; D3 audit-log;
    D1 tier-policy; future D-phase admin surfaces). Non-admin authenticated
    users get 403 ``forbidden``; admins pass through.

    The 403 carries ``code = "forbidden"`` (not ``unauthorized``) — the
    user *is* authenticated, they're just not authorized for this
    surface. The OpenAPI sketch documents this distinction.
    """

    if not user.is_admin:
        from app.errors import Forbidden

        raise Forbidden(
            message="Admin privileges required for this endpoint.",
        )
    return user


AdminUser = Annotated[User, Depends(get_admin_user)]
"""Type alias for endpoints that require ``is_admin = true``. Stacks on
top of :data:`ActiveUser` (so it inherits the bearer-token + must-change-
password gate) and adds the admin check."""


async def get_autonomous_enabled_user(user: ActiveUser) -> User:
    """`ActiveUser` plus the per-user Autonomous Layer opt-in gate.

    The /autonomous/* mutate surface requires the user to have opted in
    (PRD §3.10, off by default). Read + halt endpoints intentionally stay
    on plain `ActiveUser` so a user who opts out never loses access to the
    audit trail of what already ran (M4-C2 opt-out split).
    """
    if not user.autonomous_enabled:
        from app.errors import Forbidden

        raise Forbidden(
            message="Autonomous Layer is not enabled for this user.",
        )
    return user


AutonomousEnabledUser = Annotated[User, Depends(get_autonomous_enabled_user)]
"""Type alias for /autonomous mutate endpoints that require the per-user
opt-in flag (``autonomous_enabled = true``). Stacks on :data:`ActiveUser`
(bearer-token + must-change-password gate) and adds the autonomous opt-in
check. Read + halt endpoints stay on :data:`ActiveUser` per the M4-C2
opt-out split."""


# PRD §5.2 RBAC three-role system (Wave C). ``viewer`` users can read
# resources they own but cannot mutate; ``admin`` and ``member`` can
# both mutate. Backed by ``users.role`` (migration 0017) with a
# server-default of ``member`` so existing rows + new signups
# inherit mutating access without explicit promotion.
_MUTATING_ROLES = MUTATING_ROLES


def is_privileged_reader(user: User) -> bool:
    """True for callers allowed to read ANY user's ledger/gate/receipts.

    The "privileged reader" set is {admin, auditor}: operator-admins
    (``is_admin``) and the read-only cross-user ``auditor`` role. Ordinary
    ``member``/``viewer`` users are owner-scoped and never privileged here.
    """
    return user.is_admin or getattr(user, "role", "member") == "auditor"


async def get_mutating_user(user: ActiveUser) -> User:
    """``ActiveUser`` plus a role check that excludes ``viewer``.

    Wave C. Apply to state-changing endpoints (POST/PATCH/DELETE) so
    operators can hand out read-only logins for auditors / observers.
    Read-only endpoints (GET) keep using ``ActiveUser`` directly.

    Returns 403 with ``code='forbidden'`` and a body mentioning the
    role requirement so a CLI / UI can render a useful message.
    """

    if getattr(user, "role", "member") not in _MUTATING_ROLES:
        from app.errors import Forbidden

        raise Forbidden(
            message=(
                "This endpoint requires a member or admin role; viewer-role "
                "users have read-only access."
            ),
            details={"role": user.role, "required_roles": sorted(_MUTATING_ROLES)},
        )
    return user


MutatingUser = Annotated[User, Depends(get_mutating_user)]
"""Type alias for endpoints that must reject ``viewer`` users.

State-changing handlers (POST/PATCH/DELETE) on owned resources use
this in place of ``ActiveUser`` so the role gate fires before any
business logic runs. Admin-only endpoints continue to use
``AdminUser``; pure-read endpoints stay on ``ActiveUser``.
"""


async def get_run_actor(user: AutonomousEnabledUser) -> User:
    """`AutonomousEnabledUser` plus the role check that excludes a read-only role.

    For the routes that start a governed run, approve its plan or reject it
    (ADR 0038, ruling 10). A ``viewer`` reads their own runs, and an
    ``auditor`` reads across owners; neither may change what runs. Halting
    and closing a run stay on `ActiveUser`: they only narrow authority, and
    an owner whose role was changed must still be able to stop their run.
    """

    if getattr(user, "role", "member") not in MUTATING_ROLES:
        from app.errors import Forbidden

        raise Forbidden(
            message=(
                "Starting, approving and rejecting a run requires a member or admin "
                "role; your role has read-only access."
            ),
            details={"role": user.role, "required_roles": sorted(MUTATING_ROLES)},
        )
    return user


RunActor = Annotated[User, Depends(get_run_actor)]


# ---------------------------------------------------------------------------
# M3-D1 / M3-D3 — bridge bearer auth (service-to-service, no user)
# ---------------------------------------------------------------------------


def require_bridge_auth(
    settings: Annotated[Settings, Depends(get_settings)],
    authorization: Annotated[str | None, Header(alias="Authorization")] = None,
) -> None:
    """Constant-time match the ``Authorization: Bearer …`` token against
    :envvar:`LQ_AI_BRIDGE_TOKEN`.

    Shared by every bridge → api persistence endpoint
    (`/api/v1/integrations/slack/workspaces`,
    `/api/v1/integrations/teams/tenants`, future bridges) because all
    bridges authenticate to the api with the same shared secret per
    M3-D1 decision #3.

    Raises:
      * :class:`InternalError` (500) when ``LQ_AI_BRIDGE_TOKEN`` is
        unset on the api — accepting bridge traffic with no enforced
        secret would silently break the trust contract.
      * :class:`Unauthorized` (401) on missing, malformed, or
        non-matching bearer.
    """

    expected = settings.lq_ai_bridge_token
    if not expected:
        log.error(
            "LQ_AI_BRIDGE_TOKEN is not set on the api/ service; refusing "
            "bridge traffic. Set the env var and restart."
        )
        raise InternalError(
            message=(
                "Bridge authentication is not configured on the backend. "
                "Operator must set LQ_AI_BRIDGE_TOKEN."
            ),
        )

    presented = ""
    if authorization and authorization.startswith("Bearer "):
        presented = authorization[len("Bearer ") :].strip()

    if not presented or not secrets.compare_digest(presented, expected):
        raise Unauthorized(
            message="Invalid or missing bridge bearer token.",
            details={"header": "Authorization"},
        )
