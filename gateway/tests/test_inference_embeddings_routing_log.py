"""The /v1/embeddings routing-log row and the response's cost estimate.

* ``lq_ai_chat_id`` / ``lq_ai_message_id`` on the request are written on
  every embeddings routing-log row (success, upstream failure, no
  adapter, unresolved model), exactly as on chat completions, and are
  never sent to the provider.
* The response body carries ``cost_estimate`` as a JSON string when the
  routed model has a rate entry, and leaves it out when it has none
  (unpriced is not zero). The routing-log row records the same figure.
* A caller that sends neither id gets the same body and row as before.
"""

from __future__ import annotations

import json
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from decimal import Decimal
from pathlib import Path

import httpx
import pytest
import pytest_asyncio
import respx
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

from app.routing_log import RecordingRoutingLogWriter

REPO_ROOT = Path(__file__).resolve().parents[2]
EXAMPLE_CONFIG = REPO_ROOT / "gateway.yaml.example"

CHAT_ID = "11111111-1111-4111-8111-111111111111"
MESSAGE_ID = "22222222-2222-4222-8222-222222222222"
IDS = {"lq_ai_chat_id": CHAT_ID, "lq_ai_message_id": MESSAGE_ID}
RATE_KEY = "openai-prod/text-embedding-3-small"


@asynccontextmanager
async def _run_lifespan(app: FastAPI) -> AsyncIterator[None]:
    async with app.router.lifespan_context(app):
        yield


def _set_env(monkeypatch: pytest.MonkeyPatch, *, openai_key: bool) -> None:
    monkeypatch.setenv("LQ_AI_DEV_MODE", "true")
    monkeypatch.setenv("GATEWAY_CONFIG_PATH", str(EXAMPLE_CONFIG))
    monkeypatch.setenv("GCP_PROJECT_ID", "test-project")
    monkeypatch.setenv("AWS_REGION", "us-east-1")
    monkeypatch.setenv("AZURE_OPENAI_RESOURCE", "test-openai")
    monkeypatch.setenv("LQ_AI_VERSION", "0.1.0-test")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "ant-test")
    if openai_key:
        monkeypatch.setenv("OPENAI_API_KEY", "sk-test")
    else:
        monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    monkeypatch.delenv("DATABASE_URL", raising=False)


@asynccontextmanager
async def _client(
    monkeypatch: pytest.MonkeyPatch, *, openai_key: bool
) -> AsyncIterator[tuple[AsyncClient, RecordingRoutingLogWriter, FastAPI]]:
    _set_env(monkeypatch, openai_key=openai_key)
    from app.main import app

    async with _run_lifespan(app):
        recorder = RecordingRoutingLogWriter()
        app.state.routing_log = recorder
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as http_client:
            yield http_client, recorder, app


@pytest_asyncio.fixture
async def with_openai(
    monkeypatch: pytest.MonkeyPatch,
) -> AsyncIterator[tuple[AsyncClient, RecordingRoutingLogWriter, FastAPI]]:
    async with _client(monkeypatch, openai_key=True) as triple:
        yield triple


@pytest_asyncio.fixture
async def without_openai(
    monkeypatch: pytest.MonkeyPatch,
) -> AsyncIterator[tuple[AsyncClient, RecordingRoutingLogWriter, FastAPI]]:
    async with _client(monkeypatch, openai_key=False) as triple:
        yield triple


def _upstream(prompt_tokens: int, total_tokens: int | None = None) -> dict[str, object]:
    return {
        "object": "list",
        "data": [{"object": "embedding", "embedding": [0.1, 0.2], "index": 0}],
        "model": "text-embedding-3-small",
        "usage": {
            "prompt_tokens": prompt_tokens,
            "total_tokens": prompt_tokens if total_tokens is None else total_tokens,
        },
    }


# --- Correlation ids on each routing-log row ---------------------------------


