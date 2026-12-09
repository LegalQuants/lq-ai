"""Tests that POST /chats/{id}/messages forwards C2 skill fields (api/ side).

Covers the api/ side of the skill plumbing:

* ``MessageCreate.skills`` and ``MessageCreate.skill_inputs`` flow
  through to the gateway as ``lq_ai_skills`` / ``lq_ai_skill_inputs``.
* The gateway's ``lq_ai_applied_skills`` response field surfaces in the
  api response body's ``applied_skills`` list.
* The streaming ``complete`` SSE frame includes ``applied_skills``.
* Skill-fetch failures (skill_not_found, skill_fetch_failed,
  skill_input_missing) translate to the right backend HTTP statuses.

All tests respx-mock the gateway; no real gateway involved.
"""

from __future__ import annotations

import json as _json
import uuid
from collections.abc import AsyncIterator
from pathlib import Path

import httpx
import pytest
import pytest_asyncio
import respx
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.clients.gateway import GatewayClient, set_gateway_client
from app.db.session import get_db
from app.main import app
from app.models.audit import AuditLog
from app.models.chat import Chat, Message
from app.models.document import Document
from app.models.file import File
from app.models.project import Project, ProjectFile
from app.models.user import User
from app.security import create_access_token, hash_password

_DUMMY_CHAT_ID = "00000000-0000-4000-8000-000000000000"
GATEWAY_BASE = "http://test-gateway"
GATEWAY_KEY = "test-gw-key"


@pytest_asyncio.fixture
async def db_user(db_session: AsyncSession) -> User:
    user = User(
        email=f"skills-fwd-{uuid.uuid4().hex[:8]}@example.com",
        display_name="Skills Forwarding Test",
        hashed_password=hash_password("correct-horse-battery-staple"),
        is_admin=False,
        mfa_enabled=False,
        must_change_password=False,
    )
    db_session.add(user)
    await db_session.flush()
    return user


@pytest_asyncio.fixture(autouse=True)
async def db_chat(db_session: AsyncSession, db_user: User) -> Chat:
    """Seed a chat at the well-known DUMMY id owned by db_user.

    Autouse so every test in this file gets the chat without restating the
    fixture in 8 signatures. POST /chats/{id}/messages calls
    _load_visible_chat which 404s when the row doesn't exist or isn't owned
    by the caller; these tests exercise the message-forwarding path, not
    chat creation, so we pre-seed rather than POSTing through /chats first.
    """
    chat = Chat(
        id=uuid.UUID(_DUMMY_CHAT_ID),
        owner_id=db_user.id,
        title="New chat",
    )
    db_session.add(chat)
    await db_session.flush()
    return chat


@pytest_asyncio.fixture
async def client(db_session: AsyncSession) -> AsyncIterator[AsyncClient]:
    async def _override() -> AsyncIterator[AsyncSession]:
        yield db_session

    app.dependency_overrides[get_db] = _override
    gw = GatewayClient(base_url=GATEWAY_BASE, gateway_key=GATEWAY_KEY)
    set_gateway_client(gw)
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        yield ac
    app.dependency_overrides.pop(get_db, None)
    await gw.aclose()
    set_gateway_client(None)


def _bearer_for(user: User) -> str:
    return create_access_token(user.id, user.email, is_admin=user.is_admin)


async def _make_file(
    db_session: AsyncSession,
    owner: User,
    *,
    deleted: bool = False,
) -> File:
    """Insert a minimal ``files`` row owned by ``owner``."""
    import datetime as _dt

    f = File(
        owner_id=owner.id,
        filename="contract.pdf",
        mime_type="application/pdf",
        size_bytes=1234,
        hash_sha256="0" * 64,
        storage_path=str(uuid.uuid4()),
        ingestion_status="ready",
        deleted_at=(_dt.datetime.now(tz=_dt.UTC) if deleted else None),
    )
    db_session.add(f)
    await db_session.flush()
    return f


async def _make_file_with_document(
    db_session: AsyncSession,
    owner: User,
    *,
    filename: str = "contract.pdf",
    content: str = "This Agreement is governed by Delaware law.",
) -> File:
    """Insert a ``files`` row plus its joined ``documents`` row with text.

    Part B fetches ``Document.normalized_content`` joined File→Document to
    build the attached-files context block. Passing ``content=""`` produces
    a Document with no extractable text (the graceful-omit case).
    """

    f = await _make_file(db_session, owner)
    f.filename = filename
    doc = Document(
        file_id=f.id,
        parser="pymupdf",
        normalized_content=content,
    )
    db_session.add(doc)
    await db_session.flush()
    return f


