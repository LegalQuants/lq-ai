"""Unit tests for a turn's embedding and judge costs by kind (``app.chat.turn_costs``)."""

from __future__ import annotations

import json
from decimal import Decimal
from typing import Any
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.chat.tool_loop import LoopUsage
from app.chat.turn_costs import (
    CITATION_JUDGE,
    EMBEDDING,
    KindCost,
    MeteredGateway,
    TurnCosts,
    metered,
)
from app.clients.gateway import EmbeddingsResult
from app.schemas.gateway import (
    ChatCompletionRequest,
    ChatCompletionResponse,
    ChatCompletionUsage,
)


def _response(prompt: int, completion: int, cost: float | None) -> ChatCompletionResponse:
    return ChatCompletionResponse(
        id="judge",
        created=1,
        model="fast",
        choices=[],
        usage=ChatCompletionUsage(
            prompt_tokens=prompt, completion_tokens=completion, total_tokens=prompt + completion
        ),
        cost_estimate=cost,
    )


def test_small_embedding_costs_add_up_without_rounding_to_zero() -> None:
    costs = TurnCosts()
    for _ in range(3):
        costs.add(EMBEDDING, prompt_tokens=12, completion_tokens=0, cost_usd=Decimal("0.00000024"))
    assert costs.to_record() == {
        EMBEDDING: {
            "calls": 3,
            "prompt_tokens": 36,
            "completion_tokens": 0,
            "cost_usd": "0.00000072",
        }
    }


def test_unpriced_call_blanks_its_kind_and_keeps_the_others() -> None:
    costs = TurnCosts()
    costs.add(EMBEDDING, prompt_tokens=12, completion_tokens=0, cost_usd=Decimal("0.0000004"))
    costs.add(CITATION_JUDGE, prompt_tokens=300, completion_tokens=40, cost_usd=Decimal("0.0011"))
    costs.add(CITATION_JUDGE, prompt_tokens=310, completion_tokens=45, cost_usd=None)
    record = costs.to_record()
    assert record[CITATION_JUDGE] == {
        "calls": 2,
        "prompt_tokens": 610,
        "completion_tokens": 85,
        "cost_usd": None,
    }
    assert record[EMBEDDING]["cost_usd"] == "0.0000004"
    # The known spend still counts the priced judge call.
    assert costs.priced_cost_usd == Decimal("0.0011004")


def test_zero_cost_is_priced_not_unpriced() -> None:
    costs = TurnCosts()
    costs.add(EMBEDDING, prompt_tokens=5, completion_tokens=0, cost_usd=Decimal("0"))
    assert costs.kinds[EMBEDDING].cost_usd == Decimal("0")
    assert costs.to_record()[EMBEDDING]["cost_usd"] == "0"


def test_state_round_trips_through_json_and_copies_are_independent() -> None:
    costs = TurnCosts()
    costs.add(CITATION_JUDGE, prompt_tokens=1, completion_tokens=2, cost_usd=None)
    costs.add(EMBEDDING, prompt_tokens=3, completion_tokens=0, cost_usd=Decimal("0.00000001"))
    assert TurnCosts.from_state(json.loads(json.dumps(costs.to_state()))) == costs
    other = costs.copy()
    other.add(EMBEDDING, prompt_tokens=1, completion_tokens=0, cost_usd=Decimal("1"))
    assert costs.kinds[EMBEDDING].calls == 1


@pytest.mark.parametrize("state", [None, [], "x", {"embedding": "bad"}])
def test_unreadable_state_reads_as_no_calls(state: Any) -> None:
    assert TurnCosts.from_state(state) == TurnCosts()


def test_unreadable_values_read_as_zero() -> None:
    kind = KindCost.from_state(
        {"calls": True, "prompt_tokens": -4, "priced_cost_usd": "nan", "unpriced_calls": "1"}
    )
    assert kind == KindCost()


# ---------------------------------------------------------------------------
# LoopUsage: the loop's running total and its saved state
# ---------------------------------------------------------------------------


def test_turn_cost_adds_the_other_kinds_to_the_chat_rounds() -> None:
    usage = LoopUsage()
    usage.add_round(100, 20, 12_300)
    usage.others.add(EMBEDDING, prompt_tokens=12, completion_tokens=0, cost_usd=Decimal("1E-7"))
    assert usage.turn_cost_usd == Decimal("0.0123001")
    # The reply row's cost stays the chat model's.
    assert usage.cost_micros == 12_300


def test_loop_usage_state_omits_others_when_empty_and_carries_them_otherwise() -> None:
    usage = LoopUsage()
    usage.add_round(1, 1, 1)
    assert "others" not in usage.to_state()
    usage.others.add(CITATION_JUDGE, prompt_tokens=1, completion_tokens=1, cost_usd=None)
    restored = LoopUsage.from_state(json.loads(json.dumps(usage.to_state())))
    assert restored == usage
    assert restored.copy().others is not restored.others


# ---------------------------------------------------------------------------
# MeteredGateway
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_metered_gateway_counts_chat_completions_under_its_kind() -> None:
    inner = MagicMock()
    inner.chat_completion = AsyncMock(return_value=_response(300, 40, 0.0011))
    costs = TurnCosts()
    gw = MeteredGateway(inner, costs, CITATION_JUDGE)
    request = ChatCompletionRequest(model="fast", messages=[])
    resp = await gw.chat_completion(request, request_id="r1")
    assert resp.cost_estimate == 0.0011
    inner.chat_completion.assert_awaited_once_with(request, request_id="r1")
    assert costs.kinds[CITATION_JUDGE] == KindCost(
        calls=1, prompt_tokens=300, completion_tokens=40, priced_cost_usd=Decimal("0.0011")
    )


@pytest.mark.asyncio
async def test_metered_gateway_counts_embeddings_and_unpriced_routes() -> None:
    inner = MagicMock()
    inner.embeddings = AsyncMock(
        return_value=EmbeddingsResult(
            payload={"data": [], "usage": {"prompt_tokens": 9}},
            provider="local",
            tier=5,
            cost_estimate=None,
        )
    )
    costs = TurnCosts()
    gw = MeteredGateway(inner, costs, EMBEDDING)
    await gw.embeddings(model="embedding", input_="q")
    inner.embeddings.assert_awaited_once_with(model="embedding", input_="q")
    assert costs.to_record()[EMBEDDING] == {
        "calls": 1,
        "prompt_tokens": 9,
        "completion_tokens": 0,
        "cost_usd": None,
    }


@pytest.mark.asyncio
async def test_metered_gateway_forwards_the_configuration_reads() -> None:
    inner = MagicMock()
    inner.get_citation_engine_judge_model = AsyncMock(return_value="judge-x")
    inner.get_citation_engine_ensemble_config = AsyncMock(return_value=None)
    gw = MeteredGateway(inner, TurnCosts(), CITATION_JUDGE)
    assert await gw.get_citation_engine_judge_model(fallback="f") == "judge-x"
    inner.get_citation_engine_judge_model.assert_awaited_once_with(fallback="f")
    assert await gw.get_citation_engine_ensemble_config() is None


def test_metered_passes_through_when_there_is_nothing_to_count() -> None:
    inner = MagicMock()
    assert metered(None, TurnCosts(), EMBEDDING) is None
    assert metered(inner, None, EMBEDDING) is inner
    assert isinstance(metered(inner, TurnCosts(), EMBEDDING), MeteredGateway)