@pytest.mark.unit
async def test_success_row_carries_chat_and_message_ids(
    with_openai: tuple[AsyncClient, RecordingRoutingLogWriter, FastAPI],
) -> None:
    client, recorder, _app = with_openai
    with respx.mock(base_url="https://api.openai.com/v1") as router:
        route = router.post("/embeddings").mock(return_value=httpx.Response(200, json=_upstream(5)))
        response = await client.post(
            "/v1/embeddings", json={"model": "embedding", "input": "hi", **IDS}
        )
    assert response.status_code == 200, response.text
    assert len(recorder.rows) == 1
    row = recorder.rows[0]
    assert row.purpose == "embedding"
    assert str(row.chat_id) == CHAT_ID
    assert str(row.message_id) == MESSAGE_ID
    # The ids are for the routing log only: the provider never sees them.
    upstream_body = json.loads(route.calls[0].request.content)
    assert "lq_ai_chat_id" not in upstream_body
    assert "lq_ai_message_id" not in upstream_body
    assert set(upstream_body) == {"model", "input"}
    # Nor are they echoed on the response.
    body = response.json()
    assert "lq_ai_chat_id" not in body
    assert "lq_ai_message_id" not in body


@pytest.mark.unit
async def test_failure_row_carries_chat_and_message_ids(
    with_openai: tuple[AsyncClient, RecordingRoutingLogWriter, FastAPI],
) -> None:
    client, recorder, _app = with_openai
    with respx.mock(base_url="https://api.openai.com/v1") as router:
        router.post("/embeddings").mock(
            return_value=httpx.Response(500, json={"error": {"message": "boom"}})
        )
        response = await client.post(
            "/v1/embeddings", json={"model": "embedding", "input": "hi", **IDS}
        )
    assert response.status_code == 502
    assert len(recorder.rows) == 1
    row = recorder.rows[0]
    assert row.refusal_reason is not None
    assert row.cost_estimate is None
    assert str(row.chat_id) == CHAT_ID
    assert str(row.message_id) == MESSAGE_ID


@pytest.mark.unit
async def test_unavailable_row_carries_chat_and_message_ids(
    without_openai: tuple[AsyncClient, RecordingRoutingLogWriter, FastAPI],
) -> None:
    client, recorder, _app = without_openai
    response = await client.post(
        "/v1/embeddings", json={"model": "embedding", "input": "hi", **IDS}
    )
    assert response.status_code == 503
    assert len(recorder.rows) == 1
    row = recorder.rows[0]
    assert row.refusal_reason is not None
    assert row.refusal_reason.startswith("adapter_unavailable:")
    assert str(row.chat_id) == CHAT_ID
    assert str(row.message_id) == MESSAGE_ID


@pytest.mark.unit
async def test_unresolved_row_carries_chat_and_message_ids(
    with_openai: tuple[AsyncClient, RecordingRoutingLogWriter, FastAPI],
) -> None:
    client, recorder, _app = with_openai
    response = await client.post("/v1/embeddings", json={"model": "no-such", "input": "hi", **IDS})
    assert response.status_code == 400
    assert len(recorder.rows) == 1
    row = recorder.rows[0]
    assert row.routed_provider == "<unresolved>"
    assert str(row.chat_id) == CHAT_ID
    assert str(row.message_id) == MESSAGE_ID


@pytest.mark.unit
async def test_malformed_ids_leave_the_columns_null_and_the_call_succeeds(
    with_openai: tuple[AsyncClient, RecordingRoutingLogWriter, FastAPI],
) -> None:
    client, recorder, _app = with_openai
    with respx.mock(base_url="https://api.openai.com/v1") as router:
        router.post("/embeddings").mock(return_value=httpx.Response(200, json=_upstream(5)))
        response = await client.post(
            "/v1/embeddings",
            json={
                "model": "embedding",
                "input": "hi",
                "lq_ai_chat_id": "not-a-uuid",
                "lq_ai_message_id": "",
            },
        )
    assert response.status_code == 200, response.text
    assert recorder.rows[0].chat_id is None
    assert recorder.rows[0].message_id is None


