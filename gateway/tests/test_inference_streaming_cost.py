"""A streamed response's last chunk before ``[DONE]`` carries its cost.

The gateway adds one chunk of its own after the provider's last: no
choices, the routed provider and tier, and ``cost_estimate`` as a
fixed-point decimal string at the four places of a non-streamed chat
completion. It is the same cost the routing-log row stores. Every streamed
response carries it, whatever its purpose and whether or not it names a
chat. A stream with no cost (unpriced route, or no usage block), an error
frame and an empty stream carry none, and no provider value can set it.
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

from app.anonymization.engine import Anonymizer
from app.anonymization.mapper import PseudonymMapper
from app.api.inference import _stream_openai_sse
from app.config import CostRateEntry, GatewayConfig, ProviderConfig
from app.providers.base import ProviderHTTPError
from app.providers.openai_schema import (
    ChatCompletionChunk,
    ChatCompletionChunkChoice,
    ChatCompletionDelta,
    ChatCompletionRequest,
    ChatCompletionUsage,
)
from app.router import ResolvedTarget
from app.routing_log import RecordingRoutingLogWriter

REPO_ROOT = Path(__file__).resolve().parents[2]
EXAMPLE_CONFIG = REPO_ROOT / "gateway.yaml.example"
ANTHROPIC_URL = "https://api.anthropic.com/v1/messages"
DONE = b"data: [DONE]\n\n"


def _config(*, priced: bool = True) -> GatewayConfig:
    provider = ProviderConfig(
        name="anthropic-prod",
        type="anthropic",
        base_url="https://anthropic-prod.example.com",
        api_key_env="ANTHROPIC_PROD_API_KEY",
        tier=4,
        models=["claude-opus-4-7"],
    )
    rates = (
        {
            "anthropic-prod/claude-opus-4-7": CostRateEntry(
                input_per_mtok=10.0, output_per_mtok=30.0
            ).model_dump(exclude_none=True)
        }
        if priced
        else {}
    )
    return GatewayConfig.model_validate(
        {
            "providers": [provider.model_dump(exclude_none=True)],
            "model_aliases": {},
            "cost_tracking": {"rates": rates},
        }
    )


def _target(config: GatewayConfig) -> ResolvedTarget:
    return ResolvedTarget(
        provider=config.providers[0],
        native_model="claude-opus-4-7",
        routed_inference_tier=4,
        role="primary",
    )


def _request(**extra: object) -> ChatCompletionRequest:
    return ChatCompletionRequest(
        model="smart",
        messages=[{"role": "user", "content": "hi"}],  # type: ignore[list-item]
        stream=True,
        **extra,  # type: ignore[arg-type]
    )


def _chunk(
    content: str,
    *,
    finish: bool = False,
    usage: ChatCompletionUsage | None = None,
) -> ChatCompletionChunk:
    return ChatCompletionChunk(
        id="chunk-1",
        created=1_700_000_000,
        model="claude-opus-4-7",
        choices=[
            ChatCompletionChunkChoice(
                index=0,
                delta=ChatCompletionDelta(content=content),
                finish_reason="stop" if finish else None,
            )
        ],
        usage=usage,
    )


# 1,000 tokens in at 10 and 500 out at 30 per million: 0.01 + 0.015.
_USAGE = ChatCompletionUsage(prompt_tokens=1_000, completion_tokens=500, total_tokens=1_500)


def _upstream(*chunks: ChatCompletionChunk) -> AsyncIterator[ChatCompletionChunk]:
    async def gen() -> AsyncIterator[ChatCompletionChunk]:
        for chunk in chunks:
            yield chunk

    return gen()


async def _frames(
    chunks: AsyncIterator[ChatCompletionChunk],
    *,
    config: GatewayConfig,
    recorder: RecordingRoutingLogWriter,
    chat_request: ChatCompletionRequest | None = None,
    **kwargs: object,
) -> list[bytes]:
    return [
        frame
        async for frame in _stream_openai_sse(
            chunks,
            target=_target(config),
            config=config,
            chat_request=chat_request or _request(),
            log_writer=recorder,
            request_id="req-stream-cost",
            **kwargs,  # type: ignore[arg-type]
        )
    ]


def _payloads(frames: list[bytes]) -> list[dict[str, object]]:
    return [json.loads(f.removeprefix(b"data: ").strip()) for f in frames if f != DONE]


def _with_cost(frames: list[bytes]) -> list[dict[str, object]]:
    return [p for p in _payloads(frames) if "cost_estimate" in p]


@pytest.mark.unit
async def test_last_chunk_before_done_carries_the_cost_as_a_string() -> None:
    config = _config()
    recorder = RecordingRoutingLogWriter()

    frames = await _frames(
        _upstream(_chunk("Hello"), _chunk(" world", finish=True, usage=_USAGE)),
        config=config,
        recorder=recorder,
    )

    assert frames[-1] == DONE
    payloads = _payloads(frames)
    assert [p for p in payloads[:-1] if "cost_estimate" in p] == []
    last = payloads[-1]
    assert last["cost_estimate"] == "0.0250"
    assert last["choices"] == []
    assert last["routed_provider"] == "anthropic-prod"
    assert last["routed_inference_tier"] == 4
    assert last["id"] == "chunk-1"
    assert "usage" not in last
    assert len(recorder.rows) == 1
    assert recorder.rows[0].cost_estimate == Decimal(last["cost_estimate"])  # type: ignore[arg-type]


@pytest.mark.unit
async def test_cost_keeps_four_places_and_is_never_exponent_form() -> None:
    """One token in and one out: 0.00004, which four places give as 0.0000."""

    config = _config()
    frames = await _frames(
        _upstream(
            _chunk(
                "x",
                finish=True,
                usage=ChatCompletionUsage(prompt_tokens=1, completion_tokens=1, total_tokens=2),
            )
        ),
        config=config,
        recorder=RecordingRoutingLogWriter(),
    )

    assert [p["cost_estimate"] for p in _with_cost(frames)] == ["0.0000"]


@pytest.mark.unit
async def test_every_streamed_response_carries_it_not_only_chat_turns() -> None:
    """No chat or message id and a purpose other than ``chat``."""

    frames = await _frames(
        _upstream(_chunk("ok", finish=True, usage=_USAGE)),
        config=_config(),
        recorder=RecordingRoutingLogWriter(),
        chat_request=_request(lq_ai_purpose="judge_paraphrase"),
    )

    assert [p["cost_estimate"] for p in _with_cost(frames)] == ["0.0250"]


@pytest.mark.unit
async def test_unpriced_route_adds_no_chunk_and_no_cost() -> None:
    recorder = RecordingRoutingLogWriter()
    frames = await _frames(
        _upstream(_chunk("Hello"), _chunk(" world", finish=True, usage=_USAGE)),
        config=_config(priced=False),
        recorder=recorder,
    )

    assert _with_cost(frames) == []
    assert len(frames) == 3  # the two provider chunks and [DONE]
    assert recorder.rows[0].cost_estimate is None


@pytest.mark.unit
async def test_stream_without_usage_carries_no_cost() -> None:
    """No usage block, no tokens to price: absent, not zero."""

    frames = await _frames(
        _upstream(_chunk("Hello", finish=True)),
        config=_config(),
        recorder=RecordingRoutingLogWriter(),
    )

    assert _with_cost(frames) == []
    assert len(frames) == 2


@pytest.mark.unit
async def test_usage_on_an_earlier_chunk_only_gives_no_cost() -> None:
    """The cost is read from the provider's last chunk alone."""

    recorder = RecordingRoutingLogWriter()
    frames = await _frames(
        _upstream(_chunk("Hello", usage=_USAGE), _chunk(" world", finish=True)),
        config=_config(),
        recorder=recorder,
    )

    assert _with_cost(frames) == []
    assert len(frames) == 3
    assert recorder.rows[0].cost_estimate is None


