"""The Compose files hand the ingest worker its parse timeout.

The setting was called ``LQ_AI_DOCLING_TIMEOUT_SECONDS`` before Docling was
removed (ADR 0026). An operator's existing ``.env`` must keep working.
"""

from __future__ import annotations

from pathlib import Path

import pytest
import yaml

from app.config import Settings

_REPO_ROOT = Path(__file__).resolve().parents[2]


@pytest.mark.unit
@pytest.mark.parametrize("name", ["docker-compose.yml", "docker-compose.release.yml"])
def test_ingest_worker_gets_the_parse_timeout(name: str) -> None:
    compose = yaml.safe_load((_REPO_ROOT / name).read_text())
    environment = compose["services"]["ingest-worker"]["environment"]

    assert environment["LQ_AI_PARSE_TIMEOUT_SECONDS"] == (
        "${LQ_AI_PARSE_TIMEOUT_SECONDS:-${LQ_AI_DOCLING_TIMEOUT_SECONDS:-300}}"
    )
    assert "lq_ai_parse_timeout_seconds" in Settings.model_fields
    assert "LQ_AI_DOCLING_ENABLED" not in environment