@pytest.mark.unit
@pytest.mark.parametrize("field", ["lq_ai_chat_id", "lq_ai_message_id"])
@pytest.mark.parametrize("value", [123, {"id": CHAT_ID}])
async def test_non_string_id_fails_validation_with_400_and_no_row(
    with_openai: tuple[AsyncClient, RecordingRoutingLogWriter, FastAPI],
    field: str,
    value: object,
) -> None:
    """As on chat completions, an id that is not a string is refused at
    request validation: no upstream call and no routing-log row."""

    client, recorder, _app = with_openai
    with respx.mock(base_url="https://api.openai.com/v1", assert_all_called=False) as router:
        route = router.post("/embeddings").mock(return_value=httpx.Response(200, json=_upstream(5)))
        response = await client.post(
            "/v1/embeddings", json={"model": "embedding", "input": "hi", field: value}
        )
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "invalid_request"
    assert not route.called
    assert recorder.rows == []


@pytest.mark.unit
async def test_request_without_ids_is_unchanged(
    with_openai: tuple[AsyncClient, RecordingRoutingLogWriter, FastAPI],
) -> None:
    """A caller that sends no ids gets null columns and the same body keys."""

    client, recorder, _app = with_openai
    with respx.mock(base_url="https://api.openai.com/v1") as router:
        route = router.post("/embeddings").mock(return_value=httpx.Response(200, json=_upstream(5)))
        response = await client.post("/v1/embeddings", json={"model": "embedding", "input": "hi"})
    assert response.status_code == 200, response.text
    row = recorder.rows[0]
    assert row.chat_id is None
    assert row.message_id is None
    assert set(json.loads(route.calls[0].request.content)) == {"model", "input"}
    body = response.json()
    assert set(body) == {
        "object",
        "data",
        "model",
        "usage",
        "routed_provider",
        "routed_inference_tier",
        "cost_estimate",
    }
    assert body["routed_provider"] == "openai-prod"
    assert body["routed_inference_tier"] == 4
    assert response.headers["x-lq-ai-routed-provider"] == "openai-prod"
    assert response.headers["x-lq-ai-routed-inference-tier"] == "4"


# --- Cost estimate on the response -------------------------------------------


@pytest.mark.unit
async def test_priced_model_returns_cost_as_string_matching_the_row(
    with_openai: tuple[AsyncClient, RecordingRoutingLogWriter, FastAPI],
) -> None:
    """50,000 tokens at the example rate of 0.02 USD per million is 0.001:
    eight places on the response, four on the row."""

    client, recorder, _app = with_openai
    with respx.mock(base_url="https://api.openai.com/v1") as router:
        router.post("/embeddings").mock(return_value=httpx.Response(200, json=_upstream(50_000)))
        response = await client.post("/v1/embeddings", json={"model": "embedding", "input": "hi"})
    assert response.status_code == 200, response.text
    body = response.json()
    assert isinstance(body["cost_estimate"], str)
    assert body["cost_estimate"] == "0.00100000"
    assert recorder.rows[0].cost_estimate == Decimal("0.0010")
    assert str(recorder.rows[0].cost_estimate) == "0.0010"


@pytest.mark.unit
async def test_short_query_at_cheapest_rate_returns_non_zero_cost(
    with_openai: tuple[AsyncClient, RecordingRoutingLogWriter, FastAPI],
) -> None:
    """A 20-token query at 0.02 USD per million (the cheapest priced rate
    in the example config) costs 0.0000004: non-zero on the response. The
    routing-log row keeps its four places and stores 0.0000."""

    client, recorder, _app = with_openai
    with respx.mock(base_url="https://api.openai.com/v1") as router:
        router.post("/embeddings").mock(return_value=httpx.Response(200, json=_upstream(20)))
        response = await client.post("/v1/embeddings", json={"model": "embedding", "input": "hi"})
    assert response.status_code == 200, response.text
    assert response.json()["cost_estimate"] == "0.00000040"
    assert Decimal(response.json()["cost_estimate"]) > 0
    assert str(recorder.rows[0].cost_estimate) == "0.0000"


