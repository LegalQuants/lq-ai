"""Check every `/api/v1` operation published in the app's OpenAPI schema.

`IMPLEMENTED_ROUTES` is where an author confirms each new method, including
one on an existing path, which the path list in `test_openapi.py` cannot
see. The test below compares the list with the app in both directions.
Behaviour is tested by each route's own test files.
"""

from __future__ import annotations

from collections.abc import Mapping

import pytest

from app.main import app

# Every method and path registered under /api/v1. Adding or removing a route
# or a method means changing this set in the same PR.
# Format: (METHOD, registered_path).
IMPLEMENTED_ROUTES: set[tuple[str, str]] = {
    # ADR 0035 bounded model demonstration; exercised against real governance storage.
    ("GET", "/api/v1/autonomous/orchestration/chat-runs"),
    ("POST", "/api/v1/autonomous/orchestration/chat-runs"),
    ("GET", "/api/v1/autonomous/orchestration/chat-runs/{root_id}"),
    ("POST", "/api/v1/autonomous/orchestration/chat-runs/{root_id}/halt"),
    # ADR 0038 — governed runs in chat: closing an uncertain run, chat intake
    # and composer reads, and the operator's read of the profile registry.
    ("POST", "/api/v1/autonomous/orchestration/chat-runs/{root_id}/close"),
    ("GET", "/api/v1/chats/{chat_id}/run-profiles"),
    ("GET", "/api/v1/chats/{chat_id}/run-documents"),
    ("POST", "/api/v1/chats/{chat_id}/runs"),
    ("GET", "/api/v1/admin/orchestration/profiles"),
    # ADR 0038 D2, D3: the owner's read of how a run was set up, and the text
    # of an engine prompt file.
    ("GET", "/api/v1/autonomous/orchestration/{root_id}/sessions/{session_id}/trace"),
    ("GET", "/api/v1/autonomous/orchestration/prompts/{family}/{name}"),
    ("GET", "/api/v1/skill-workspaces"),
    ("DELETE", "/api/v1/skill-workspaces/{workspace_id}"),
    ("GET", "/api/v1/skill-workspaces/{workspace_id}/files/{name}"),
    ("GET", "/api/v1/autonomous/orchestration/{root_id}/tree"),
    ("POST", "/api/v1/autonomous/orchestration/{root_id}/approve"),
    ("POST", "/api/v1/autonomous/orchestration/{root_id}/reject"),
    ("POST", "/api/v1/autonomous/orchestration/{root_id}/halt"),
    ("GET", "/api/v1/autonomous/orchestration/{root_id}/files/{session_id}/{name}"),
    # B1 — User model + auth endpoints (backend)
    ("POST", "/api/v1/auth/login"),
    ("POST", "/api/v1/auth/refresh"),
    ("POST", "/api/v1/auth/logout"),
    ("GET", "/api/v1/users/me"),
    # Donna-3 — caller-scoped profile edit (display_name)
    ("PATCH", "/api/v1/users/me"),
    # B2 — first-run admin + forced password change
    ("POST", "/api/v1/auth/change-password"),
    # D5 — MFA enrollment + verification
    ("POST", "/api/v1/auth/mfa/setup"),
    ("POST", "/api/v1/auth/mfa/enable"),
    ("POST", "/api/v1/auth/mfa/verify"),
    ("POST", "/api/v1/auth/mfa/disable"),
    # D6 — GDPR Article 17 + 20 surface
    ("POST", "/api/v1/users/me/export"),
    ("GET", "/api/v1/users/me/export/{job_id}"),
    ("POST", "/api/v1/users/me/delete"),
    ("POST", "/api/v1/users/me/delete/cancel"),
    # D4-coverage — gateway-facing internal Organization Profile endpoint
    # (X-LQ-AI-Gateway-Key auth, returns Skill-shaped JSON for the
    # gateway's prompt-assembly path).
    ("GET", "/api/v1/internal/organization-profile"),
    # B5 + C3 — backend chats + messages with persistence; SSE streaming.
    ("POST", "/api/v1/chats"),
    ("GET", "/api/v1/chats"),
    ("GET", "/api/v1/chats/{chat_id}"),
    ("PATCH", "/api/v1/chats/{chat_id}"),
    ("DELETE", "/api/v1/chats/{chat_id}"),
    ("GET", "/api/v1/chats/{chat_id}/messages"),
    ("POST", "/api/v1/chats/{chat_id}/messages"),
    ("GET", "/api/v1/chats/{chat_id}/messages/{message_id}/citations"),
    ("GET", "/api/v1/chats/{chat_id}/messages/{message_id}/sources"),
    ("GET", "/api/v1/chats/{chat_id}/ledger"),
    # C1 — Skill Service: filesystem loading
    ("GET", "/api/v1/skills"),
    ("GET", "/api/v1/skills/{skill_name}"),
    # D8 — fork built-in into user scope (replaces the C1-era 501 stub)
    ("POST", "/api/v1/skills/{skill_name}/fork"),
    # D8 — user-skills CRUD per ADR 0012
    ("GET", "/api/v1/user-skills"),
    ("POST", "/api/v1/user-skills"),
    ("GET", "/api/v1/user-skills/{skill_id}"),
    ("PATCH", "/api/v1/user-skills/{skill_id}"),
    ("DELETE", "/api/v1/user-skills/{skill_id}"),
    # D8.1a — teams (admin CRUD + read-only user-facing routes)
    ("GET", "/api/v1/teams"),
    ("GET", "/api/v1/teams/{team_id}"),
    ("GET", "/api/v1/admin/teams"),
    ("POST", "/api/v1/admin/teams"),
    ("GET", "/api/v1/admin/teams/{team_id}"),
    ("PATCH", "/api/v1/admin/teams/{team_id}"),
    ("DELETE", "/api/v1/admin/teams/{team_id}"),
    ("POST", "/api/v1/admin/teams/{team_id}/members"),
    ("PATCH", "/api/v1/admin/teams/{team_id}/members/{user_id}"),
    ("DELETE", "/api/v1/admin/teams/{team_id}/members/{user_id}"),
    # C2 — gateway-facing internal skills endpoint (X-LQ-AI-Gateway-Key auth)
    ("GET", "/api/v1/internal/skills/{skill_name}"),
    # C4 — file upload + storage
    ("POST", "/api/v1/files"),
    ("GET", "/api/v1/files/{file_id}"),
    ("GET", "/api/v1/files/{file_id}/content"),
    ("DELETE", "/api/v1/files/{file_id}"),
    # C7 — Project service
    ("POST", "/api/v1/projects"),
    ("GET", "/api/v1/projects"),
    ("GET", "/api/v1/projects/{project_id}"),
    ("PATCH", "/api/v1/projects/{project_id}"),
    ("DELETE", "/api/v1/projects/{project_id}"),
    ("POST", "/api/v1/projects/{project_id}/files"),
    ("DELETE", "/api/v1/projects/{project_id}/files/{file_id}"),
    ("POST", "/api/v1/projects/{project_id}/skills"),
    ("DELETE", "/api/v1/projects/{project_id}/skills/{skill_name}"),
    # Wave D.1 T3 — matter <-> KB attach/detach
    ("POST", "/api/v1/projects/{project_id}/knowledge-bases"),
    ("DELETE", "/api/v1/projects/{project_id}/knowledge-bases/{kb_id}"),
    # Wave D.1 T4 — admin tier-floor override re-run
    ("POST", "/api/v1/inference/override-tier-floor"),
    # Wave D.1 T5 — chat receipts (replay-at-read event log)
    ("GET", "/api/v1/chats/{chat_id}/receipts"),
    # Wave D.1 T6 — chat receipts JSONL export
    ("GET", "/api/v1/chats/{chat_id}/receipts/export.jsonl"),
    # D0 — Model availability (proxy to gateway /v1/models)
    ("GET", "/api/v1/models"),
    # M3-0.1 / DE-283 — unauthenticated fresh-install state probe
    ("GET", "/api/v1/admin/bootstrap-status"),
    # D0.5 — Admin alias CRUD proxy
    ("GET", "/api/v1/admin/aliases"),
    ("GET", "/api/v1/admin/aliases/{name}"),
    ("POST", "/api/v1/admin/aliases"),
    ("PATCH", "/api/v1/admin/aliases/{name}"),
    ("DELETE", "/api/v1/admin/aliases/{name}"),
    # Donna #7 — runtime provider-key (BYOK) admin proxy
    ("GET", "/api/v1/admin/provider-keys"),
    ("POST", "/api/v1/admin/provider-keys"),
    ("PATCH", "/api/v1/admin/provider-keys/{provider}"),
    ("DELETE", "/api/v1/admin/provider-keys/{provider}"),
    # Donna #3 — runtime tool/authority-provider admin proxy
    ("GET", "/api/v1/admin/tool-providers"),
    ("POST", "/api/v1/admin/tool-providers"),
    ("PATCH", "/api/v1/admin/tool-providers/{provider_type}"),
    ("DELETE", "/api/v1/admin/tool-providers/{provider_type}"),
    ("GET", "/api/v1/admin/config"),
    # 3.8 / DE-263 — admin community-skill installer (ADR 0041)
    ("GET", "/api/v1/admin/community-skills"),
    ("GET", "/api/v1/admin/community-skills/{slug}"),
    ("POST", "/api/v1/admin/community-skills/{slug}/install"),
    # D3 — admin audit-log read endpoint
    ("GET", "/api/v1/admin/audit-log"),
    # M3-0.3 / DE-276 — admin ingest-health aggregate
    ("GET", "/api/v1/admin/ingest-health"),
    # M3-A2 — Playbook executor surface
    ("POST", "/api/v1/playbooks/{playbook_id}/execute"),
    ("GET", "/api/v1/playbook-executions/{execution_id}"),
    # M3-A4 — Playbook list + detail
    ("GET", "/api/v1/playbooks"),
    ("GET", "/api/v1/playbooks/{playbook_id}"),
    # M3-A6 — Playbook CRUD (Phase 2) + Easy Playbook wizard (Phase 5)
    ("POST", "/api/v1/playbooks"),
    ("PATCH", "/api/v1/playbooks/{playbook_id}"),
    ("DELETE", "/api/v1/playbooks/{playbook_id}"),
    ("POST", "/api/v1/playbooks/easy"),
    ("GET", "/api/v1/playbooks/easy/{generation_id}"),
    # M3-C2 — Tabular / Multi-Document Review surface (PRD §3.14).
    # Six method-tuples across five unique paths (cancel is a
    # sub-resource of /executions/{id}).
    ("POST", "/api/v1/tabular/preview-cost"),
    ("POST", "/api/v1/tabular/execute"),
    ("GET", "/api/v1/tabular/executions"),
    ("GET", "/api/v1/tabular/executions/{execution_id}"),
    ("DELETE", "/api/v1/tabular/executions/{execution_id}"),
    ("POST", "/api/v1/tabular/executions/{execution_id}/cancel"),
    # M3-C4a — XLSX/CSV export.
    ("GET", "/api/v1/tabular/executions/{execution_id}/export"),
    # DE-304 / ADR 0040 — bulk operations (preview + create).
    ("POST", "/api/v1/tabular/executions/{execution_id}/bulk-ops/preview-cost"),
    ("POST", "/api/v1/tabular/executions/{execution_id}/bulk-ops"),
    ("GET", "/api/v1/tabular/bulk-ops"),
    ("GET", "/api/v1/tabular/bulk-ops/{bulk_op_id}"),
    # M3-B1 — Word add-in admin manifest generation
    ("GET", "/api/v1/admin/word-addin/manifest"),
    # M3-B8 — Word add-in version handshake (unauthenticated)
    ("GET", "/api/v1/word-addin/version"),
    # #827 increment 2 — Word add-in document-edits proposal
    ("POST", "/api/v1/word-addin/document-edits"),
    ("POST", "/api/v1/word-addin/auth/authorize"),
    ("POST", "/api/v1/word-addin/auth/exchange"),
    ("POST", "/api/v1/word-addin/auth/refresh"),
    ("POST", "/api/v1/word-addin/auth/logout"),
    # M3-D1 — slack-bridge persistence surface (bridge-token bearer auth)
    ("POST", "/api/v1/integrations/slack/workspaces"),
    # M3-D3 — teams-bridge persistence surface (bridge-token bearer auth)
    ("POST", "/api/v1/integrations/teams/tenants"),
    # M3-D4 — admin intake-bridges surface
    ("GET", "/api/v1/admin/intake-bridges"),
    ("DELETE", "/api/v1/admin/intake-bridges/slack/{workspace_id}"),
    ("DELETE", "/api/v1/admin/intake-bridges/teams/{tenant_id}"),
    # D4 — Organization Profile singleton
    ("GET", "/api/v1/organization-profile"),
    ("PUT", "/api/v1/organization-profile"),
    ("GET", "/api/v1/organization-profile/raw"),
    # D7 — Saved Prompts CRUD
    ("GET", "/api/v1/saved-prompts"),
    ("POST", "/api/v1/saved-prompts"),
    ("GET", "/api/v1/saved-prompts/{prompt_id}"),
    ("PATCH", "/api/v1/saved-prompts/{prompt_id}"),
    ("DELETE", "/api/v1/saved-prompts/{prompt_id}"),
    # C6 — Knowledge bases
    ("POST", "/api/v1/knowledge-bases"),
    ("GET", "/api/v1/knowledge-bases"),
    ("GET", "/api/v1/knowledge-bases/{kb_id}"),
    ("PATCH", "/api/v1/knowledge-bases/{kb_id}"),
    ("DELETE", "/api/v1/knowledge-bases/{kb_id}"),
    ("POST", "/api/v1/knowledge-bases/{kb_id}/files"),
    ("DELETE", "/api/v1/knowledge-bases/{kb_id}/files/{file_id}"),
    ("POST", "/api/v1/knowledge-bases/{kb_id}/query"),
    # Wave A — Enhance Prompt (PRD §3.2)
    ("POST", "/api/v1/enhance-prompt"),
    ("PATCH", "/api/v1/enhance-prompt/{interaction_id}"),
    # Wave A — skill inspection (PRD §3.4)
    ("GET", "/api/v1/skills/{skill_name}/contents"),
    ("GET", "/api/v1/skills/{skill_name}/inputs"),
    # Wave A — user preferences (reasoning_visibility per PRD §3.2)
    ("GET", "/api/v1/users/me/preferences"),
    ("PATCH", "/api/v1/users/me/preferences"),
    # Wave B — tier inquiry (PRD §3.13)
    ("GET", "/api/v1/inference/current-tier"),
    ("GET", "/api/v1/inference/tier-config"),
    # Wave B — admin tier-policy (replaces D1 stubs)
    ("GET", "/api/v1/admin/tier-policy"),
    ("PATCH", "/api/v1/admin/tier-policy"),
    # Wave B — admin/usage cost dashboard (PRD §5.5)
    ("GET", "/api/v1/admin/usage"),
    # Wave B — chats search (PRD §1.7 acceptance criterion)
    ("GET", "/api/v1/chats/search"),
    # Wave C — RBAC role updates (PRD §5.2)
    ("PATCH", "/api/v1/admin/users/{user_id}/role"),
    # Wave B v2 — admin user list for DevRoleManagementCard (PRD §5.2)
    ("GET", "/api/v1/admin/users"),
    # User provisioning — create a user + reset a user's password (admin-only)
    ("POST", "/api/v1/admin/users"),
    ("POST", "/api/v1/admin/users/{user_id}/reset-password"),
    # People-picker directory (id/email/display_name only)
    ("GET", "/api/v1/users/directory"),
    ("GET", "/api/v1/admin/matters"),
    ("GET", "/api/v1/admin/matters/{project_id}/members"),
    ("PATCH", "/api/v1/admin/matters/{project_id}/policy"),
    ("POST", "/api/v1/admin/matters/{project_id}/transfer"),
    # Matter membership — the roster surface over project_members (0067)
    ("GET", "/api/v1/projects/{project_id}/members"),
    ("POST", "/api/v1/projects/{project_id}/members"),
    ("PATCH", "/api/v1/projects/{project_id}/members/{user_id}"),
    ("DELETE", "/api/v1/projects/{project_id}/members/{user_id}"),
    ("GET", "/api/v1/projects/{project_id}/access"),
    # Wave D.2 — sandbox ensure, skills autocomplete, user-skill versions, KB files
    ("POST", "/api/v1/projects/sandbox/ensure"),
    ("GET", "/api/v1/skills/autocomplete"),
    ("GET", "/api/v1/user-skills/{skill_id}/versions"),
    ("GET", "/api/v1/knowledge-bases/{kb_id}/files"),
    # M4 — Autonomous Layer (opt-in) + Phase-1 run-now. Fully implemented;
    # each has dedicated coverage under tests/autonomous/, so they must be
    # excluded from this 501-scaffold sweep.
    ("GET", "/api/v1/autonomous/memory"),
    ("DELETE", "/api/v1/autonomous/memory/{memory_id}"),
    ("POST", "/api/v1/autonomous/memory/{memory_id}/dismiss"),
    ("POST", "/api/v1/autonomous/memory/{memory_id}/keep"),
    ("GET", "/api/v1/autonomous/notifications"),
    ("POST", "/api/v1/autonomous/notifications/{notification_id}/read"),
    ("GET", "/api/v1/autonomous/precedents"),
    ("POST", "/api/v1/autonomous/precedents/{precedent_id}/dismiss"),
    ("POST", "/api/v1/autonomous/precedents/{precedent_id}/promote"),
    ("GET", "/api/v1/autonomous/project-context-proposals"),
    ("POST", "/api/v1/autonomous/project-context-proposals/{proposal_id}/accept"),
    ("POST", "/api/v1/autonomous/project-context-proposals/{proposal_id}/reject"),
    ("POST", "/api/v1/autonomous/run-now"),
    ("GET", "/api/v1/autonomous/schedules"),
    ("POST", "/api/v1/autonomous/schedules"),
    ("DELETE", "/api/v1/autonomous/schedules/{schedule_id}"),
    ("PATCH", "/api/v1/autonomous/schedules/{schedule_id}"),
    ("GET", "/api/v1/autonomous/sessions"),
    ("GET", "/api/v1/autonomous/sessions/{session_id}"),
    ("GET", "/api/v1/autonomous/sessions/{session_id}/artifacts"),
    ("GET", "/api/v1/autonomous/sessions/{session_id}/findings"),
    ("GET", "/api/v1/autonomous/sessions/{session_id}/ledger"),
    ("POST", "/api/v1/autonomous/sessions/{session_id}/halt"),
    ("GET", "/api/v1/autonomous/watches"),
    ("POST", "/api/v1/autonomous/watches"),
    ("DELETE", "/api/v1/autonomous/watches/{watch_id}"),
    ("PATCH", "/api/v1/autonomous/watches/{watch_id}"),
    # WS3b — case-law research surface
    ("GET", "/api/v1/research/capabilities"),
    ("POST", "/api/v1/research/verify-citations"),
    ("POST", "/api/v1/research/search"),
    ("GET", "/api/v1/research/clusters/{cluster_id}"),
    ("GET", "/api/v1/research/opinions/{opinion_id}"),
    ("POST", "/api/v1/research/find-in-case"),
    # WS-E PR1a — content-authority source registry
    ("GET", "/api/v1/research/sources"),
    # WS2/PR4b — MCP registry admin surface
    ("GET", "/api/v1/admin/mcp"),
    ("POST", "/api/v1/admin/mcp/{server}/refresh"),
    ("PATCH", "/api/v1/admin/mcp/{server}/tools/{tool}"),
    # PR4c — per-user MCP OAuth surface
    ("GET", "/api/v1/mcp/oauth/{server}/authorize"),
    ("GET", "/api/v1/mcp/oauth/{server}/callback"),
    ("GET", "/api/v1/mcp/oauth/{server}/status"),
    ("DELETE", "/api/v1/mcp/oauth/{server}"),
    # PR4d Ask 1 — per-user OAuth connections list
    ("GET", "/api/v1/mcp/oauth"),
    # PR5b Task 7 — resume pending tool call
    ("POST", "/api/v1/chats/{chat_id}/tool-calls/{pending_call_id}"),
}


