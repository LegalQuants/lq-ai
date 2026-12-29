"""Word manifest and version handshake.

An admin can render the Office manifest at GET /api/v1/admin/word-addin/manifest.
The public GET /api/v1/word-addin/version check runs before sign-in. The
deployment serves the pane and the main app login on the same origin.

The app authenticates the user in an Office dialog. Under
/api/v1/word-addin/auth, :mod:`app.api.word_auth` handles POST authorize,
exchange, refresh and logout. The pane exchanges a single-use code with PKCE
for scoped Word credentials. Each successful change and its audit event
commit together. Document access pauses at expiry until a protected check
succeeds. Document edit proposals use a separate endpoint.

The packaged template in api/app/data/word_addin_manifest.xml must match
word-addin/manifest.xml. The endpoint tests check byte equality.
"""

from __future__ import annotations

import re
import uuid as _uuid_mod
from importlib import resources
from typing import Annotated

from fastapi import APIRouter, Query, Request, status
from fastapi.responses import Response
from pydantic import BaseModel, Field

from app import __version__ as _api_version
from app.api.dependencies import AdminUser
from app.config import get_settings
from app.errors import LQAIError
from app.security.word import valid_word_origin

admin_router = APIRouter(prefix="/admin/word-addin", tags=["admin"])
"""Admin-only routes (manifest generation). Mounted under the standard
``AdminUser`` gate in :mod:`app.api.__init__`."""

public_router = APIRouter(prefix="/word-addin", tags=["word-addin"])
"""Unauthenticated routes (version handshake). The task pane consults
the version endpoint before the user has signed in, so the gate must
not require an auth token. Mounted without the ``ActiveUser`` dependency
in :mod:`app.api.__init__` (same pattern as ``bootstrap.router``)."""

# Back-compat alias for callers that imported ``router`` directly before
# M3-B8 introduced the split. New code should reference ``admin_router``
# or ``public_router`` explicitly so the auth posture is clear at the
# import site.
router = admin_router


# Default values for manifest tokens. Operators can override per-request
# via query params; the defaults match the project's open-source identity.
DEFAULT_DISPLAY_NAME = "LQ.AI"
DEFAULT_PROVIDER_NAME = "LegalQuants"

# Token names in the manifest XML. Tokens render as ``{{ TOKEN_NAME }}``
# with single spaces; the regex below tolerates extra whitespace inside
# the braces but treats the token name as case-sensitive.
_TOKEN_PATTERN = re.compile(r"\{\{\s*(?P<name>[A-Z_]+)\s*\}\}")


def _load_manifest_template() -> str:
    """Load the bundled Office Add-in manifest template.

    Lives at ``api/app/data/word_addin_manifest.xml``; bundled into the
    api image at COPY time via the Dockerfile. The function is module-
    level (rather than a constant computed at import) so tests can patch
    the resource path if they need to exercise a different template.
    """
    return (
        resources.files("app.data").joinpath("word_addin_manifest.xml").read_text(encoding="utf-8")
    )


def render_manifest(
    *,
    deployment_origin: str,
    display_name: str = DEFAULT_DISPLAY_NAME,
    provider_name: str = DEFAULT_PROVIDER_NAME,
    addin_id: str | None = None,
) -> str:
    """Render the manifest template with the operator's deployment values.

    Pure function: separated from the FastAPI handler so unit tests can
    exercise every token-substitution path without spinning up the app.

    Args:
        deployment_origin: The operator's deployment URL with no trailing
            slash (e.g. ``https://lq.acme.example``). Validation happens
            upstream in the request handler.
        display_name: Branded name surfaced inside Word's ribbon and the
            task pane GetStarted message. Defaults to ``LQ.AI``.
        provider_name: ``ProviderName`` value the manifest surfaces to
            Microsoft 365 Admin Center. Defaults to ``LegalQuants``.
        addin_id: Lowercase hyphenated GUID; freshly generated per
            invocation when omitted so each install is uniquely
            addressable in the M365 catalog.

    Returns:
        Rendered manifest XML.

    Raises:
        ValueError: when the template contains a token that has no
            substitution value supplied by this function (catches
            template drift early).
    """
    if addin_id is None:
        addin_id = str(_uuid_mod.uuid4())

    substitutions = {
        "ADDIN_ID": addin_id,
        "DEPLOYMENT_ORIGIN": deployment_origin.rstrip("/"),
        "DEPLOYMENT_DISPLAY_NAME": display_name,
        "PROVIDER_NAME": provider_name,
    }

    template = _load_manifest_template()

    def _substitute(match: re.Match[str]) -> str:
        name = match.group("name")
        if name not in substitutions:
            raise ValueError(
                f"manifest template references unknown token {name!r}; "
                f"known tokens: {sorted(substitutions)}"
            )
        return substitutions[name]

    return _TOKEN_PATTERN.sub(_substitute, template)


