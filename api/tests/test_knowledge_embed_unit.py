"""Unit tests for the C6 embedding module.

Targets the helpers that don't require a live DB or gateway: token
counting, vector formatting, batch packing, and the request_embedding_*
functions against a respx-mocked GatewayClient.
"""

from __future__ import annotations

import logging
import math
import uuid
from typing import Any, cast

import httpx
import pytest
import respx

from app.clients.gateway import GatewayClient
from app.errors import GatewayInvalidResponse
from app.knowledge.embed import (
    DEFAULT_EMBEDDING_MODEL,
    EMBEDDING_DIMENSION,
    _batched as batched,
    _format_vector,
    count_tokens,
    prepare_storage_embedding,
    request_embedding_vector,
    request_embedding_vectors,
)
from app.main import app
from app.models.document import DocumentChunk
from app.workers.queue import enqueue_embed_job

GATEWAY_BASE = "http://test-gateway"
GATEWAY_KEY = "test-gw-key"


# --- Token counting -----------------------------------------------------


@pytest.mark.unit
def test_count_tokens_returns_positive() -> None:
    """C6: count_tokens returns a positive int for non-empty input."""

    n = count_tokens("Hello, world.")
    assert n > 0


@pytest.mark.unit
def test_count_tokens_empty_string_returns_zero_or_one() -> None:
    """C6: empty input is permitted (the fallback path returns 1; tiktoken
    returns 0). Either is acceptable for downstream summation."""

    n = count_tokens("")
    assert n >= 0


@pytest.mark.unit
def test_count_tokens_grows_with_input() -> None:
    """C6: longer text produces strictly more tokens (monotonic)."""

    short = count_tokens("Hello")
    long = count_tokens("Hello, this is a much longer string with more words.")
    assert long > short


# --- Vector formatting --------------------------------------------------


@pytest.mark.unit
def test_format_vector_simple() -> None:
    """C6: pgvector textual form."""

    assert _format_vector([1.0, 2.0, 3.0]) == "[1.0,2.0,3.0]"


@pytest.mark.unit
def test_format_vector_handles_negatives_and_zero() -> None:
    """C6: zero and negative values format correctly."""

    assert _format_vector([-1.0, 0.0, 1.0]) == "[-1.0,0.0,1.0]"


@pytest.mark.unit
def test_embedding_dimension_matches_column_type() -> None:
    """C6: EMBEDDING_DIMENSION is 1536 — matches the vector(1536) column."""

    assert EMBEDDING_DIMENSION == 1536


@pytest.mark.unit
def test_zero_padding_preserves_native_values_and_cosine() -> None:
    left = [0.6, -0.8] + [0.0] * 766
    right = [0.8, 0.6] + [0.0] * 766
    padded_left = prepare_storage_embedding(left)
    padded_right = prepare_storage_embedding(right)
    assert len(padded_left) == EMBEDDING_DIMENSION
    assert padded_left[:768] == left
    assert padded_left[768:] == [0.0] * 768
    assert len(left) == 768  # caller data stays native

    def cosine(a: list[float], b: list[float]) -> float:
        return sum(x * y for x, y in zip(a, b, strict=True)) / (
            math.sqrt(sum(x * x for x in a)) * math.sqrt(sum(y * y for y in b))
        )

    assert cosine(left, right) == pytest.approx(cosine(padded_left, padded_right))
    native = [0.25] * EMBEDDING_DIMENSION
    assert prepare_storage_embedding(native) == native


@pytest.mark.unit
@pytest.mark.parametrize("vector", [[], [1.0] * 1537, [float("nan")], [float("inf")]])
def test_invalid_storage_vectors_are_rejected(vector: list[float]) -> None:
    with pytest.raises(GatewayInvalidResponse):
        prepare_storage_embedding(vector)


# --- Batching -----------------------------------------------------------


class _FakeChunk:
    """Stand-in for DocumentChunk for batching tests — we don't need
    SQLAlchemy attributes, just `content`."""

    def __init__(self, content: str) -> None:
        self.content = content


@pytest.mark.unit
def test_batched_groups_within_size_limit() -> None:
    """C6: batches respect the per-batch chunk count cap."""

    # 200 small chunks should batch into multiple groups (default 64
    # per batch).
    chunks = cast("list[DocumentChunk]", [_FakeChunk(f"chunk{idx}") for idx in range(200)])
    batches = list(batched(chunks))
    assert all(len(batch) <= 64 for batch in batches)
    assert sum(len(b) for b in batches) == 200


@pytest.mark.unit
def test_batched_respects_char_cap() -> None:
    """C6: a single very-large chunk forces a tighter batch."""

    huge_content = "x" * 50_000  # well into the cap
    chunks = cast("list[DocumentChunk]", [_FakeChunk(huge_content) for _ in range(3)])
    batches = list(batched(chunks))
    # Each big chunk roughly fills its own batch (60K cap).
    assert len(batches) >= 2


@pytest.mark.unit
def test_batched_empty_input() -> None:
    """C6: empty input yields no batches."""

    assert list(batched([])) == []


# --- request_embedding_vector(s) against mocked gateway ----------------


def _embedding_payload(vectors: list[list[float]]) -> dict[str, Any]:
    """Build an OpenAI-shaped /v1/embeddings response."""

    return {
        "object": "list",
        "data": [
            {"object": "embedding", "embedding": vec, "index": idx}
            for idx, vec in enumerate(vectors)
        ],
        "model": "text-embedding-3-small",
        "usage": {"prompt_tokens": 5, "total_tokens": 5},
    }