def _success_payload(
    *,
    applied_skills: list[str] | None = None,
    content: str = "ok",
) -> dict[str, object]:
    body: dict[str, object] = {
        "id": "chatcmpl-c2",
        "object": "chat.completion",
        "created": 1_700_000_000,
        "model": "claude-sonnet-4-6",
        "choices": [
            {
                "index": 0,
                "message": {"role": "assistant", "content": content},
                "finish_reason": "stop",
            }
        ],
        "usage": {"prompt_tokens": 5, "completion_tokens": 4, "total_tokens": 9},
        "routed_inference_tier": 3,
        "routed_provider": "anthropic-prod",
    }
    if applied_skills is not None:
        body["lq_ai_applied_skills"] = applied_skills
    return body


# --- Forwarding -------------------------------------------------------------


@pytest.mark.integration
@respx.mock
async def test_forwards_skills_to_gateway(client: AsyncClient, db_user: User) -> None:
    """`skills` in MessageCreate becomes `lq_ai_skills` to the gateway."""

    route = respx.post(f"{GATEWAY_BASE}/v1/chat/completions").mock(
        return_value=httpx.Response(200, json=_success_payload(applied_skills=["nda-review"]))
    )
    token = _bearer_for(db_user)
    await client.post(
        f"/api/v1/chats/{_DUMMY_CHAT_ID}/messages",
        json={
            "content": "review this NDA",
            "model": "smart",
            "skills": ["nda-review"],
        },
        headers={"Authorization": f"Bearer {token}"},
    )

    assert route.called
    sent = _json.loads(route.calls[0].request.read())
    assert sent["lq_ai_skills"] == ["nda-review"]


@pytest.mark.integration
@respx.mock
async def test_forwards_skill_inputs_to_gateway(client: AsyncClient, db_user: User) -> None:
    """`skill_inputs` in MessageCreate becomes `lq_ai_skill_inputs`."""

    route = respx.post(f"{GATEWAY_BASE}/v1/chat/completions").mock(
        return_value=httpx.Response(200, json=_success_payload(applied_skills=["nda-review"]))
    )
    token = _bearer_for(db_user)
    await client.post(
        f"/api/v1/chats/{_DUMMY_CHAT_ID}/messages",
        json={
            "content": "review this NDA",
            "model": "smart",
            "skills": ["nda-review"],
            "skill_inputs": {"nda-review": {"document": "<NDA text>", "perspective": "discloser"}},
        },
        headers={"Authorization": f"Bearer {token}"},
    )

    sent = _json.loads(route.calls[0].request.read())
    assert sent["lq_ai_skill_inputs"] == {
        "nda-review": {"document": "<NDA text>", "perspective": "discloser"}
    }


@pytest.mark.integration
@respx.mock
async def test_no_skills_means_empty_extension_fields(client: AsyncClient, db_user: User) -> None:
    """A request without `skills` sends empty `lq_ai_skills` to the gateway."""

    route = respx.post(f"{GATEWAY_BASE}/v1/chat/completions").mock(
        return_value=httpx.Response(200, json=_success_payload())
    )
    token = _bearer_for(db_user)
    await client.post(
        f"/api/v1/chats/{_DUMMY_CHAT_ID}/messages",
        json={"content": "hi", "model": "smart"},
        headers={"Authorization": f"Bearer {token}"},
    )

    sent = _json.loads(route.calls[0].request.read())
    # The Pydantic model defaults to an empty list / dict. The gateway
    # client serializes with exclude_none=True, so empties may be
    # dropped — accept either "absent" or "empty".
    assert sent.get("lq_ai_skills", []) == []
    assert sent.get("lq_ai_skill_inputs", {}) == {}


# --- applied_skills surfacing -----------------------------------------------


@pytest.mark.integration
@respx.mock
async def test_applied_skills_surfaces_in_response(client: AsyncClient, db_user: User) -> None:
    """The gateway's `lq_ai_applied_skills` lands in the response body's
    `applied_skills`."""

    respx.post(f"{GATEWAY_BASE}/v1/chat/completions").mock(
        return_value=httpx.Response(
            200, json=_success_payload(applied_skills=["nda-review", "us-overlay"])
        )
    )
    token = _bearer_for(db_user)
    response = await client.post(
        f"/api/v1/chats/{_DUMMY_CHAT_ID}/messages",
        json={
            "content": "hi",
            "model": "smart",
            "skills": ["nda-review", "us-overlay"],
        },
        headers={"Authorization": f"Bearer {token}"},
    )
    assert response.status_code == 200
    body = response.json()
    assert body["applied_skills"] == ["nda-review", "us-overlay"]


