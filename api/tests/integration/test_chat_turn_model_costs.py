"""Integration: a tool-loop turn's record lists its embedding and judge costs by kind.

A tool-loop turn can call an embedding model (the knowledge-base query,
before the loop) and citation-judge models (after the last round), besides
its chat-model rounds. These tests send real turns through the send path and
read the ``chat.message_sent`` audit row's ``details["model_costs"]``:

* both kinds priced, on both send paths: each kind's calls, tokens and cost
  (a decimal string), with the reply row's cost still the chat model's only;
* one judge call on an unpriced route: the judge kind's cost is blank, its
  tokens are kept, and the embedding's cost is kept;
* no embedding and no judge call: no ``model_costs`` entry;
* a turn that pauses: its saved state carries the embedding, so the loop's
  running total includes it.

The knowledge-base search and the three citation checks (Citation Engine,
caselaw, authority) are replaced by stand-ins: the search makes one
embeddings call, and each check one judge call, through the gateway the
send path hands it, so what is counted is what reaches that gateway.

Worked example:

    call                    prompt  completion  cost (USD)
    round 1 (tools)         100     20          0.0123
    round 2 (final)         180     35          0.0217
    embedding               12      -           0.00000024
    judge (Citation Engine) 300     40          0.0011
    judge (caselaw)         310     45          0.0009
    judge (authority)       320     50          0.0010
    record: embedding "0.00000024"; citation_judge 930 / 135, "0.0030"
    reply row: 280 / 55, 34000 micros (rounds only)
"""

from __future__ import annotations

import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from decimal import Decimal
from typing import Any
from unittest.mock import patch

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.clients.gateway import EmbeddingsResult, GatewayClient
from app.knowledge.embed import request_embedding_vector
from app.models.audit import AuditLog
from app.models.chat_pending_tool_call import ChatPendingToolCall
from app.models.user import User
from app.schemas.gateway import ChatCompletionRequest
from app.security.encryption import decrypt_payload_envelope
from tests.integration.test_chat_tool_loop_cost_sum import (
    _R1,
    _R2,
    DELETE_FN,
    SEARCH_FN,
    _assistant_row,
    _new_chat,
    _response,
    _Round,
    _send,
    _stub_turn,
    client,
    db_user,
    mcp_master_key,
)

__all__ = ["client", "db_user", "mcp_master_key"]  # fixtures, re-used

_JUDGE_1 = _Round(300, 40, 0.0011)
_JUDGE_2 = _Round(310, 45, 0.0009)
_JUDGE_3 = _Round(320, 50, 0.0010)
_EMBED_COST = Decimal("0.00000024")


@contextmanager
def _embedding_and_judges(*, embed: bool = True, judges: bool = True) -> Iterator[None]:
    """Stand in for the knowledge-base search and the three citation checks.

    The search makes one embeddings call through the gateway it is given;
    with ``judges``, each check makes one chat completion through the
    gateway it is given (the responses are the next items in the turn's
    stub queue, in the order Citation Engine, caselaw, authority).
    """

    async def _embeddings(self: GatewayClient, **_kw: Any) -> EmbeddingsResult:
        return EmbeddingsResult(
            payload={"data": [{"embedding": [0.1, 0.2]}], "usage": {"prompt_tokens": 12}},
            provider="openai-prod",
            tier=3,
            cost_estimate=_EMBED_COST,
        )

    async def _retrieve(_db: Any, *, gateway: Any, query: str, **_kw: Any) -> Any:
        if embed:
            await request_embedding_vector(query, gateway=gateway)
        return [], []

    async def _check(_db: Any, *, gateway: Any, **_kw: Any) -> int:
        if judges:
            await gateway.chat_completion(ChatCompletionRequest(model="fast", messages=[]))
        return 0

    with (
        patch.object(GatewayClient, "embeddings", new=_embeddings),
        patch("app.api.chats._retrieve_kb_context_for_chat", new=_retrieve),
        patch("app.api.chats._persist_message_citations", new=_check),
        patch("app.api.chats.verify_and_persist_caselaw_citations", new=_check),
        patch("app.api.chats.verify_and_persist_authority_citations", new=_check),
    ):
        yield


