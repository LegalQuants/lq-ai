"""Pytest fixtures shared across the gateway test suite.

Two fixtures matter:

* :func:`example_env` (autouse=False) — sets the env vars referenced by
  ``gateway.yaml.example`` so :func:`app.config_loader.load_config` succeeds
  in tests. Tests that need it import it explicitly.
* :func:`gateway_config_loaded_app` — yields a FastAPI ``app`` whose
  lifespan has run against the example config, so endpoints depending on
  ``app.state.config`` work. We do this by setting ``GATEWAY_CONFIG_PATH``
  to point at the committed example file and then using FastAPI's lifespan
  entry/exit explicitly via :class:`LifespanManager`.

We intentionally don't autouse the env-var fixture: the ``test_health`` and
``test_main_no_config`` paths cover behaviors that must work *without* it.
"""

from __future__ import annotations

import importlib.util
import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

import pytest
import pytest_asyncio
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

REPO_ROOT = Path(__file__).resolve().parents[2]
EXAMPLE_CONFIG = REPO_ROOT / "gateway.yaml.example"

# #676 — The real AnalyzerEngine needs the optional spacy-model extra.
# Gateway CI installs it from the lock. Tests never download it.
SPACY_MODEL = "en_core_web_lg"
# Either variable turns a missing model from a skip into a failure. GitHub
# Actions sets CI=true in every job, so the gateway job, which owns the
# anonymisation coverage and installs the spacy-model extra, fails
# instead of skipping; LQ_AI_REQUIRE_SPACY_MODEL=1 does the same anywhere else.
REQUIRE_SPACY_MODEL_ENVS = ("CI", "LQ_AI_REQUIRE_SPACY_MODEL")


def spacy_model_installed() -> bool:
    return importlib.util.find_spec(SPACY_MODEL) is not None


def _refuse_spacy_download(model: str, *args: object, **kwargs: object) -> None:
    raise RuntimeError(
        f"a test tried to download the spaCy model {model!r}. Tests never download it: "
        "mark a test that loads the real AnalyzerEngine with @pytest.mark.spacy_model."
    )


def pytest_configure(config: pytest.Config) -> None:
    # Presidio's spaCy engine runs ``spacy.cli.download`` when the model is not
    # installed, which reaches github.com. Without the model, make that fail at
    # once, so an unmarked test that loads the engine names itself instead of
    # hanging on (or quietly depending on) the network.
    if not spacy_model_installed():
        import spacy.cli

        spacy.cli.download = _refuse_spacy_download


def pytest_runtest_setup(item: pytest.Item) -> None:
    if item.get_closest_marker("spacy_model") is None or spacy_model_installed():
        return
    reason = (
        f"spaCy model {SPACY_MODEL} is not installed. Run "
        "`uv sync --frozen --extra dev --extra spacy-model` in gateway/ "
        "(for mirrors, see gateway/README.md)"
    )
    required_by = [
        name
        for name in REQUIRE_SPACY_MODEL_ENVS
        if os.environ.get(name, "").lower() not in {"", "0", "false", "no"}
    ]
    if required_by:
        pytest.fail(f"{reason}, and {required_by[0]} is set", pytrace=False)
    pytest.skip(reason)


@pytest.fixture
def example_env(monkeypatch: pytest.MonkeyPatch) -> None:
    """Satisfy the ``${VAR}`` placeholders in ``gateway.yaml.example``."""

    monkeypatch.setenv("GCP_PROJECT_ID", "test-project")
    monkeypatch.setenv("AWS_REGION", "us-east-1")
    monkeypatch.setenv("AZURE_OPENAI_RESOURCE", "test-openai")
    monkeypatch.setenv("LQ_AI_VERSION", "0.1.0-test")
    monkeypatch.setenv("LOCAL_INFERENCE_ENABLED", "true")
    monkeypatch.setenv("VLLM_ENABLED", "false")
    monkeypatch.setenv("BUDGET_ALERT_EMAIL", "admin@example.com")
    monkeypatch.setenv("OTEL_ENABLED", "false")
    monkeypatch.setenv("OTEL_EXPORTER_OTLP_ENDPOINT", "http://otel-collector:4318")
    monkeypatch.setenv("LANGFUSE_ENABLED", "false")
    monkeypatch.setenv("LANGFUSE_HOST", "http://langfuse:3000")
    # This fixture exercises the explicitly keyless development configuration.
    monkeypatch.setenv("LQ_AI_DEV_MODE", "true")
    # Pin the placeholders that have a `:-default` in gateway.yaml.example too,
    # or the suite silently inherits the developer's shell. `.env.example` tells
    # operators to export OLLAMA_BASE_URL=http://host.docker.internal:11434, and
    # a developer who did that would otherwise have the ollama-local provider
    # point somewhere respx has no mock for — a real failure that reproduces on
    # one machine and not the next. Tests should not read ambient config.
    monkeypatch.setenv("OLLAMA_BASE_URL", "http://ollama:11434")


@asynccontextmanager
async def _run_lifespan(app: FastAPI) -> AsyncIterator[None]:
    """Drive a FastAPI app's lifespan (startup → ``yield`` → shutdown).

    FastAPI's lifespan is an async context manager attached at app
    construction time; entering it runs startup hooks, exiting runs
    shutdown hooks. We expose that here so tests can run real startup.
    """

    async with app.router.lifespan_context(app):
        yield


@pytest_asyncio.fixture
async def gateway_app(monkeypatch: pytest.MonkeyPatch, example_env: None) -> AsyncIterator[FastAPI]:
    """Yield the gateway ``app`` with its lifespan started against the example.

    Importing ``app.main`` is module-scoped on first use (FastAPI is
    idempotent), but we ensure ``GATEWAY_CONFIG_PATH`` is set *before* the
    lifespan runs by setting it inside the fixture.
    """

    monkeypatch.setenv("GATEWAY_CONFIG_PATH", str(EXAMPLE_CONFIG))

    # Import lazily so the env var is set first.
    from app.main import app

    async with _run_lifespan(app):
        yield app


@pytest_asyncio.fixture
async def client(gateway_app: FastAPI) -> AsyncIterator[AsyncClient]:
    """An ``httpx.AsyncClient`` wired to the lifespan-started gateway app."""

    transport = ASGITransport(app=gateway_app)
    async with AsyncClient(transport=transport, base_url="http://test") as http_client:
        yield http_client