@pytest.mark.unit
async def test_usage_on_several_chunks_uses_the_last() -> None:
    small = ChatCompletionUsage(prompt_tokens=10, completion_tokens=10, total_tokens=20)
    recorder = RecordingRoutingLogWriter()
    frames = await _frames(
        _upstream(_chunk("Hello", usage=small), _chunk(" world", finish=True, usage=_USAGE)),
        config=_config(),
        recorder=recorder,
    )

    assert [p["cost_estimate"] for p in _with_cost(frames)] == ["0.0250"]
    assert recorder.rows[0].cost_estimate == Decimal("0.0250")


@pytest.mark.unit
async def test_cost_chunk_carries_no_applied_skills() -> None:
    frames = await _frames(
        _upstream(_chunk("Hello", finish=True, usage=_USAGE)),
        config=_config(),
        recorder=RecordingRoutingLogWriter(),
        applied_skills=["nda-review"],
    )

    payloads = _payloads(frames)
    assert payloads[0]["lq_ai_applied_skills"] == ["nda-review"]
    assert payloads[-1]["cost_estimate"] == "0.0250"
    assert "lq_ai_applied_skills" not in payloads[-1]


@pytest.mark.unit
async def test_mid_stream_error_frame_carries_no_cost() -> None:
    async def failing() -> AsyncIterator[ChatCompletionChunk]:
        yield _chunk("partial", usage=_USAGE)
        raise ProviderHTTPError("upstream went away", upstream_status=502)

    frames = await _frames(failing(), config=_config(), recorder=RecordingRoutingLogWriter())

    assert frames[-1] == DONE
    assert any("error" in p for p in _payloads(frames))
    assert _with_cost(frames) == []