@pytest.mark.integration
@respx.mock
async def test_no_applied_skills_means_empty_list(client: AsyncClient, db_user: User) -> None:
    """When the gateway doesn't surface applied_skills, the response shows []."""

    respx.post(f"{GATEWAY_BASE}/v1/chat/completions").mock(
        return_value=httpx.Response(200, json=_success_payload())
    )
    token = _bearer_for(db_user)
    response = await client.post(
        f"/api/v1/chats/{_DUMMY_CHAT_ID}/messages",
        json={"content": "hi", "model": "smart"},
        headers={"Authorization": f"Bearer {token}"},
    )
    assert response.status_code == 200
    body = response.json()
    assert body["applied_skills"] == []


# --- Error pass-through ------------------------------------------------------


@pytest.mark.integration
@respx.mock
async def test_skill_not_found_propagates_to_404(client: AsyncClient, db_user: User) -> None:
    """Gateway's `skill_not_found` (404) passes through as 404 to the API caller."""

    respx.post(f"{GATEWAY_BASE}/v1/chat/completions").mock(
        return_value=httpx.Response(
            404,
            json={
                "error": {
                    "code": "skill_not_found",
                    "message": "Skill 'nope' is not in the registry",
                    "details": {"skill_name": "nope"},
                }
            },
        )
    )
    token = _bearer_for(db_user)
    response = await client.post(
        f"/api/v1/chats/{_DUMMY_CHAT_ID}/messages",
        json={
            "content": "hi",
            "model": "smart",
            "skills": ["nope"],
        },
        headers={"Authorization": f"Bearer {token}"},
    )
    assert response.status_code == 404
    body = response.json()
    assert body["detail"]["code"] == "skill_not_found"


@pytest.mark.integration
@respx.mock
async def test_skill_fetch_failed_propagates_to_502(client: AsyncClient, db_user: User) -> None:
    """Gateway's `skill_fetch_failed` (502) passes through as 502."""

    respx.post(f"{GATEWAY_BASE}/v1/chat/completions").mock(
        return_value=httpx.Response(
            502,
            json={
                "error": {
                    "code": "skill_fetch_failed",
                    "message": "Backend returned HTTP 503 fetching skill 'alpha'",
                    "details": {"skill_name": "alpha", "status_code": 503},
                }
            },
        )
    )
    token = _bearer_for(db_user)
    response = await client.post(
        f"/api/v1/chats/{_DUMMY_CHAT_ID}/messages",
        json={"content": "hi", "model": "smart", "skills": ["alpha"]},
        headers={"Authorization": f"Bearer {token}"},
    )
    assert response.status_code == 502
    body = response.json()
    assert body["detail"]["code"] == "skill_fetch_failed"


@pytest.mark.integration
@respx.mock
async def test_skill_input_missing_propagates_to_400(client: AsyncClient, db_user: User) -> None:
    """Gateway's `skill_input_missing` (400) passes through as 400."""

    respx.post(f"{GATEWAY_BASE}/v1/chat/completions").mock(
        return_value=httpx.Response(
            400,
            json={
                "error": {
                    "code": "skill_input_missing",
                    "message": "Required skill inputs are missing: alpha.document",
                    "details": {
                        "missing": ["alpha.document"],
                        "missing_by_skill": {"alpha": ["document"]},
                    },
                }
            },
        )
    )
    token = _bearer_for(db_user)
    response = await client.post(
        f"/api/v1/chats/{_DUMMY_CHAT_ID}/messages",
        json={"content": "hi", "model": "smart", "skills": ["alpha"]},
        headers={"Authorization": f"Bearer {token}"},
    )
    assert response.status_code == 400
    body = response.json()
    assert body["detail"]["code"] == "skill_input_missing"
    assert "alpha.document" in body["detail"]["details"]["missing"]


# --- file_ids: per-message document context (Donna) -------------------------


def _stream_chunk(content: str) -> str:
    chunk = {
        "id": "chatcmpl-stream",
        "object": "chat.completion.chunk",
        "created": 1_700_000_000,
        "model": "claude-sonnet-4-6",
        "choices": [
            {"index": 0, "delta": {"role": "assistant", "content": content}, "finish_reason": None}
        ],
        "routed_inference_tier": 3,
        "routed_provider": "anthropic-prod",
    }
    return f"data: {_json.dumps(chunk)}\n\n"


