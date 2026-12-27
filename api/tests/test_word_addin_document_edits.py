"""Tests for ``POST /api/v1/word-addin/document-edits`` (#827 increment 2).

The gateway is mocked, so these tests drive the model's tool call directly.

Covers:

* The prompt: rules first, earlier turns, then the document, selection and instruction.
* Strict reading of the forced tool call: malformed output, duplicate members,
  ``NaN``, and arguments too long for the gateway to restore are refused.
* Per-operation validation: missing fields, unknown ids, list references and
  selections. A failing operation goes into ``errors`` by position.
* The endpoint: the gateway request (forced tool, restore flag, skills), the
  document-input binding, the size bound, provider failure and policy refusal
  passed through, and the audit row.
"""

from __future__ import annotations

import json
import uuid
from collections.abc import AsyncIterator, Callable
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.word_addin_edits import (
    DOCUMENT_INPUT_VALUE,
    EMIT_TOOL_NAME,
    MAX_REQUEST_CHARS,
    MAX_RESTORABLE_ARGUMENT_CHARS,
    SYSTEM_PROMPT,
    DocumentEditsCreate,
    DocumentEditsResponse,
    build_messages,
    read_proposal,
    read_tool_arguments,
)
from app.clients.gateway import GatewayClient, get_gateway_client
from app.db.session import get_db
from app.errors import (
    GatewayInvalidResponse,
    ProviderUnavailable,
    SkillInputMissing,
    TierBelowMinimum,
)
from app.main import app
from app.models import User
from app.models.audit import AuditLog
from app.schemas.gateway import (
    ChatCompletionChoice,
    ChatCompletionMessage,
    ChatCompletionResponse,
    ChatCompletionUsage,
)
from app.security import create_access_token, hash_password
from app.skills import load_registry
from app.skills.registry import MutableSkillRegistry

URL = "/api/v1/word-addin/document-edits"

DOCUMENT: dict[str, Any] = {
    "blocks": [
        {"id": "a1", "text": "6. Termination", "ref": "§6"},
        {"id": "b2", "text": "Either party may terminate on 30 days' notice.", "ref": "§6.a"},
        {"id": "c3", "text": "Fee", "cell": {"table": 0, "row": 1, "cell": 0}},
    ],
    "comments": [
        {"id": "4", "paragraph": "b2", "quote": "30 days'", "text": "Client wants 60."},
    ],
}


def _body(**overrides: Any) -> DocumentEditsCreate:
    return DocumentEditsCreate.model_validate(
        {"instruction": "Make it 60 days.", "document": DOCUMENT, **overrides}
    )


def _response(
    arguments: str | None,
    *,
    name: str = EMIT_TOOL_NAME,
    second_name: str | None = None,
    anonymized: bool | None = None,
) -> ChatCompletionResponse:
    tool_calls = None
    if arguments is not None:
        names = [name] if second_name is None else [name, second_name]
        tool_calls = [
            {
                "id": f"call_{index}",
                "type": "function",
                "function": {"name": tool_name, "arguments": arguments},
            }
            for index, tool_name in enumerate(names, start=1)
        ]
    return ChatCompletionResponse(
        id="cmpl_test",
        created=0,
        model="claude-sonnet-4-6",
        choices=[
            ChatCompletionChoice(
                index=0,
                message=ChatCompletionMessage(
                    role="assistant", content=None, tool_calls=tool_calls
                ),
                finish_reason="tool_calls",
            )
        ],
        usage=ChatCompletionUsage(prompt_tokens=10, completion_tokens=5, total_tokens=15),
        routed_inference_tier=3,
        routed_provider="anthropic-prod",
        anonymization_applied=anonymized,
    )


def _arguments(operations: list[Any], **extra: Any) -> str:
    return json.dumps(
        {"response": "Changed the notice period.", "reason": "60 days.", "operations": operations}
        | extra
    )


REPLACE = {"kind": "replace", "paragraph": "b2", "find": "30", "replace": "60"}


# ---------------------------------------------------------------------------
# The shared examples (tests/fixtures/word_addin_document_edits/), which the
# add-in's tests read with its own types
# ---------------------------------------------------------------------------

EXAMPLES = Path(__file__).resolve().parents[2] / "tests" / "fixtures" / "word_addin_document_edits"


