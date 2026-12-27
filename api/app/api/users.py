"""Users endpoints — Task B1 + D6.

`/users/me` (B1) returns the calling user's public profile.

D6 lands the GDPR Article 17 / 20 surface:

* `POST /api/v1/users/me/export` queues an export job; the worker
  builds a ZIP of the user's data and uploads it to object storage. Returns
  202 with `{job_id, status}`.
* `GET  /api/v1/users/me/export/{job_id}` polls a job. When complete,
  returns a presigned download URL valid for up to 24 hours.
* `POST /api/v1/users/me/delete` schedules account deletion: sets
  `deletion_scheduled_at = now() + grace_period_days`, revokes all
  active sessions, audit-logs the request. Idempotent — re-calling
  returns the existing schedule rather than pushing it back.
* `POST /api/v1/users/me/delete/cancel` clears a pending deletion
  during the grace period.

Hard delete itself happens in the daily worker cron
(`app.workers.user_deletion.hard_delete_due_users_job`).
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.auth import UserPublic
from app.api.dependencies import ActiveUser, CurrentUser, get_active_user
from app.audit import audit_action
from app.config import get_settings
from app.db.session import get_db
from app.models.user import AppearanceTheme, User, UserSession
from app.models.user_export import UserExportJob
from app.storage import presigned_get_url
from app.workers.queue import enqueue_user_export_job

router = APIRouter(prefix="/users", tags=["users"])

# Presigned download URL TTL for completed export bundles. 24 hours
# matches the brief and keeps the URL useful across timezone changes
# without leaving it valid long enough to be inadvertently shared.
_DOWNLOAD_URL_TTL_SECONDS = 24 * 3600


def _utcnow() -> datetime:
    return datetime.now(tz=UTC)


# ---------------------------------------------------------------------------
# Response models
# ---------------------------------------------------------------------------


class ExportJobResponse(BaseModel):
    """Shared shape for POST /users/me/export and GET /users/me/export/{id}.

    Only completed, unexpired bundles have a ``download_url``. Without a
    download, ``missing_files`` is always empty.
    """

    job_id: str
    status: str
    download_url: str | None = None
    missing_files: list[str] | None = Field(
        default_factory=list,
        description=(
            "For a downloadable ZIP, lists uploads that could not be copied. "
            "An empty array means all copies succeeded. A null or absent field means "
            "the result is unknown. Check files/ for __MISSING.txt markers before "
            "account deletion. Without a download URL the array is empty."
        ),
    )


class DeleteScheduledResponse(BaseModel):
    """Body for POST /users/me/delete (and the idempotent rerun)."""

    scheduled_deletion_at: datetime
    grace_period_days: int


# PRD §3.2 — Enhance Prompt reasoning visibility values.
ReasoningVisibility = Literal["always_show", "disclosure", "on_request"]

# PRD §3.2.1 + frontend spec §4.3 (Wave B v2) — personalization preference types.
# Defaults are the "brave choices": more visible, more orienting; veterans dial
# back via the Settings/Appearance page.
FeaturedTools = Literal["prominent", "inline"]
WorkspaceLayout = Literal["three_pane", "two_pane", "one_pane"]
TrustPills = Literal["labels", "dots"]
ProvenancePills = Literal["always", "collapsed"]


class UserPreferencesUpdate(BaseModel):
    """PATCH body for ``/users/me/preferences`` — all fields optional.

    Structured as a forward-compatible preferences object: future Wave A+
    preferences (e.g., default jurisdiction, default model) ride here
    rather than each getting its own endpoint.
    """

    reasoning_visibility: ReasoningVisibility | None = None
    # Wave B v2 personalization fields (frontend spec §4.3 / PRD §3.2.1)
    featured_tools: FeaturedTools | None = None
    workspace_layout: WorkspaceLayout | None = None
    trust_pills: TrustPills | None = None
    provenance_pills: ProvenancePills | None = None
    # ADR 0045 §2 — shell theme (migration 0080)
    appearance_theme: AppearanceTheme | None = None
    # M4-C2 — Autonomous Layer opt-in (off by default)
    autonomous_enabled: bool | None = None


# Cap for ``display_name``. The ``users.display_name`` column is an
# unbounded Postgres ``String`` (TEXT) — there is no DB length to mirror,
# so we pick a sane application-layer cap here. 200 matches the project
# name cap used elsewhere in the API surface (Project.name maxLength).
_DISPLAY_NAME_MAX_LEN = 200


class UserProfileUpdate(BaseModel):
    """PATCH body for ``/users/me`` — edit the caller's own profile.

    Currently scoped to ``display_name`` only. Email self-service editing
    is intentionally **out of scope** for this surface: changing the login
    email pulls in re-verification, MFA, and uniqueness concerns that are
    auth-adjacent and warrant their own dedicated flow. ``display_name``
    alone unblocks the editable-profile experience.

    Validation (mirrors how ``UserPreferencesUpdate`` constrains its
    fields, but for a free-text field):

    * ``display_name`` is optional — omitting it means "no change".
    * When supplied, leading/trailing whitespace is trimmed and the result
      must be non-empty (empty or whitespace-only → 422).
    * The trimmed value must be at most ``_DISPLAY_NAME_MAX_LEN`` chars
      (over-length → 422).
    * At least one updatable field must be present; since ``display_name``
      is the only field today, an all-omitted body → 422 ("no fields to
      update").
    """

    display_name: str | None = None

    @model_validator(mode="after")
    def _validate(self) -> UserProfileUpdate:
        # ``display_name`` is the only updatable field; an omitted body is
        # a no-op PATCH with nothing to do, which we reject as 422.
        if self.display_name is None:
            raise ValueError("no fields to update")

        trimmed = self.display_name.strip()
        if not trimmed:
            raise ValueError("display_name must not be empty or whitespace-only")
        if len(trimmed) > _DISPLAY_NAME_MAX_LEN:
            raise ValueError(f"display_name must be at most {_DISPLAY_NAME_MAX_LEN} characters")

        # Persist the trimmed value so callers can't smuggle padding in.
        self.display_name = trimmed
        return self


class UserPreferencesResponse(BaseModel):
    """The preferences slice of the user profile.

    Mirror of the corresponding fields on ``UserPublic`` so the frontend
    can subscribe to preferences without watching the whole user object.
    """

    reasoning_visibility: ReasoningVisibility
    # Wave B v2 personalization fields (frontend spec §4.3 / PRD §3.2.1)
    featured_tools: FeaturedTools
    workspace_layout: WorkspaceLayout
    trust_pills: TrustPills
    provenance_pills: ProvenancePills
    # ADR 0045 §2 — shell theme (migration 0080)
    appearance_theme: AppearanceTheme
    # M4-C2 — Autonomous Layer opt-in (off by default)
    autonomous_enabled: bool


# ---------------------------------------------------------------------------
# /users/directory
# ---------------------------------------------------------------------------


class DirectoryEntry(BaseModel):
    """One colleague, as the people-pickers need them."""

    id: uuid.UUID
    email: str
    display_name: str | None = None


@router.get(
    "/directory",
    response_model=list[DirectoryEntry],
    summary="List the people in this deployment (for people-pickers)",
)
async def list_directory(
    user: ActiveUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    q: Annotated[
        str | None,
        Query(description="Case-insensitive substring match on email or display name."),
    ] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
) -> list[DirectoryEntry]:
    """GET /api/v1/users/directory — id, email, and display name only.

    Any signed-in user may call this. Sharing a matter is impossible without
    it: the roster endpoints take a ``user_id``, and a matter lead who is not
    an operator-admin cannot reach ``GET /admin/users`` to find one. Asking a
    lawyer to paste a colleague's UUID is not a design.

    Deliberately minimal — no role, no admin flag, no MFA or password state,
    no last-login. Those stay behind ``GET /admin/users``. A deployment is a
    single organisation (PRD §2.3), so who else works here is not a secret;
    *what they can do* still is.

    Soft-deleted users are excluded so a picker cannot re-add someone who has
    exercised erasure.
    """

    stmt = select(User).where(User.deleted_at.is_(None))
    if q is not None and q.strip():
        needle = f"%{q.strip()}%"
        # ``email`` is CITEXT so it is already case-insensitive; ``ilike``
        # adds the substring wildcards and covers display_name too.
        stmt = stmt.where(or_(User.email.ilike(needle), User.display_name.ilike(needle)))

    stmt = stmt.order_by(User.display_name.asc().nulls_last(), User.email.asc()).limit(limit)
    rows = (await db.execute(stmt)).scalars().all()
    return [DirectoryEntry(id=r.id, email=r.email, display_name=r.display_name) for r in rows]


# ---------------------------------------------------------------------------
# /users/me
# ---------------------------------------------------------------------------


@router.get(
    "/me",
    response_model=UserPublic,
    summary="Get current user",
)
async def get_me(user: CurrentUser) -> UserPublic:
    """GET /api/v1/users/me — return the calling user's public profile.

    Reachable while `must_change_password=true` so the client can read the
    flag and route to the change-password flow. Other authenticated
    endpoints are gated until the user clears it.
    """

    return UserPublic.from_user(user)


@router.patch(
    "/me",
    response_model=UserPublic,
    summary="Update the calling user's own profile (display_name)",
)
async def patch_me(
    payload: UserProfileUpdate,
    request: Request,
    user: ActiveUser,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> UserPublic:
    """PATCH /api/v1/users/me — edit the caller's own profile.

    Caller-scoped: mutates only the authenticated user's own row; no user
    id is ever accepted from the path or body. Currently updates
    ``display_name`` only (trimmed, non-empty, length-guarded by
    ``UserProfileUpdate``). Email self-service editing is intentionally
    out of scope (re-verification / MFA / uniqueness).

    Writes a ``user.profile_updated`` audit row enumerating the changed
    fields, mirroring ``patch_me_preferences``. Returns the updated
    ``UserPublic`` — the same shape ``GET /users/me`` returns.
    """

    from app.models.user import User as UserORM  # local — only writer needs it

    row = await db.get(UserORM, user.id)
    if row is None:  # pragma: no cover — dependency would have already 401d
        raise HTTPException(status_code=404, detail="user not found")

    changed_fields: list[str] = []
    # ``display_name`` is guaranteed present + trimmed + non-empty by the
    # model validator (omitted/empty bodies 422 before we get here).
    assert payload.display_name is not None
    if row.display_name != payload.display_name:
        row.display_name = payload.display_name
        changed_fields.append("display_name")

    if changed_fields:
        await audit_action(
            db,
            user_id=row.id,
            action="user.profile_updated",
            resource_type="user",
            resource_id=str(row.id),
            request=request,
            details={"fields": changed_fields},
        )
        await db.commit()
        await db.refresh(row)

    return UserPublic.from_user(row)


@router.get(
    "/me/preferences",
    response_model=UserPreferencesResponse,
    summary="Read the calling user's preferences (Wave A: reasoning_visibility)",
)
async def get_me_preferences(user: ActiveUser) -> UserPreferencesResponse:
    """GET /api/v1/users/me/preferences — preferences slice of the profile.

    Returns the same data ``GET /users/me`` does for the preferences
    fields; this dedicated endpoint exists so frontends can subscribe
    to preferences changes without re-fetching the whole user object.
    """

    return UserPreferencesResponse(
        reasoning_visibility=getattr(user, "reasoning_visibility", "disclosure"),
        featured_tools=getattr(user, "featured_tools", "prominent"),
        workspace_layout=getattr(user, "workspace_layout", "three_pane"),
        trust_pills=getattr(user, "trust_pills", "labels"),
        provenance_pills=getattr(user, "provenance_pills", "always"),
        appearance_theme=getattr(user, "appearance_theme", "system"),
        autonomous_enabled=getattr(user, "autonomous_enabled", False),
    )


@router.patch(
    "/me/preferences",
    response_model=UserPreferencesResponse,
    summary="Update the calling user's preferences (partial)",
)
async def patch_me_preferences(
    payload: UserPreferencesUpdate,
    request: Request,
    user: ActiveUser,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> UserPreferencesResponse:
    """PATCH /api/v1/users/me/preferences — partial update.

    Only the fields the user actually supplies move. An idempotent
    PATCH (same value re-supplied) returns 200 without writing an
    audit row, matching the user_skills / saved_prompts pattern.
    Writes ``user.preferences_updated`` audit rows when anything
    actually changes, with details enumerating the changed fields and
    before/after values (so a privacy audit can reconstruct the
    preference history).
    """

    from app.models.user import User as UserORM  # local — only writer needs it

    # Reload to ensure we see the persisted row (the ActiveUser dependency
    # returns a refreshed instance, but we want explicit reload semantics
    # before mutating).
    row = await db.get(UserORM, user.id)
    if row is None:  # pragma: no cover — dependency would have already 401d
        raise HTTPException(status_code=404, detail="user not found")

    # Annotate `before`/`after` as `str` so mypy doesn't narrow them to
    # the first block's Literal type and then reject subsequent blocks.
    # The DB CHECK enforces the actual enum.
    changed: dict[str, dict[str, str]] = {}
    before: str
    after: str
    if payload.reasoning_visibility is not None:
        before = row.reasoning_visibility
        after = payload.reasoning_visibility
        if before != after:
            row.reasoning_visibility = after
            changed["reasoning_visibility"] = {"before": before, "after": after}

    if payload.featured_tools is not None:
        before = row.featured_tools
        after = payload.featured_tools
        if before != after:
            row.featured_tools = after
            changed["featured_tools"] = {"before": before, "after": after}

    if payload.workspace_layout is not None:
        before = row.workspace_layout
        after = payload.workspace_layout
        if before != after:
            row.workspace_layout = after
            changed["workspace_layout"] = {"before": before, "after": after}

    if payload.trust_pills is not None:
        before = row.trust_pills
        after = payload.trust_pills
        if before != after:
            row.trust_pills = after
            changed["trust_pills"] = {"before": before, "after": after}

    if payload.provenance_pills is not None:
        before = row.provenance_pills
        after = payload.provenance_pills
        if before != after:
            row.provenance_pills = after
            changed["provenance_pills"] = {"before": before, "after": after}

    if payload.appearance_theme is not None:
        before = row.appearance_theme
        after = payload.appearance_theme
        if before != after:
            row.appearance_theme = after
            changed["appearance_theme"] = {"before": before, "after": after}

    if payload.autonomous_enabled is not None:
        before = str(row.autonomous_enabled)
        after = str(payload.autonomous_enabled)
        if before != after:
            row.autonomous_enabled = payload.autonomous_enabled
            changed["autonomous_enabled"] = {"before": before, "after": after}

    if not changed:
        return UserPreferencesResponse(
            reasoning_visibility=row.reasoning_visibility,
            featured_tools=row.featured_tools,
            workspace_layout=row.workspace_layout,
            trust_pills=row.trust_pills,
            provenance_pills=row.provenance_pills,
            appearance_theme=row.appearance_theme,
            autonomous_enabled=row.autonomous_enabled,
        )

    await audit_action(
        db,
        user_id=row.id,
        action="user.preferences_updated",
        resource_type="user",
        resource_id=str(row.id),
        request=request,
        details={"changes": changed},
    )
    await db.commit()
    await db.refresh(row)

    return UserPreferencesResponse(
        reasoning_visibility=row.reasoning_visibility,
        featured_tools=row.featured_tools,
        workspace_layout=row.workspace_layout,
        trust_pills=row.trust_pills,
        provenance_pills=row.provenance_pills,
        appearance_theme=row.appearance_theme,
        autonomous_enabled=row.autonomous_enabled,
    )


# ---------------------------------------------------------------------------
# /users/me/export — D6 GDPR Article 20
# ---------------------------------------------------------------------------


@router.post(
    "/me/export",
    response_model=ExportJobResponse,
    status_code=status.HTTP_202_ACCEPTED,
    dependencies=[Depends(get_active_user)],
    summary="Queue a per-user data export",
)
async def export_me(
    request: Request,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> ExportJobResponse:
    """POST /api/v1/users/me/export — async; returns a job id for polling.

    Inserts a `user_export_jobs` row with status='queued', enqueues the
    arq worker job, and returns 202. The worker runs the ZIP build +
    object-store upload out-of-band.

    Re-calling while a queued/processing job exists is allowed —
    operators may want a fresh export after deleting some content.
    The two jobs run independently.
    """

    job = UserExportJob(user_id=user.id, status="queued")
    db.add(job)
    await db.flush()

    await audit_action(
        db,
        user_id=user.id,
        action="user.export_requested",
        resource_type="user",
        resource_id=str(user.id),
        request=request,
        details={"job_id": str(job.id)},
    )
    await db.commit()

    await enqueue_user_export_job(job.id)

    return ExportJobResponse(job_id=str(job.id), status=job.status, download_url=None)


@router.get(
    "/me/export/{job_id}",
    response_model=ExportJobResponse,
    dependencies=[Depends(get_active_user)],
    summary="Poll a user-export job",
)
async def get_export_job(
    job_id: str,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> ExportJobResponse:
    """GET /api/v1/users/me/export/{job_id}.

    Returns 404 if the job doesn't exist or belongs to another user
    (don't leak existence cross-user). A completed job gets a presigned URL
    valid for up to 24 hours or until the bundle expires, whichever comes
    first. At expiry the status stays 'completed', but the URL and filenames
    are unavailable even before cleanup. Request a new export to download again.
    """

    try:
        job_uuid = uuid.UUID(job_id)
    except (TypeError, ValueError):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Export job not found"
        ) from None

    job = await db.get(UserExportJob, job_uuid)
    if job is None or job.user_id != user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Export job not found")

    from app.authz.matters import blocked_project_ids

    if await db.scalar(blocked_project_ids(user).limit(1)) is not None:
        raise HTTPException(
            status_code=403, detail="Export requires reconciliation of screened matter content."
        )
    # Expiry applies immediately, even if the hourly cleanup has yet to run.
    ttl = _DOWNLOAD_URL_TTL_SECONDS
    if job.expires_at is not None:
        ttl = min(ttl, int((job.expires_at - _utcnow()).total_seconds()))
    download_url: str | None = None
    if job.status == "completed" and job.storage_key and ttl > 0:
        download_url = await presigned_get_url(
            storage_path=job.storage_key,
            expires_in_seconds=ttl,
        )

    return ExportJobResponse(
        job_id=str(job.id),
        status=job.status,
        download_url=download_url,
        missing_files=job.missing_files if download_url else [],
    )


# ---------------------------------------------------------------------------
# /users/me/delete — D6 GDPR Article 17
# ---------------------------------------------------------------------------


@router.post(
    "/me/delete",
    response_model=DeleteScheduledResponse,
    status_code=status.HTTP_202_ACCEPTED,
    dependencies=[Depends(get_active_user)],
    summary="Schedule account deletion (GDPR Article 17)",
)
async def delete_me(
    request: Request,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> DeleteScheduledResponse:
    """POST /api/v1/users/me/delete — soft-schedule with a grace period.

    Idempotent: if the user already has a pending deletion the existing
    schedule is returned. This prevents accidental "extension" of the
    grace period via repeated calls.

    Side-effects:

    1. ``deletion_scheduled_at = now() + gdpr_grace_period_days``.
    2. All of the user's active ``user_sessions`` are revoked. The user
       can still log in during the grace period (to call cancel) — the
       gate is on ``deleted_at``, not ``deletion_scheduled_at``.
    3. An ``audit_log`` row records the request.

    Login during the grace period is preserved so the user retains the
    ability to cancel; hard delete itself runs in the daily worker
    cron.
    """

    settings = get_settings()
    grace = settings.gdpr_grace_period_days

    if user.deletion_scheduled_at is not None:
        return DeleteScheduledResponse(
            scheduled_deletion_at=user.deletion_scheduled_at,
            grace_period_days=grace,
        )

    scheduled = _utcnow() + timedelta(days=grace)
    user.deletion_scheduled_at = scheduled

    await db.execute(
        update(UserSession)
        .where(UserSession.user_id == user.id, UserSession.revoked_at.is_(None))
        .values(revoked_at=_utcnow())
    )

    await audit_action(
        db,
        user_id=user.id,
        action="user.deletion_scheduled",
        resource_type="user",
        resource_id=str(user.id),
        request=request,
        details={
            "scheduled_deletion_at": scheduled.isoformat(),
            "grace_period_days": grace,
        },
    )
    await db.commit()

    return DeleteScheduledResponse(
        scheduled_deletion_at=scheduled,
        grace_period_days=grace,
    )


@router.post(
    "/me/delete/cancel",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[Depends(get_active_user)],
    summary="Cancel a pending account deletion",
)
async def cancel_delete_me(
    request: Request,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> Response:
    """POST /api/v1/users/me/delete/cancel — clear a pending schedule.

    Returns 400 if there is no pending deletion. The grace-period
    window itself is the only valid cancel surface — once the worker
    has hard-deleted the user, there is no row to recover.
    """

    if user.deletion_scheduled_at is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No pending deletion to cancel.",
        )

    user.deletion_scheduled_at = None
    await audit_action(
        db,
        user_id=user.id,
        action="user.deletion_cancelled",
        resource_type="user",
        resource_id=str(user.id),
        request=request,
    )
    await db.commit()

    return Response(status_code=status.HTTP_204_NO_CONTENT)