@pytest.mark.integration
@respx.mock
async def test_file_ids_forwarded_and_echoed_non_streaming(
    client: AsyncClient, db_user: User, db_session: AsyncSession
) -> None:
    """Caller-owned file_ids forward as lq_ai_file_ids and echo back."""

    f = await _make_file(db_session, db_user)
    route = respx.post(f"{GATEWAY_BASE}/v1/chat/completions").mock(
        return_value=httpx.Response(200, json=_success_payload())
    )
    token = _bearer_for(db_user)
    response = await client.post(
        f"/api/v1/chats/{_DUMMY_CHAT_ID}/messages",
        json={"content": "summarize this", "model": "smart", "file_ids": [str(f.id)]},
        headers={"Authorization": f"Bearer {token}"},
    )

    assert response.status_code == 200
    sent = _json.loads(route.calls[0].request.read())
    assert sent["lq_ai_file_ids"] == [str(f.id)]
    body = response.json()
    assert body["applied_file_ids"] == [str(f.id)]


@pytest.mark.integration
@respx.mock
async def test_file_ids_foreign_owner_404(
    client: AsyncClient, db_user: User, db_session: AsyncSession
) -> None:
    """A file owned by another user 404s without leaking existence; no gateway call."""

    other = User(
        email=f"other-{uuid.uuid4().hex[:8]}@example.com",
        display_name="Other",
        hashed_password=hash_password("correct-horse-battery-staple"),
        is_admin=False,
        mfa_enabled=False,
        must_change_password=False,
    )
    db_session.add(other)
    await db_session.flush()
    foreign = await _make_file(db_session, other)

    route = respx.post(f"{GATEWAY_BASE}/v1/chat/completions").mock(
        return_value=httpx.Response(200, json=_success_payload())
    )
    token = _bearer_for(db_user)
    response = await client.post(
        f"/api/v1/chats/{_DUMMY_CHAT_ID}/messages",
        json={"content": "summarize this", "model": "smart", "file_ids": [str(foreign.id)]},
        headers={"Authorization": f"Bearer {token}"},
    )

    assert response.status_code == 404
    # The gateway is never reached when validation fails.
    assert not route.called
    # The 404 detail carries only the id the caller already sent — no
    # owner / existence signal that distinguishes "not yours" from
    # "doesn't exist".
    body = response.json()
    assert body["detail"]["details"]["file_id"] == str(foreign.id)


@pytest.mark.integration
@respx.mock
async def test_file_ids_nonexistent_404(
    client: AsyncClient, db_user: User, db_session: AsyncSession
) -> None:
    """An unknown UUID 404s identically to a foreign file (id-probing-safe)."""

    ghost = str(uuid.uuid4())
    route = respx.post(f"{GATEWAY_BASE}/v1/chat/completions").mock(
        return_value=httpx.Response(200, json=_success_payload())
    )
    token = _bearer_for(db_user)
    response = await client.post(
        f"/api/v1/chats/{_DUMMY_CHAT_ID}/messages",
        json={"content": "hi", "model": "smart", "file_ids": [ghost]},
        headers={"Authorization": f"Bearer {token}"},
    )

    assert response.status_code == 404
    assert not route.called


@pytest.mark.integration
@respx.mock
async def test_file_ids_soft_deleted_404(
    client: AsyncClient, db_user: User, db_session: AsyncSession
) -> None:
    """A soft-deleted file owned by the caller still 404s."""

    f = await _make_file(db_session, db_user, deleted=True)
    route = respx.post(f"{GATEWAY_BASE}/v1/chat/completions").mock(
        return_value=httpx.Response(200, json=_success_payload())
    )
    token = _bearer_for(db_user)
    response = await client.post(
        f"/api/v1/chats/{_DUMMY_CHAT_ID}/messages",
        json={"content": "hi", "model": "smart", "file_ids": [str(f.id)]},
        headers={"Authorization": f"Bearer {token}"},
    )

    assert response.status_code == 404
    assert not route.called


@pytest.mark.integration
@respx.mock
async def test_no_file_ids_means_empty_extension_field(client: AsyncClient, db_user: User) -> None:
    """Omitted file_ids is back-compatible: empty/absent lq_ai_file_ids, empty echo."""

    route = respx.post(f"{GATEWAY_BASE}/v1/chat/completions").mock(
        return_value=httpx.Response(200, json=_success_payload())
    )
    token = _bearer_for(db_user)
    response = await client.post(
        f"/api/v1/chats/{_DUMMY_CHAT_ID}/messages",
        json={"content": "hi", "model": "smart"},
        headers={"Authorization": f"Bearer {token}"},
    )

    assert response.status_code == 200
    sent = _json.loads(route.calls[0].request.read())
    # exclude_none/exclude_default serialization may drop the empty list.
    assert sent.get("lq_ai_file_ids", []) == []
    assert response.json()["applied_file_ids"] == []