def test_the_shared_examples_match_the_backend_models() -> None:
    request = DocumentEditsCreate.model_validate_json((EXAMPLES / "request.json").read_text())
    response = DocumentEditsResponse.model_validate_json((EXAMPLES / "response.json").read_text())
    arguments = {
        "response": response.content,
        "reason": response.proposal.reason,
        "operations": [op.model_dump(exclude_none=True) for op in response.proposal.operations],
    }
    proposal, errors = read_proposal(arguments, request)
    assert errors == []
    assert proposal == response.proposal


# ---------------------------------------------------------------------------
# The prompt
# ---------------------------------------------------------------------------


def test_messages_put_the_rules_first_and_the_document_with_the_instruction() -> None:
    body = _body(
        selection={"id": "s1", "kind": "text", "paragraph": "b2", "find": "30", "occurrence": 1},
        history=[
            {"role": "user", "text": "Tighten §6."},
            {
                "role": "assistant",
                "text": "Proposed one edit.",
                "edits": [
                    {
                        "operation": {"kind": "rewrite", "paragraph": "a1", "text": "6. End"},
                        "outcome": "rejected",
                    }
                ],
            },
        ],
    )
    messages = build_messages(body)

    assert [m.role for m in messages] == ["system", "user", "assistant", "user"]
    assert messages[0].content == SYSTEM_PROMPT
    assert messages[1].content == "Tighten §6."
    assert '"outcome": "rejected"' in str(messages[2].content)
    last = str(messages[3].content)
    document = json.loads(last.split("<document>\n")[1].split("\n</document>")[0])
    assert document["blocks"][2]["cell"] == {"table": 0, "row": 1, "cell": 0}
    assert document["comments"][0] == {
        "id": "4",
        "paragraph": "b2",
        "quote": "30 days'",
        "text": "Client wants 60.",
    }
    assert '<context kind="selection" id="s1" paragraph="b2" occurrence="1">30</context>' in last
    assert last.endswith("<instruction>\nMake it 60 days.\n</instruction>")


# ---------------------------------------------------------------------------
# Reading the tool call
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("response", "reason"),
    [
        (_response(None), f"no {EMIT_TOOL_NAME} call"),
        (_response(_arguments([]), name="other_tool"), f"no {EMIT_TOOL_NAME} call"),
        (_response("not json"), "arguments are not strict JSON"),
        (_response('{"response": "a", "response": "b", "operations": []}'), "appears twice"),
        (_response('{"response": "a", "operations": [], "n": NaN}'), "NaN is not JSON"),
        (_response("[]"), "arguments are not an object"),
        (_response('{"response": 1, "operations": []}'), "response is not a string"),
        (_response('{"response": "a", "operations": []}'), "reason is not a string"),
        (_response(_arguments([], reason=None)), "reason is not a string"),
        (_response(_arguments([]), second_name=EMIT_TOOL_NAME), "multiple tool calls"),
        (_response(_arguments([]), second_name="other_tool"), "multiple tool calls"),
        (
            _response('{"response": "a", "reason": "", "operations": {}}'),
            "operations is not a list",
        ),
    ],
)
def test_malformed_tool_calls_are_refused(response: ChatCompletionResponse, reason: str) -> None:
    with pytest.raises(GatewayInvalidResponse) as caught:
        read_tool_arguments(response)
    assert reason in caught.value.details["reason"]


def test_an_empty_reason_is_valid_for_no_edits() -> None:
    assert read_tool_arguments(_response(_arguments([], reason="")))["reason"] == ""


def test_arguments_too_long_to_restore_are_refused_only_when_pseudonymized() -> None:
    long = _arguments([], response="x" * MAX_RESTORABLE_ARGUMENT_CHARS)
    with pytest.raises(GatewayInvalidResponse) as caught:
        read_tool_arguments(_response(long, anonymized=True))
    assert "too long to restore" in caught.value.details["reason"]
    assert read_tool_arguments(_response(long, anonymized=False))["operations"] == []


# ---------------------------------------------------------------------------
# Per-operation validation
# ---------------------------------------------------------------------------


def _read(operations: list[Any], **body: Any) -> tuple[list[dict[str, Any]], list[Any]]:
    arguments = json.loads(_arguments(operations))
    proposal, errors = read_proposal(arguments, _body(**body))
    return (
        [op.model_dump(exclude_none=True) for op in proposal.operations],
        [(e.operation, e.message) for e in errors],
    )