def _resolve_deployment_origin(
    request: Request,
    override: str | None,
) -> str:
    """Resolve the manifest and version URLs independently of the caller's Origin.

    Preference order:
        1. Explicit ``deployment_origin`` query param when provided —
           lets an operator generate a manifest for a different
           deployment from the one serving the admin UI (rare but
           valid when a single ops team manages many deployments).
        2. ``LQ_AI_WORD_ORIGIN``, the public HTTPS address that Word
           sign-in already requires. The release proxy reports plain
           HTTP behind a TLS terminator, and Word refuses HTTP.
        3. Only for an empty setting, ``X-Forwarded-Proto`` and
           ``X-Forwarded-Host`` or ``Host``.
        4. The request URL's scheme + netloc as a final fallback for
           single-process dev setups.
    """
    if override:
        return override.rstrip("/")

    configured = get_settings().lq_ai_word_origin
    if configured:
        if not valid_word_origin(configured):
            raise LQAIError(
                "Invalid LQ_AI_WORD_ORIGIN. Set the exact public HTTPS origin "
                "without a path or trailing slash.",
                http_status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )
        return configured

    scheme = request.headers.get("x-forwarded-proto") or request.url.scheme
    host = request.headers.get("x-forwarded-host") or request.headers.get("host")
    if host:
        return f"{scheme}://{host}".rstrip("/")

    return str(request.base_url).rstrip("/")


@admin_router.get(
    "/manifest",
    response_class=Response,
    summary="Render the Word add-in manifest XML for sideload (M3-B1).",
    responses={
        200: {
            "description": "Rendered Office Add-in XML manifest.",
            "content": {"application/xml": {}},
        },
        403: {"description": "Caller is not an admin user."},
        503: {"description": "Invalid LQ_AI_WORD_ORIGIN and no explicit override."},
    },
)
async def get_manifest(
    request: Request,
    _admin: AdminUser,
    deployment_origin: Annotated[
        str | None,
        Query(
            description=(
                "Override the deployment origin embedded in the manifest. "
                "Defaults to LQ_AI_WORD_ORIGIN. Only an empty setting falls back to "
                "forwarded headers and then the request URL. No trailing slash."
            ),
            examples=["https://lq.acme.example"],
        ),
    ] = None,
    display_name: Annotated[
        str,
        Query(
            description=(
                "Branded name surfaced inside Word's ribbon and the task pane GetStarted message."
            ),
            max_length=64,
        ),
    ] = DEFAULT_DISPLAY_NAME,
    provider_name: Annotated[
        str,
        Query(
            description=(
                "ProviderName value the manifest surfaces to Microsoft 365 "
                "Admin Center; typically the operator org's name."
            ),
            max_length=64,
        ),
    ] = DEFAULT_PROVIDER_NAME,
) -> Response:
    """Render and return the Office Add-in manifest XML for sideload.

    The endpoint is admin-only (``AdminUser`` dep at router level via
    ``api_router``). Returns ``application/xml`` with a
    ``Content-Disposition: attachment`` header so the browser downloads
    the file rather than rendering it as XML in the tab.
    """
    origin = _resolve_deployment_origin(request, deployment_origin)
    rendered = render_manifest(
        deployment_origin=origin,
        display_name=display_name,
        provider_name=provider_name,
    )

    return Response(
        content=rendered,
        media_type="application/xml",
        status_code=status.HTTP_200_OK,
        headers={
            "Content-Disposition": ('attachment; filename="lq-ai-word-addin-manifest.xml"'),
            "Cache-Control": "no-store",
        },
    )