async def _record(db: AsyncSession, chat_id: str) -> dict[str, Any]:
    rows = (
        (await db.execute(select(AuditLog).where(AuditLog.action == "chat.message_sent")))
        .scalars()
        .all()
    )
    mine = [r for r in rows if (r.details or {}).get("chat_id") == chat_id]
    assert len(mine) == 1
    return dict(mine[0].details or {})


@pytest.mark.asyncio
@pytest.mark.integration
@pytest.mark.parametrize("stream", [False, True], ids=["non_streaming", "streaming"])
async def test_record_lists_embedding_and_judge_costs_by_kind(
    client: AsyncClient, db_user: User, db_session: AsyncSession, stream: bool
) -> None:
    chat_id = await _new_chat(client, db_user)
    with (
        _embedding_and_judges(),
        _stub_turn(
            [
                _response(_R1, tool_call=SEARCH_FN),
                _response(_R2, text="Answer."),
                _response(_JUDGE_1, text='{"verdict": "yes"}'),
                _response(_JUDGE_2, text='{"verdict": "yes"}'),
                _response(_JUDGE_3, text='{"verdict": "yes"}'),
            ]
        ),
    ):
        await _send(client, db_user, chat_id, stream=stream)

    details = await _record(db_session, chat_id)
    assert details["model_costs"] == {
        "citation_judge": {
            "calls": 3,
            "prompt_tokens": 930,
            "completion_tokens": 135,
            "cost_usd": "0.0030",
        },
        "embedding": {
            "calls": 1,
            "prompt_tokens": 12,
            "completion_tokens": 0,
            "cost_usd": "0.00000024",
        },
    }
    # The reply row keeps the chat model's rounds only.
    row = await _assistant_row(db_session, chat_id)
    assert (row.prompt_tokens, row.completion_tokens, row.cost_estimate_micros) == (
        280,
        55,
        34_000,
    )


@pytest.mark.asyncio
@pytest.mark.integration
async def test_unpriced_judge_blanks_that_kind_only(
    client: AsyncClient, db_user: User, db_session: AsyncSession
) -> None:
    chat_id = await _new_chat(client, db_user)
    with (
        _embedding_and_judges(),
        _stub_turn(
            [
                _response(_R1, text="Answer."),
                _response(_JUDGE_1, text="{}"),
                _response(_Round(310, 45, None), text="{}"),
                _response(_JUDGE_3, text="{}"),
            ]
        ),
    ):
        await _send(client, db_user, chat_id, stream=False)

    costs = (await _record(db_session, chat_id))["model_costs"]
    assert costs["citation_judge"] == {
        "calls": 3,
        "prompt_tokens": 930,
        "completion_tokens": 135,
        "cost_usd": None,
    }
    assert costs["embedding"]["cost_usd"] == "0.00000024"


@pytest.mark.asyncio
@pytest.mark.integration
async def test_no_embedding_and_no_judge_leaves_no_entry(
    client: AsyncClient, db_user: User, db_session: AsyncSession
) -> None:
    chat_id = await _new_chat(client, db_user)
    with _embedding_and_judges(embed=False, judges=False), _stub_turn([_response(_R1, text="A.")]):
        await _send(client, db_user, chat_id, stream=True)

    assert "model_costs" not in await _record(db_session, chat_id)


@pytest.mark.asyncio
@pytest.mark.integration
async def test_paused_turn_carries_the_embedding_in_its_running_total(
    client: AsyncClient, db_user: User, db_session: AsyncSession
) -> None:
    chat_id = await _new_chat(client, db_user)
    with _embedding_and_judges(judges=False), _stub_turn([_response(_R1, tool_call=DELETE_FN)]):
        await _send(client, db_user, chat_id, stream=False)

    pending = (
        (
            await db_session.execute(
                select(ChatPendingToolCall).where(ChatPendingToolCall.chat_id == uuid.UUID(chat_id))
            )
        )
        .scalars()
        .one()
    )
    state = decrypt_payload_envelope(pending.resume_state)
    assert state["usage"]["others"] == {
        "embedding": {
            "calls": 1,
            "prompt_tokens": 12,
            "completion_tokens": 0,
            "priced_cost_usd": "0.00000024",
            "unpriced_calls": 0,
        }
    }