def test_valid_operations_pass_through_as_written() -> None:
    operations = [
        REPLACE,
        {"kind": "rewrite", "ref": "§ 6.A.", "text": "Either party may end it."},
        {"kind": "insertParagraph", "after": "start", "text": "Preamble"},
        {"kind": "deleteParagraph", "paragraph": "c3"},
    ]
    kept, errors = _read(operations)
    assert kept == operations
    assert errors == []


@pytest.mark.parametrize(
    ("operation", "message"),
    [
        ({"kind": "replace", "paragraph": "b2", "replace": "60"}, 'needs "find"'),
        ({"kind": "replace", "paragraph": "b2", "find": "30"}, 'needs "replace"'),
        ({"kind": "rewrite", "paragraph": "b2"}, 'needs "text"'),
        ({"kind": "deleteParagraph"}, 'needs "paragraph"'),
        ({"kind": "insertParagraph", "text": "x"}, 'needs "after"'),
        ({"kind": "rewrite", "paragraph": "zz", "text": "x"}, 'no paragraph "zz"'),
        ({"kind": "insertParagraph", "after": "zz", "text": "x"}, 'no paragraph "zz"'),
        ({"kind": "rewrite", "ref": "§9", "text": "x"}, 'No paragraph is numbered "§9"'),
        ({"kind": "rewrite", "selection": "s9", "text": "x"}, 'no selection "s9"'),
        ({"kind": "merge", "paragraph": "b2"}, "kind"),
        ({"kind": "replace", **REPLACE, "occurrence": 0}, "occurrence"),
        ({**REPLACE, "colour": "red"}, "colour"),
        ("not an object", "operation"),
    ],
)
def test_an_invalid_operation_is_reported_by_position(operation: Any, message: str) -> None:
    kept, errors = _read([REPLACE, operation])
    assert kept == [REPLACE]
    assert len(errors) == 1
    assert errors[0][0] == 1
    assert message in errors[0][1]


def test_conflicting_selectors_are_reported_at_their_original_positions() -> None:
    request = json.loads((EXAMPLES / "request.json").read_text())
    cases = json.loads((EXAMPLES / "selectors.json").read_text())
    first, last = cases["agreeing"]
    operations = [first, *cases["conflicting"], last]
    kept, errors = _read(operations, **request)
    assert kept == [first, last]
    assert [index for index, _ in errors] == list(range(1, len(operations) - 1))
    assert all("conflict" in message for _, message in errors)


def test_an_ambiguous_reference_is_refused() -> None:
    document = {
        "blocks": [
            {"id": "a1", "text": "One", "ref": "1"},
            {"id": "b2", "text": "Also one", "ref": "1."},
        ]
    }
    kept, errors = _read([{"kind": "deleteParagraph", "ref": "1"}], document=document)
    assert kept == []
    assert errors == [(0, '"1" matches paragraphs a1, b2; name one by id.')]


def test_selections_stand_in_for_the_paragraph_and_text() -> None:
    text = {"id": "s1", "kind": "text", "paragraph": "b2", "find": "30", "occurrence": 1}
    kept, errors = _read([{"kind": "replace", "selection": "s1", "replace": "60"}], selection=text)
    assert errors == []
    assert kept == [{"kind": "replace", "selection": "s1", "replace": "60"}]

    span = {"id": "s2", "kind": "paragraphs", "first": "a1", "last": "b2"}
    kept, errors = _read([{"kind": "deleteParagraph", "selection": "s2"}], selection=span)
    assert kept == []
    assert "covers whole paragraphs" in errors[0][1]


# ---------------------------------------------------------------------------
# The endpoint
# ---------------------------------------------------------------------------


def _override_get_db(db_session: AsyncSession) -> Callable[[], AsyncIterator[AsyncSession]]:
    async def _override() -> AsyncIterator[AsyncSession]:
        yield db_session

    return _override


@pytest_asyncio.fixture
async def caller(db_session: AsyncSession) -> User:
    user = User(
        email=f"word-edits-{uuid.uuid4().hex[:8]}@example.com",
        display_name="Word Edits Test",
        hashed_password=hash_password("correct-horse-battery-staple"),
        is_admin=False,
        mfa_enabled=False,
        must_change_password=False,
    )
    db_session.add(user)
    await db_session.flush()
    return user


def _bearer(user: User) -> dict[str, str]:
    token = create_access_token(user.id, user.email, is_admin=user.is_admin)
    return {"Authorization": f"Bearer {token}"}


