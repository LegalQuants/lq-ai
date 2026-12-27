"""Wave D.2 — OpenAPI conformance for the new fields and filters.

These tests assert that the FastAPI-generated OpenAPI document reflects
the Wave D.2 fields and query parameters:

* The ``UserSkillCreate`` request schema (Task 2.4) carries
  ``slash_alias``, ``forked_from``, and ``source_message_id``.
* ``GET /api/v1/projects`` (Task 2.3) accepts ``include_sandbox`` and
  ``only_sandbox`` query parameters.

If the contract drifts (a field is renamed, a
query parameter is dropped), these tests fail before any client code can
hit a 404 / unknown-field / 422 in CI.
"""

from __future__ import annotations

from app.main import app


def test_user_skills_create_accepts_slash_alias() -> None:
    schema = app.openapi()
    body = schema["paths"]["/api/v1/user-skills"]["post"]["requestBody"]
    ref = body["content"]["application/json"]["schema"]["$ref"]
    cls = ref.rsplit("/", 1)[-1]
    props = schema["components"]["schemas"][cls]["properties"]
    assert "slash_alias" in props
    assert "forked_from" in props
    assert "source_message_id" in props


def test_projects_list_accepts_sandbox_filters() -> None:
    schema = app.openapi()
    params = schema["paths"]["/api/v1/projects"]["get"]["parameters"]
    names = {p["name"] for p in params}
    assert "include_sandbox" in names
    assert "only_sandbox" in names