@pytest.mark.unit
async def test_empty_stream_carries_no_cost() -> None:
    frames = await _frames(_upstream(), config=_config(), recorder=RecordingRoutingLogWriter())

    assert any("error" in p for p in _payloads(frames))
    assert _with_cost(frames) == []


@pytest.mark.unit
@pytest.mark.parametrize("sent", ["999.0000", "not a number", 12.5, {"usd": 1}])
def test_a_provider_value_is_discarded_and_does_not_drop_the_chunk(sent: object) -> None:
    """An upstream chunk is validated into this model by the OpenAI-style
    adapters. Whatever it says its cost is, the field stays empty and the
    chunk (with its content) still validates."""

    chunk = ChatCompletionChunk.model_validate(
        {
            "id": "c",
            "created": 1,
            "model": "m",
            "choices": [{"index": 0, "delta": {"content": "kept"}}],
            "cost_estimate": sent,
        }
    )

    assert chunk.cost_estimate is None
    assert chunk.choices[0].delta.content == "kept"
    assert "cost_estimate" not in chunk.model_dump(mode="json", exclude_none=True)


@pytest.mark.unit
@pytest.mark.parametrize("priced", [True, False])
async def test_only_the_gateway_cost_reaches_the_wire(priced: bool) -> None:
    upstream = [
        ChatCompletionChunk.model_validate(
            {
                "id": "c",
                "created": 1,
                "model": "claude-opus-4-7",
                "choices": [{"index": 0, "delta": {"content": "hi"}, "finish_reason": "stop"}],
                "usage": _USAGE.model_dump(),
                "cost_estimate": "999.0000",
            }
        )
    ]

    frames = await _frames(
        _upstream(*upstream),
        config=_config(priced=priced),
        recorder=RecordingRoutingLogWriter(),
    )

    expected = ["0.0250"] if priced else []
    assert [p["cost_estimate"] for p in _with_cost(frames)] == expected


class _NoEntitiesAnalyzer:
    def analyze(self, *, text: str, language: str = "en", **_kwargs: object) -> list[object]:
        return []