SKILL = """---
name: contract-review-test
description: A synthetic skill with a document input; not for production use.
lq_ai:
  title: Contract Review Test
  version: 1.0.0
  author: LQ.AI tests
  inputs:
    required:
      - name: contract
        type: document
        description: The contract to review.
      - name: party
        type: text
        description: Which side we act for.
---

# Contract Review Test

Synthetic. No legal substance.
"""


@pytest.fixture
def skills_dir(tmp_path: Path) -> Path:
    folder = tmp_path / "contract-review-test"
    folder.mkdir()
    (folder / "SKILL.md").write_text(SKILL)
    return tmp_path


def _client(db_session: AsyncSession, gateway: AsyncMock, skills: Path) -> AsyncClient:
    app.dependency_overrides[get_db] = _override_get_db(db_session)
    app.dependency_overrides[get_gateway_client] = lambda: gateway
    app.state.skill_registry = MutableSkillRegistry(load_registry(skills))
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://test")


@pytest.fixture(autouse=True)
def _cleanup() -> Any:
    yield
    app.dependency_overrides.pop(get_db, None)
    app.dependency_overrides.pop(get_gateway_client, None)


def _gateway(
    response: ChatCompletionResponse | None = None, error: Exception | None = None
) -> AsyncMock:
    gateway = AsyncMock(spec=GatewayClient)
    if error is not None:
        gateway.chat_completion.side_effect = error
    else:
        gateway.chat_completion.return_value = response
    return gateway


@pytest.mark.integration
async def test_proposes_edits_through_the_forced_tool_and_audits_the_counts(
    db_session: AsyncSession, caller: User, skills_dir: Path
) -> None:
    gateway = _gateway(_response(_arguments([REPLACE, {"kind": "rewrite", "paragraph": "zz"}])))
    async with _client(db_session, gateway, skills_dir) as client:
        resp = await client.post(
            URL,
            headers=_bearer(caller),
            json={
                "instruction": "Make it 60 days.",
                "document": DOCUMENT,
                "skills": ["contract-review-test"],
                "skillInputs": {"contract-review-test": {"party": "Customer"}},
            },
        )

    assert resp.status_code == 200, resp.text
    assert resp.json() == {
        "content": "Changed the notice period.",
        "proposal": {"reason": "60 days.", "operations": [REPLACE]},
        "errors": [{"operation": 1, "message": 'There is no paragraph "zz" in the document.'}],
    }

    sent = gateway.chat_completion.call_args.args[0]
    assert sent.model == "smart"
    assert sent.stream is False
    assert sent.tools[0]["function"]["name"] == EMIT_TOOL_NAME
    assert sent.tool_choice == {"type": "function", "function": {"name": EMIT_TOOL_NAME}}
    assert sent.lq_ai_restore_tool_arguments is True
    assert sent.lq_ai_user_id == str(caller.id)
    assert sent.lq_ai_skills == ["contract-review-test"]
    assert sent.lq_ai_skill_inputs == {
        "contract-review-test": {"party": "Customer", "contract": DOCUMENT_INPUT_VALUE}
    }

    rows = (
        (
            await db_session.execute(
                select(AuditLog).where(
                    AuditLog.user_id == caller.id,
                    AuditLog.action == "word_addin.document_edits_proposed",
                )
            )
        )
        .scalars()
        .all()
    )
    assert len(rows) == 1
    details = rows[0].details
    assert details is not None
    assert details["operation_count"] == 1
    assert details["error_count"] == 1
    assert details["skills"] == ["contract-review-test"]
    assert "Either party" not in json.dumps(details)


@pytest.mark.integration
async def test_a_document_input_the_user_filled_in_is_kept(
    db_session: AsyncSession, caller: User, skills_dir: Path
) -> None:
    gateway = _gateway(_response(_arguments([])))
    async with _client(db_session, gateway, skills_dir) as client:
        resp = await client.post(
            URL,
            headers=_bearer(caller),
            json={
                "instruction": "Review it.",
                "document": DOCUMENT,
                "skills": ["contract-review-test"],
                "skillInputs": {"contract-review-test": {"contract": "Only §6.", "party": "Us"}},
            },
        )
    assert resp.status_code == 200, resp.text
    sent = gateway.chat_completion.call_args.args[0]
    assert sent.lq_ai_skill_inputs["contract-review-test"]["contract"] == "Only §6."