# ---------------------------------------------------------------------------
# M3-B8 — Version handshake. The task pane calls this on mount BEFORE the
# user signs in, so the endpoint is unauthenticated and mounted on the
# ``public_router`` (no ``ActiveUser`` gate).
# ---------------------------------------------------------------------------


# The earliest add-in version that this deployment can talk to. Bump when a
# breaking change (e.g., a new required request field, an API rename) lands
# in the task-pane bundle; bumping forces operators to redistribute the
# manifest before the deployment will accept the older add-in.
ADDIN_MIN_COMPATIBLE_VERSION = "0.3.0"

# Upper bound on add-in versions this deployment recognizes. The default
# accepts every 0.3.x patch so operators don't have to bump the deployment
# for cosmetic add-in fixes; raise to ``0.4.99`` when M4 features ship.
ADDIN_MAX_COMPATIBLE_VERSION = "0.3.99"


class WordAddinVersionResponse(BaseModel):
    """Wire shape for the version handshake (M3-B8)."""

    deployment_version: str = Field(
        description=(
            "LQ.AI deployment version (api package ``__version__``). "
            "Informational — the add-in doesn't use this for "
            "compatibility decisions; it surfaces the value in the "
            "'Update needed' overlay so the user can quote it to "
            "support."
        )
    )
    addin_min_compatible_version: str = Field(
        description=(
            "Lowest add-in version (semver string) this deployment "
            "accepts. The task pane refuses to render features when "
            "its bundled version is lower."
        )
    )
    addin_max_compatible_version: str = Field(
        description=(
            "Highest add-in version this deployment recognizes. Task "
            "pane bundles newer than this should still load (forward "
            "compatibility is best-effort) but the add-in surfaces a "
            "soft warning so the operator knows to update the "
            "deployment."
        )
    )
    taskpane_bundle_url: str = Field(
        description=(
            "Canonical URL of the task-pane bundle's HTML entry point. "
            "Uses LQ_AI_WORD_ORIGIN, falling back to forwarded headers "
            "and then the request URL only when the setting is empty."
        )
    )
    taskpane_bundle_hash: str | None = Field(
        default=None,
        description=(
            "Optional SHA-256 hash of the deployed task-pane bundle "
            "JS. When present, the add-in can verify it loaded the "
            "bundle the deployment expects (catches Office's "
            "occasional stale-cache behavior). M3-B8 ships with this "
            "field nullable; M3-B7 / signing CI populates the value "
            "from the build manifest. Null means 'don't enforce' — "
            "not an error condition."
        ),
    )


@public_router.get(
    "/version",
    response_model=WordAddinVersionResponse,
    responses={503: {"description": "Invalid LQ_AI_WORD_ORIGIN."}},
    summary="Version handshake for the Word add-in task pane (M3-B8).",
    description=(
        "Unauthenticated endpoint the task pane consults on mount. "
        "Returns the deployment's version + the add-in version range "
        "this deployment is compatible with. The task pane compares "
        "its bundled version (baked in by Vite at build time) to "
        "the range; out-of-range bundles surface an 'Update needed' "
        "overlay rather than getting stuck against a breaking-change "
        "API call."
    ),
)
async def get_version(request: Request) -> WordAddinVersionResponse:
    origin = _resolve_deployment_origin(request, override=None)
    return WordAddinVersionResponse(
        deployment_version=_api_version,
        addin_min_compatible_version=ADDIN_MIN_COMPATIBLE_VERSION,
        addin_max_compatible_version=ADDIN_MAX_COMPATIBLE_VERSION,
        taskpane_bundle_url=f"{origin}/word-addin/taskpane.html",
        taskpane_bundle_hash=None,
    )