@pytest.mark.unit
async def test_cost_chunk_follows_the_rehydrated_tail() -> None:
    mapper = PseudonymMapper()
    mapper.assign("PERSON", "Alice Example")
    anonymizer = Anonymizer(analyzer=_NoEntitiesAnalyzer())  # type: ignore[arg-type]

    frames = await _frames(
        _upstream(_chunk("PERSON", finish=True, usage=_USAGE)),
        config=_config(),
        recorder=RecordingRoutingLogWriter(),
        anon_mapper=mapper,
        anonymizer=anonymizer,
    )

    payloads = _payloads(frames)
    tail, cost = payloads[-2], payloads[-1]
    assert tail["choices"][0]["delta"]["content"] == "PERSON"  # type: ignore[index]
    assert "cost_estimate" not in tail
    assert cost["cost_estimate"] == "0.0250"


@pytest.mark.unit
async def test_row_is_written_before_the_cost_chunk_is_read() -> None:
    """A caller that stops reading at the cost chunk still leaves the row."""

    recorder = RecordingRoutingLogWriter()
    gen = _stream_openai_sse(
        _upstream(_chunk("Hello", finish=True, usage=_USAGE)),
        target=_target(_config()),
        config=_config(),
        chat_request=_request(),
        log_writer=recorder,
        request_id="req-stop-at-cost",
    )
    try:
        async for frame in gen:
            if b"cost_estimate" in frame:
                break
    finally:
        await gen.aclose()

    assert len(recorder.rows) == 1
    assert recorder.rows[0].cost_estimate == Decimal("0.0250")


# --- Through the app ----------------------------------------------------------


@asynccontextmanager
async def _run_lifespan(app: FastAPI) -> AsyncIterator[None]:
    async with app.router.lifespan_context(app):
        yield


@pytest_asyncio.fixture
async def streaming_client(monkeypatch: pytest.MonkeyPatch) -> AsyncIterator[AsyncClient]:
    monkeypatch.setenv("LQ_AI_DEV_MODE", "true")
    monkeypatch.setenv("GATEWAY_CONFIG_PATH", str(EXAMPLE_CONFIG))
    monkeypatch.setenv("GCP_PROJECT_ID", "test-project")
    monkeypatch.setenv("AWS_REGION", "us-east-1")
    monkeypatch.setenv("AZURE_OPENAI_RESOURCE", "test-openai")
    monkeypatch.setenv("LQ_AI_VERSION", "0.1.0-test")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-test-fake")
    monkeypatch.delenv("DATABASE_URL", raising=False)

    from app.main import app

    async with _run_lifespan(app):
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as http_client:
            yield http_client


@pytest.mark.integration
@respx.mock
async def test_streamed_completion_ends_with_its_cost(streaming_client: AsyncClient) -> None:
    sse_body = (
        "event: message_start\n"
        'data: {"type":"message_start","message":{"id":"msg_ok",'
        '"model":"claude-opus-4-7","usage":{"input_tokens":3,"output_tokens":0}}}\n\n'
        "event: content_block_delta\n"
        'data: {"type":"content_block_delta","index":0,'
        '"delta":{"type":"text_delta","text":"hi"}}\n\n'
        "event: message_delta\n"
        'data: {"type":"message_delta","delta":{"stop_reason":"end_turn"},'
        '"usage":{"output_tokens":1}}\n\n'
        "event: message_stop\n"
        'data: {"type":"message_stop"}\n\n'
    )
    respx.post(ANTHROPIC_URL).mock(
        return_value=httpx.Response(
            200, text=sse_body, headers={"content-type": "text/event-stream"}
        )
    )

    response = await streaming_client.post(
        "/v1/chat/completions",
        json={"model": "smart", "messages": [{"role": "user", "content": "ping"}], "stream": True},
    )

    frames = [f.removeprefix("data: ").strip() for f in response.text.split("\n\n") if f.strip()]
    assert frames[-1] == "[DONE]"
    last = json.loads(frames[-2])
    # 3 in at 15 and 1 out at 75 per million (gateway.yaml.example): 0.00012.
    assert last["cost_estimate"] == "0.0001"
    assert last["choices"] == []
    assert all("cost_estimate" not in json.loads(f) for f in frames[:-2])