@pytest.mark.integration
@pytest.mark.parametrize(
    "response",
    [
        _response("{not json"),
        _response('{"response": "a", "operations": []}'),
        _response(_arguments([REPLACE]), second_name=EMIT_TOOL_NAME),
        _response(_arguments([REPLACE]), second_name="other_tool"),
    ],
)
async def test_malformed_model_output_is_a_502_and_is_not_audited(
    db_session: AsyncSession, caller: User, skills_dir: Path, response: ChatCompletionResponse
) -> None:
    gateway = _gateway(response)
    async with _client(db_session, gateway, skills_dir) as client:
        resp = await client.post(
            URL, headers=_bearer(caller), json={"instruction": "x", "document": DOCUMENT}
        )
    assert resp.status_code == 502, resp.text
    rows = (
        (await db_session.execute(select(AuditLog).where(AuditLog.user_id == caller.id)))
        .scalars()
        .all()
    )
    assert rows == []


@pytest.mark.integration
@pytest.mark.parametrize(
    ("error", "status"),
    [
        (ProviderUnavailable("All providers failed."), 502),
        (TierBelowMinimum("No route meets the required inference tier."), 403),
        (
            SkillInputMissing(
                "Required skill inputs are missing: contract-review-test.party",
                details={"missing": ["contract-review-test.party"]},
            ),
            400,
        ),
    ],
)
async def test_gateway_failures_and_refusals_pass_through(
    db_session: AsyncSession, caller: User, skills_dir: Path, error: Exception, status: int
) -> None:
    gateway = _gateway(error=error)
    async with _client(db_session, gateway, skills_dir) as client:
        resp = await client.post(
            URL, headers=_bearer(caller), json={"instruction": "x", "document": DOCUMENT}
        )
    assert resp.status_code == status, resp.text


@pytest.mark.integration
@pytest.mark.parametrize(("extra", "expected_status"), [(0, 200), (1, 422)])
async def test_request_limit_counts_only_supplied_json_fields(
    db_session: AsyncSession, caller: User, skills_dir: Path, extra: int, expected_status: int
) -> None:
    gateway = _gateway(_response(_arguments([])))
    blocks = [{"id": f"p{i}", "text": "§"} for i in range(5_000)]
    payload = {
        "instruction": "Review it.",
        "document": {"blocks": blocks, "commentWarnings": []},
        "skillInputs": {},
    }
    # Measure the client's compact JSON independently, including explicit empty fields.
    size = len(json.dumps(payload, ensure_ascii=False, separators=(",", ":")))
    blocks[0]["text"] += "x" * (MAX_REQUEST_CHARS + extra - size)

    async with _client(db_session, gateway, skills_dir) as client:
        resp = await client.post(URL, headers=_bearer(caller), json=payload)
    assert resp.status_code == expected_status, resp.text
    if expected_status == 200:
        gateway.chat_completion.assert_awaited_once()
    else:
        gateway.chat_completion.assert_not_called()


@pytest.mark.integration
async def test_a_selection_naming_unknown_paragraphs_is_a_422(
    db_session: AsyncSession, caller: User, skills_dir: Path
) -> None:
    gateway = _gateway(_response(_arguments([])))
    selection = {"id": "s1", "kind": "paragraphs", "first": "a1", "last": "zz"}
    async with _client(db_session, gateway, skills_dir) as client:
        resp = await client.post(
            URL,
            headers=_bearer(caller),
            json={"instruction": "x", "document": DOCUMENT, "selection": selection},
        )
    assert resp.status_code == 422, resp.text
    gateway.chat_completion.assert_not_called()


@pytest.mark.integration
async def test_duplicate_paragraph_ids_are_a_422(
    db_session: AsyncSession, caller: User, skills_dir: Path
) -> None:
    gateway = _gateway(_response(_arguments([])))
    twice = {"blocks": [{"id": "a1", "text": "x"}, {"id": "a1", "text": "y"}]}
    async with _client(db_session, gateway, skills_dir) as client:
        resp = await client.post(
            URL, headers=_bearer(caller), json={"instruction": "x", "document": twice}
        )
    assert resp.status_code == 422, resp.text


@pytest.mark.integration
async def test_requires_a_signed_in_user(db_session: AsyncSession, skills_dir: Path) -> None:
    gateway = _gateway(_response(_arguments([])))
    async with _client(db_session, gateway, skills_dir) as client:
        resp = await client.post(URL, json={"instruction": "x", "document": DOCUMENT})
    assert resp.status_code == 401, resp.text