@pytest.mark.integration
@respx.mock
async def test_file_ids_echoed_on_streaming_complete_frame(
    client: AsyncClient, db_user: User, db_session: AsyncSession
) -> None:
    """The streaming `complete` SSE frame echoes applied_file_ids."""

    f = await _make_file(db_session, db_user)
    body = _stream_chunk("done") + "data: [DONE]\n\n"
    respx.post(f"{GATEWAY_BASE}/v1/chat/completions").mock(
        return_value=httpx.Response(
            200, content=body, headers={"content-type": "text/event-stream"}
        )
    )
    token = _bearer_for(db_user)

    events: list[dict[str, object]] = []
    async with client.stream(
        "POST",
        f"/api/v1/chats/{_DUMMY_CHAT_ID}/messages",
        json={"content": "summarize", "stream": True, "file_ids": [str(f.id)]},
        headers={"Authorization": f"Bearer {token}"},
    ) as resp:
        assert resp.status_code == 200
        async for line in resp.aiter_lines():
            line = line.strip()
            if not line or line == "data: [DONE]":
                if line == "data: [DONE]":
                    break
                continue
            events.append(_json.loads(line[len("data:") :].strip()))

    complete = [e for e in events if e["type"] == "complete"]
    assert len(complete) == 1
    assert complete[0]["applied_file_ids"] == [str(f.id)]


# --- Part B: attached-file content injection --------------------------------


@pytest.mark.integration
@pytest.mark.parametrize("source", ["direct", "matter"])
@respx.mock
async def test_attachment_messages_match_gateway_privacy_contract(
    client: AsyncClient, db_user: User, db_chat: Chat, db_session: AsyncSession, source: str
) -> None:
    """Exercise both file-selection paths against the messages the gateway test consumes."""
    file = await _make_file_with_document(
        db_session, db_user, filename="agreement.txt", content="Jane Smith owes a deposit."
    )
    payload: dict[str, object] = {"model": "smart", "content": "What does Jane Smith owe?"}
    if source == "direct":
        payload["file_ids"] = [str(file.id)]
    else:
        matter = Project(owner_id=db_user.id, name="Agreement", slug="agreement")
        db_session.add(matter)
        await db_session.flush()
        db_chat.project_id = matter.id
        db_session.add(ProjectFile(project_id=matter.id, file_id=file.id))
        await db_session.flush()

    route = respx.post(f"{GATEWAY_BASE}/v1/chat/completions").mock(
        return_value=httpx.Response(200, json=_success_payload())
    )
    response = await client.post(
        f"/api/v1/chats/{db_chat.id}/messages",
        json=payload,
        headers={"Authorization": f"Bearer {_bearer_for(db_user)}"},
    )
    assert response.status_code == 200, response.text
    sent = _json.loads(route.calls.last.request.content)
    assert sent["lq_ai_file_ids"] == [str(file.id)]
    assert sent["lq_ai_privileged"] is False
    fixture = Path(__file__).resolve().parents[2] / "tests/fixtures/chat_attachment_messages.json"
    assert sent["messages"] == _json.loads(fixture.read_text())


@pytest.mark.integration
@respx.mock
async def test_attached_file_content_injected_as_system_message_non_streaming(
    client: AsyncClient, db_user: User, db_session: AsyncSession
) -> None:
    """Attached document text reaches the gateway under the turn's privacy policy."""

    f = await _make_file_with_document(
        db_session,
        db_user,
        filename="nda.pdf",
        content="The receiving party shall not disclose Confidential Information.",
    )
    route = respx.post(f"{GATEWAY_BASE}/v1/chat/completions").mock(
        return_value=httpx.Response(200, json=_success_payload())
    )
    token = _bearer_for(db_user)
    response = await client.post(
        f"/api/v1/chats/{_DUMMY_CHAT_ID}/messages",
        json={"content": "summarize this", "model": "smart", "file_ids": [str(f.id)]},
        headers={"Authorization": f"Bearer {token}"},
    )

    assert response.status_code == 200, response.text
    sent = _json.loads(route.calls[0].request.read())
    messages = sent["messages"]
    # system attached-docs block + user turn.
    assert len(messages) == 2, messages
    sys_msg = messages[0]
    assert sys_msg["role"] == "system"
    assert "Attached documents for this turn" in sys_msg["content"]
    assert "nda.pdf" in sys_msg["content"]
    assert "The receiving party shall not disclose Confidential Information." in sys_msg["content"]
    assert sys_msg["lq_ai_skip_anonymization"] is False
    # User turn is still last, unchanged.
    assert messages[-1] == {
        "role": "user",
        "content": "summarize this",
        "lq_ai_skip_anonymization": False,
    }