@pytest.mark.unit
async def test_one_token_at_cheapest_rate_is_exact_at_eight_places(
    with_openai: tuple[AsyncClient, RecordingRoutingLogWriter, FastAPI],
) -> None:
    """One token at 0.02 USD per million is 0.00000002 exactly."""

    client, _recorder, _app = with_openai
    with respx.mock(base_url="https://api.openai.com/v1") as router:
        router.post("/embeddings").mock(return_value=httpx.Response(200, json=_upstream(1)))
        response = await client.post("/v1/embeddings", json={"model": "embedding", "input": "hi"})
    assert response.json()["cost_estimate"] == "0.00000002"


@pytest.mark.unit
async def test_cost_is_priced_on_prompt_tokens_not_total_tokens(
    with_openai: tuple[AsyncClient, RecordingRoutingLogWriter, FastAPI],
) -> None:
    """50,000 prompt tokens out of 100,000 total: the input rate applies to
    the prompt tokens, so the cost is 0.001, not 0.002."""

    client, recorder, _app = with_openai
    with respx.mock(base_url="https://api.openai.com/v1") as router:
        router.post("/embeddings").mock(
            return_value=httpx.Response(200, json=_upstream(50_000, total_tokens=100_000))
        )
        response = await client.post("/v1/embeddings", json={"model": "embedding", "input": "hi"})
    assert response.status_code == 200, response.text
    assert response.json()["cost_estimate"] == "0.00100000"
    assert recorder.rows[0].cost_estimate == Decimal("0.0010")
    assert recorder.rows[0].tokens_in == 50_000


@pytest.mark.unit
async def test_finer_rate_rounds_one_token_to_zero_but_stays_priced(
    with_openai: tuple[AsyncClient, RecordingRoutingLogWriter, FastAPI],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """One token at 0.005 USD per million is 0.000000005, which eight
    places round to "0.00000000". The field is present: priced, not
    unpriced."""

    client, _recorder, app = with_openai
    rates = app.state.config_holder.current().cost_tracking.rates
    fine = rates[RATE_KEY].model_copy(update={"input_per_mtok": 0.005})
    monkeypatch.setitem(rates, RATE_KEY, fine)
    with respx.mock(base_url="https://api.openai.com/v1") as router:
        router.post("/embeddings").mock(return_value=httpx.Response(200, json=_upstream(1)))
        response = await client.post("/v1/embeddings", json={"model": "embedding", "input": "hi"})
    assert response.status_code == 200, response.text
    body = response.json()
    assert "cost_estimate" in body
    assert body["cost_estimate"] == "0.00000000"


@pytest.mark.unit
async def test_zero_rate_model_returns_zero_not_absent(
    with_openai: tuple[AsyncClient, RecordingRoutingLogWriter, FastAPI],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A zero rate is a price: the cost is zero, not missing."""

    client, recorder, app = with_openai
    rates = app.state.config_holder.current().cost_tracking.rates
    zero = rates[RATE_KEY].model_copy(update={"input_per_mtok": 0.0, "output_per_mtok": 0.0})
    monkeypatch.setitem(rates, RATE_KEY, zero)
    with respx.mock(base_url="https://api.openai.com/v1") as router:
        router.post("/embeddings").mock(return_value=httpx.Response(200, json=_upstream(50_000)))
        response = await client.post("/v1/embeddings", json={"model": "embedding", "input": "hi"})
    assert response.status_code == 200, response.text
    assert response.json()["cost_estimate"] == "0.00000000"
    assert str(recorder.rows[0].cost_estimate) == "0.0000"


@pytest.mark.unit
async def test_unpriced_model_leaves_cost_out_of_body_and_row(
    with_openai: tuple[AsyncClient, RecordingRoutingLogWriter, FastAPI],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """No rate entry means unpriced: never turned into zero."""

    client, recorder, app = with_openai
    rates = app.state.config_holder.current().cost_tracking.rates
    monkeypatch.delitem(rates, RATE_KEY)
    with respx.mock(base_url="https://api.openai.com/v1") as router:
        router.post("/embeddings").mock(return_value=httpx.Response(200, json=_upstream(50_000)))
        response = await client.post("/v1/embeddings", json={"model": "embedding", "input": "hi"})
    assert response.status_code == 200, response.text
    assert "cost_estimate" not in response.json()
    assert recorder.rows[0].cost_estimate is None