@pytest.mark.unit
async def test_request_embedding_vector_happy_path() -> None:
    """C6: single-input embedding returns the vector verbatim."""

    expected = [0.1, 0.2, 0.3, 0.4]
    with respx.mock(base_url=GATEWAY_BASE) as router:
        router.post("/v1/embeddings").mock(
            return_value=httpx.Response(200, json=_embedding_payload([expected]))
        )
        gateway = GatewayClient(GATEWAY_BASE, GATEWAY_KEY)
        try:
            vector = await request_embedding_vector("Hello world", gateway=gateway)
        finally:
            await gateway.aclose()
        assert vector == expected


@pytest.mark.unit
async def test_request_embedding_vector_empty_data_raises() -> None:
    """C6: a payload with empty data raises GatewayInvalidResponse."""

    with respx.mock(base_url=GATEWAY_BASE) as router:
        router.post("/v1/embeddings").mock(
            return_value=httpx.Response(
                200,
                json={
                    "object": "list",
                    "data": [],
                    "model": "x",
                    "usage": {"prompt_tokens": 0, "total_tokens": 0},
                },
            )
        )
        gateway = GatewayClient(GATEWAY_BASE, GATEWAY_KEY)
        try:
            with pytest.raises(GatewayInvalidResponse):
                await request_embedding_vector("Hello", gateway=gateway)
        finally:
            await gateway.aclose()


@pytest.mark.unit
async def test_request_embedding_vectors_batch() -> None:
    """C6: a batch request returns a list of vectors, one per input."""

    expected = [[0.1, 0.2], [0.3, 0.4], [0.5, 0.6]]
    with respx.mock(base_url=GATEWAY_BASE) as router:
        router.post("/v1/embeddings").mock(
            return_value=httpx.Response(200, json=_embedding_payload(expected))
        )
        gateway = GatewayClient(GATEWAY_BASE, GATEWAY_KEY)
        try:
            vectors = await request_embedding_vectors(["a", "b", "c"], gateway=gateway)
        finally:
            await gateway.aclose()
        assert vectors == expected


@pytest.mark.unit
async def test_request_embedding_vectors_count_mismatch_raises() -> None:
    """C6: gateway returning a different number of vectors than inputs raises."""

    expected = [[0.1, 0.2]]
    with respx.mock(base_url=GATEWAY_BASE) as router:
        router.post("/v1/embeddings").mock(
            return_value=httpx.Response(200, json=_embedding_payload(expected))
        )
        gateway = GatewayClient(GATEWAY_BASE, GATEWAY_KEY)
        try:
            with pytest.raises(GatewayInvalidResponse):
                await request_embedding_vectors(["a", "b", "c"], gateway=gateway)
        finally:
            await gateway.aclose()


@pytest.mark.unit
async def test_request_embedding_vectors_sorts_by_index() -> None:
    """C6: the gateway may return entries out of order; we sort by ``index``."""

    payload = {
        "object": "list",
        "data": [
            {"object": "embedding", "embedding": [3.0], "index": 2},
            {"object": "embedding", "embedding": [1.0], "index": 0},
            {"object": "embedding", "embedding": [2.0], "index": 1},
        ],
        "model": "x",
        "usage": {"prompt_tokens": 0, "total_tokens": 0},
    }
    with respx.mock(base_url=GATEWAY_BASE) as router:
        router.post("/v1/embeddings").mock(return_value=httpx.Response(200, json=payload))
        gateway = GatewayClient(GATEWAY_BASE, GATEWAY_KEY)
        try:
            vectors = await request_embedding_vectors(["a", "b", "c"], gateway=gateway)
        finally:
            await gateway.aclose()
        assert vectors == [[1.0], [2.0], [3.0]]


@pytest.mark.unit
async def test_request_embedding_vectors_empty_input() -> None:
    """C6: empty input list short-circuits — no gateway call made."""

    with respx.mock(base_url=GATEWAY_BASE) as router:
        # No mock configured — if a request is made, it'll fail.
        gateway = GatewayClient(GATEWAY_BASE, GATEWAY_KEY)
        try:
            vectors = await request_embedding_vectors([], gateway=gateway)
        finally:
            await gateway.aclose()
        assert vectors == []
        assert not router.calls


@pytest.mark.unit
def test_default_embedding_model_is_alias() -> None:
    """C6: the backend asks for the alias 'embedding' so operators can
    repoint without changing application code."""

    assert DEFAULT_EMBEDDING_MODEL == "embedding"


# --- When the embed job can't be queued ---------------------------------


@pytest.mark.unit
async def test_failed_embed_enqueue_does_not_promise_a_repair(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """No search writes missing vectors, so the warning and the API must not say one will."""

    with caplog.at_level(logging.WARNING, logger="app.workers.queue"):
        assert await enqueue_embed_job(uuid.uuid4()) is False
    [warning] = [r for r in caplog.records if getattr(r, "event", "") == "embed_enqueue_failed"]
    assert "embed-on-read" not in warning.getMessage()
    assert "chunks without vectors stay keyword-only" in warning.getMessage()

    attach = app.openapi()["paths"]["/api/v1/knowledge-bases/{kb_id}/files"]["post"]
    assert "embed-on-read" not in attach["description"]
    assert "a search does not write the missing vectors" in attach["description"]
    assert "a new autonomous session per enabled watch" in attach["description"]
    assert "even if queuing the embedding job fails" in attach["description"]
    assert "disable any watches that should not run" in attach["description"]
    assert "Reattachment sets a new `attached_at`" in attach["description"]
    assert "After its first run sets a baseline" in attach["description"]
    assert "process an ordinary upload again even with watches disabled" in attach["description"]
    assert "excludes files referenced by autonomous artifacts" in attach["description"]
    assert "check the destination's schedules" in attach["description"]