@pytest.mark.integration
@respx.mock
async def test_attached_file_content_injected_streaming(
    client: AsyncClient, db_user: User, db_session: AsyncSession
) -> None:
    """The same injection feeds the streaming path (single gw_request build)."""

    f = await _make_file_with_document(
        db_session,
        db_user,
        filename="msa.pdf",
        content="Term and termination provisions apply.",
    )
    body = _stream_chunk("done") + "data: [DONE]\n\n"
    route = respx.post(f"{GATEWAY_BASE}/v1/chat/completions").mock(
        return_value=httpx.Response(
            200, content=body, headers={"content-type": "text/event-stream"}
        )
    )
    token = _bearer_for(db_user)

    async with client.stream(
        "POST",
        f"/api/v1/chats/{_DUMMY_CHAT_ID}/messages",
        json={"content": "review", "stream": True, "file_ids": [str(f.id)]},
        headers={"Authorization": f"Bearer {token}"},
    ) as resp:
        assert resp.status_code == 200
        async for _line in resp.aiter_lines():
            pass

    sent = _json.loads(route.calls[0].request.read())
    messages = sent["messages"]
    sys_msgs = [m for m in messages if m["role"] == "system"]
    assert len(sys_msgs) == 1
    assert "msa.pdf" in sys_msgs[0]["content"]
    assert "Term and termination provisions apply." in sys_msgs[0]["content"]
    assert sys_msgs[0]["lq_ai_skip_anonymization"] is False
    assert messages[-1]["role"] == "user"


@pytest.mark.integration
@respx.mock
async def test_two_attached_files_both_present_in_order(
    client: AsyncClient, db_user: User, db_session: AsyncSession
) -> None:
    """Two files → both contents in one block, in caller-supplied order."""

    f1 = await _make_file_with_document(
        db_session, db_user, filename="first.pdf", content="ALPHA clause body."
    )
    f2 = await _make_file_with_document(
        db_session, db_user, filename="second.pdf", content="BRAVO clause body."
    )
    route = respx.post(f"{GATEWAY_BASE}/v1/chat/completions").mock(
        return_value=httpx.Response(200, json=_success_payload())
    )
    token = _bearer_for(db_user)
    response = await client.post(
        f"/api/v1/chats/{_DUMMY_CHAT_ID}/messages",
        json={
            "content": "compare these",
            "model": "smart",
            "file_ids": [str(f1.id), str(f2.id)],
        },
        headers={"Authorization": f"Bearer {token}"},
    )

    assert response.status_code == 200, response.text
    sent = _json.loads(route.calls[0].request.read())
    sys_content = next(m["content"] for m in sent["messages"] if m["role"] == "system")
    assert "ALPHA clause body." in sys_content
    assert "BRAVO clause body." in sys_content
    # Order preserved: first.pdf section precedes second.pdf section.
    assert sys_content.index("first.pdf") < sys_content.index("second.pdf")
    assert sys_content.index("ALPHA") < sys_content.index("BRAVO")


@pytest.mark.integration
@respx.mock
async def test_attached_file_without_text_is_omitted_gracefully(
    client: AsyncClient, db_user: User, db_session: AsyncSession
) -> None:
    """A file with an empty Document produces no block; request still succeeds."""

    f = await _make_file_with_document(db_session, db_user, content="")
    route = respx.post(f"{GATEWAY_BASE}/v1/chat/completions").mock(
        return_value=httpx.Response(200, json=_success_payload())
    )
    token = _bearer_for(db_user)
    response = await client.post(
        f"/api/v1/chats/{_DUMMY_CHAT_ID}/messages",
        json={"content": "summarize", "model": "smart", "file_ids": [str(f.id)]},
        headers={"Authorization": f"Bearer {token}"},
    )

    assert response.status_code == 200, response.text
    sent = _json.loads(route.calls[0].request.read())
    # file_ids still forwarded (Part A contract) but no attached-docs block.
    assert sent["lq_ai_file_ids"] == [str(f.id)]
    assert sent["messages"] == [
        {"role": "user", "content": "summarize", "lq_ai_skip_anonymization": False}
    ]


@pytest.mark.integration
@respx.mock
async def test_attached_file_with_no_document_is_omitted_gracefully(
    client: AsyncClient, db_user: User, db_session: AsyncSession
) -> None:
    """A validly-attached file with NO Document row yet → no block, no crash."""

    f = await _make_file(db_session, db_user)  # no Document created
    route = respx.post(f"{GATEWAY_BASE}/v1/chat/completions").mock(
        return_value=httpx.Response(200, json=_success_payload())
    )
    token = _bearer_for(db_user)
    response = await client.post(
        f"/api/v1/chats/{_DUMMY_CHAT_ID}/messages",
        json={"content": "summarize", "model": "smart", "file_ids": [str(f.id)]},
        headers={"Authorization": f"Bearer {token}"},
    )

    assert response.status_code == 200, response.text
    sent = _json.loads(route.calls[0].request.read())
    assert sent["messages"] == [
        {"role": "user", "content": "summarize", "lq_ai_skip_anonymization": False}
    ]