_HTTP_METHODS = {"GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "TRACE"}


def _assert_routes_match(
    paths: Mapping[str, Mapping[str, object]], inventory: set[tuple[str, str]]
) -> None:
    registered = {
        (method.upper(), path)
        for path, item in paths.items()
        if path.startswith("/api/v1")
        for method in item
        if method.upper() in _HTTP_METHODS
    }
    assert registered == inventory, (
        "IMPLEMENTED_ROUTES does not match the app. "
        f"Missing from the list: {sorted(registered - inventory)}. "
        f"Extra in the list: {sorted(inventory - registered)}."
    )


@pytest.mark.unit
def test_implemented_routes_match_the_app() -> None:
    """`IMPLEMENTED_ROUTES` and the app's `/api/v1` operations are the same set.

    The routes are read from the generated OpenAPI schema rather than
    `app.routes`. FastAPI 0.139 builds included-router routes lazily (the
    thread-safe router refactor in 0.139.2), so `app.routes` holds only the
    routes added directly to the app (`/openapi.json`, `/docs`, `/metrics`
    and friends), while the included routers' paths are reachable through
    `app.openapi()`. Enumerating `app.routes` silently returned an empty list
    under 0.139: a vacuous pass. `app.openapi()` is public API, so it does not
    depend on FastAPI's internal build timing. The only route excluded from
    the schema is `/metrics`, which is not under /api/v1.
    """
    _assert_routes_match(app.openapi()["paths"], IMPLEMENTED_ROUTES)


@pytest.mark.unit
def test_inventory_detects_method_drift_on_an_existing_path() -> None:
    """Exercise operations absent from today's app alongside path-level metadata."""
    path = "/api/v1/example"
    item: dict[str, object] = {
        "get": {},
        "head": {},
        "options": {},
        "trace": {},
        "parameters": [],
        "summary": "Example",
        "x-extension": {},
    }
    listed = {("GET", path), ("HEAD", path), ("OPTIONS", path), ("TRACE", path)}
    _assert_routes_match({path: item}, listed)
    with pytest.raises(AssertionError, match=r"Missing from the list: .*HEAD"):
        _assert_routes_match({path: item}, listed - {("HEAD", path)})
    with pytest.raises(AssertionError, match=r"Extra in the list: .*POST"):
        _assert_routes_match({path: item}, listed | {("POST", path)})