@pytest.mark.integration
@respx.mock
async def test_no_file_ids_means_no_attached_docs_block(client: AsyncClient, db_user: User) -> None:
    """Omitted file_ids: back-compat, no attached-docs system message."""

    route = respx.post(f"{GATEWAY_BASE}/v1/chat/completions").mock(
        return_value=httpx.Response(200, json=_success_payload())
    )
    token = _bearer_for(db_user)
    response = await client.post(
        f"/api/v1/chats/{_DUMMY_CHAT_ID}/messages",
        json={"content": "hi", "model": "smart"},
        headers={"Authorization": f"Bearer {token}"},
    )

    assert response.status_code == 200
    sent = _json.loads(route.calls[0].request.read())
    assert sent["messages"] == [
        {"role": "user", "content": "hi", "lq_ai_skip_anonymization": False}
    ]


@pytest.mark.integration
@respx.mock
async def test_attached_file_writes_audit_row(
    client: AsyncClient, db_user: User, db_session: AsyncSession
) -> None:
    """A file with content writes an inference.message_files_attached audit row."""

    f = await _make_file_with_document(
        db_session, db_user, filename="deed.pdf", content="Grantor conveys to Grantee."
    )
    respx.post(f"{GATEWAY_BASE}/v1/chat/completions").mock(
        return_value=httpx.Response(200, json=_success_payload())
    )
    token = _bearer_for(db_user)
    response = await client.post(
        f"/api/v1/chats/{_DUMMY_CHAT_ID}/messages",
        json={"content": "summarize", "model": "smart", "file_ids": [str(f.id)]},
        headers={"Authorization": f"Bearer {token}"},
    )

    assert response.status_code == 200, response.text
    rows = (
        (
            await db_session.execute(
                select(AuditLog).where(
                    AuditLog.action == "inference.message_files_attached",
                    AuditLog.resource_id == _DUMMY_CHAT_ID,
                )
            )
        )
        .scalars()
        .all()
    )
    assert len(rows) == 1
    row = rows[0]
    assert row.resource_type == "chat"
    assert row.user_id == db_user.id
    assert row.details is not None
    assert row.details["file_ids"] == [str(f.id)]
    assert row.details["attached_count"] == 1
    assert row.details["injected_count"] == 1


# --- Sticky skills (issue #207 finding 4) -----------------------------------


@pytest.mark.integration
@respx.mock
async def test_set_sticky_true_snapshots_applied_skills(
    client: AsyncClient, db_user: User, db_chat: Chat, db_session: AsyncSession
) -> None:
    """``set_sticky=True`` snapshots this turn's applied skills as the chat set."""

    route = respx.post(f"{GATEWAY_BASE}/v1/chat/completions").mock(
        return_value=httpx.Response(200, json=_success_payload(applied_skills=["nda-review"]))
    )
    token = _bearer_for(db_user)
    resp = await client.post(
        f"/api/v1/chats/{_DUMMY_CHAT_ID}/messages",
        json={"content": "review", "model": "smart", "skills": ["nda-review"], "set_sticky": True},
        headers={"Authorization": f"Bearer {token}"},
    )

    assert resp.status_code == 200, resp.text
    assert _json.loads(route.calls[0].request.read())["lq_ai_skills"] == ["nda-review"]
    await db_session.refresh(db_chat)
    assert db_chat.sticky_skills == ["nda-review"]


@pytest.mark.integration
@respx.mock
async def test_sticky_set_carries_into_follow_up_turn(
    client: AsyncClient, db_user: User, db_chat: Chat, db_session: AsyncSession
) -> None:
    """With a sticky set, a follow-up turn that sends NO skills still applies them."""

    db_chat.sticky_skills = ["nda-review"]
    await db_session.flush()

    route = respx.post(f"{GATEWAY_BASE}/v1/chat/completions").mock(
        return_value=httpx.Response(200, json=_success_payload(applied_skills=["nda-review"]))
    )
    token = _bearer_for(db_user)
    resp = await client.post(
        f"/api/v1/chats/{_DUMMY_CHAT_ID}/messages",
        json={"content": "and the indemnity clause?", "model": "smart"},
        headers={"Authorization": f"Bearer {token}"},
    )

    assert resp.status_code == 200, resp.text
    assert _json.loads(route.calls[0].request.read())["lq_ai_skills"] == ["nda-review"]


@pytest.mark.integration
@respx.mock
async def test_explicit_skill_unions_with_sticky_set_unchanged(
    client: AsyncClient, db_user: User, db_chat: Chat, db_session: AsyncSession
) -> None:
    """An explicit skill on a turn unions with the sticky set; the set is unchanged."""

    db_chat.sticky_skills = ["nda-review"]
    await db_session.flush()

    route = respx.post(f"{GATEWAY_BASE}/v1/chat/completions").mock(
        return_value=httpx.Response(200, json=_success_payload())
    )
    token = _bearer_for(db_user)
    resp = await client.post(
        f"/api/v1/chats/{_DUMMY_CHAT_ID}/messages",
        json={"content": "also apply US overlay", "model": "smart", "skills": ["us-overlay"]},
        headers={"Authorization": f"Bearer {token}"},
    )

    assert resp.status_code == 200, resp.text
    # Union for this turn: explicit first, then the sticky slug.
    assert _json.loads(route.calls[0].request.read())["lq_ai_skills"] == [
        "us-overlay",
        "nda-review",
    ]
    await db_session.refresh(db_chat)
    assert db_chat.sticky_skills == ["nda-review"]  # set NOT changed by a one-off skill


@pytest.mark.integration
@respx.mock
async def test_set_sticky_false_clears_and_does_not_apply(
    client: AsyncClient, db_user: User, db_chat: Chat, db_session: AsyncSession
) -> None:
    """``set_sticky=False`` clears the set; that turn applies only explicit skills."""

    db_chat.sticky_skills = ["nda-review"]
    await db_session.flush()

    route = respx.post(f"{GATEWAY_BASE}/v1/chat/completions").mock(
        return_value=httpx.Response(200, json=_success_payload())
    )
    token = _bearer_for(db_user)
    resp = await client.post(
        f"/api/v1/chats/{_DUMMY_CHAT_ID}/messages",
        json={"content": "stop applying it", "model": "smart", "set_sticky": False},
        headers={"Authorization": f"Bearer {token}"},
    )

    assert resp.status_code == 200, resp.text
    assert _json.loads(route.calls[0].request.read()).get("lq_ai_skills", []) == []
    await db_session.refresh(db_chat)
    assert db_chat.sticky_skills == []


@pytest.mark.integration
@respx.mock
async def test_get_chat_exposes_sticky_skills(
    client: AsyncClient, db_user: User, db_chat: Chat, db_session: AsyncSession
) -> None:
    """GET /chats/{id} surfaces ``sticky_skills`` so the client reflects the toggle."""

    db_chat.sticky_skills = ["nda-review"]
    await db_session.flush()

    token = _bearer_for(db_user)
    resp = await client.get(
        f"/api/v1/chats/{_DUMMY_CHAT_ID}",
        headers={"Authorization": f"Bearer {token}"},
    )

    assert resp.status_code == 200, resp.text
    assert resp.json()["sticky_skills"] == ["nda-review"]


@pytest.mark.integration
@respx.mock
async def test_enhance_prompt_marker_is_persisted_but_not_forwarded(
    client: AsyncClient, db_user: User, db_session: AsyncSession
) -> None:
    """``enhance-prompt`` in ``skills`` is a provenance marker (ADR 0007), not a skill to assemble.

    It must land in the user row's ``applied_skills`` (``is_enhanced`` keys
    off it) and must not reach the gateway's ``lq_ai_skills``: the skill
    declares ``raw_input`` as required, so forwarding it would be refused,
    and its body is the expansion prompt, not chat instructions.
    """

    route = respx.post(f"{GATEWAY_BASE}/v1/chat/completions").mock(
        return_value=httpx.Response(200, json=_success_payload(applied_skills=["nda-review"]))
    )
    token = _bearer_for(db_user)
    await client.post(
        f"/api/v1/chats/{_DUMMY_CHAT_ID}/messages",
        json={
            "content": "review this NDA",
            "model": "smart",
            "skills": ["nda-review", "enhance-prompt"],
            "skill_inputs": {"nda-review": {"document": "<NDA text>", "perspective": "discloser"}},
        },
        headers={"Authorization": f"Bearer {token}"},
    )

    assert route.called
    sent = _json.loads(route.calls[0].request.read())
    assert sent["lq_ai_skills"] == ["nda-review"]

    row = (
        await db_session.execute(
            select(Message)
            .where(Message.chat_id == uuid.UUID(_DUMMY_CHAT_ID), Message.role == "user")
            .order_by(Message.created_at.desc())
            .limit(1)
        )
    ).scalar_one()
    assert row.applied_skills == ["nda-review", "enhance-prompt"]
