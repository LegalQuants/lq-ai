"""The release manifest and ingest worker can be upgraded independently (ADR 0026)."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
from pathlib import Path
from unittest.mock import patch

import pytest
import yaml

from app.config import Settings
from app.workers import document_pipeline

_REPO_ROOT = Path(__file__).resolve().parents[2]
_RELEASE = "docker-compose.release.yml"
_RECIPES = ("docker-compose.yml", _RELEASE)
_TIMEOUT = "LQ_AI_PARSE_TIMEOUT_SECONDS"
_OLD_TIMEOUT = "LQ_AI_DOCLING_TIMEOUT_SECONDS"
_OLD_SWITCH = "LQ_AI_DOCLING_ENABLED"
_CASES = [
    ({}, 300),
    ({_OLD_TIMEOUT: "450", _OLD_SWITCH: "false"}, 450),
    ({_TIMEOUT: "510"}, 510),
    ({_TIMEOUT: "600", _OLD_TIMEOUT: "450", _OLD_SWITCH: "true"}, 600),
]
pytestmark = pytest.mark.unit


@pytest.mark.parametrize("name", _RECIPES)
def test_ingest_worker_gets_the_parse_timeout(name: str) -> None:
    """Keep the wiring check even on hosts without Docker Compose."""
    compose = yaml.safe_load((_REPO_ROOT / name).read_text())
    environment = compose["services"]["ingest-worker"]["environment"]

    assert environment[_TIMEOUT] == (
        "${LQ_AI_PARSE_TIMEOUT_SECONDS:-${LQ_AI_DOCLING_TIMEOUT_SECONDS:-300}}"
    )
    if name == _RELEASE:
        assert environment[_OLD_SWITCH] == "false"
        assert environment[_OLD_TIMEOUT] == environment[_TIMEOUT]
    else:
        assert _OLD_SWITCH not in environment
        assert _OLD_TIMEOUT not in environment


@pytest.mark.parametrize(("environment", "seconds"), _CASES)
def test_new_worker_accepts_legacy_environment(
    environment: dict[str, str], seconds: int, monkeypatch: pytest.MonkeyPatch
) -> None:
    """An image-only upgrade keeps the old manifest's environment and both deadlines."""
    with patch.dict(os.environ, environment, clear=True):
        settings = Settings(_env_file=None)  # type: ignore[call-arg]
    assert settings.lq_ai_parse_timeout_seconds == seconds

    # arq reads class attributes at startup. Rebuild them without leaking state to other tests.
    class Worker(document_pipeline.WorkerSettings):
        pass

    monkeypatch.setattr(document_pipeline, "get_settings", lambda: settings)
    monkeypatch.setattr(document_pipeline, "WorkerSettings", Worker)
    document_pipeline._populate_class_attrs()
    assert vars(Worker)["job_timeout"] == seconds + 60
    assert Worker.settings_dict()["job_timeout"] == seconds + 60


@pytest.fixture(scope="module")
def compose_cli() -> str:
    docker = shutil.which("docker")
    if (
        docker is None
        or subprocess.run([docker, "compose", "version"], capture_output=True).returncode
    ):
        pytest.skip("Docker Compose CLI unavailable")
    return docker


@pytest.mark.parametrize("recipe", _RECIPES)
@pytest.mark.parametrize(("environment", "seconds"), _CASES)
def test_rendered_worker_environment(
    recipe: str, environment: dict[str, str], seconds: int, compose_cli: str, tmp_path: Path
) -> None:
    """A new release manifest must also configure an older, independently pinned image."""
    env_file = tmp_path / "deployment.env"
    env_file.write_text(
        "POSTGRES_PASSWORD=disposable-password\n"
        "JWT_SECRET=disposable-jwt-secret\n"
        "LQ_AI_IMAGE_TAG=v0.9.0\n"
        + "".join(f"{key}={value}\n" for key, value in environment.items())
    )
    config = subprocess.run(
        [
            compose_cli,
            "compose",
            "--env-file",
            str(env_file),
            "-f",
            str(_REPO_ROOT / recipe),
            "config",
            "--format",
            "json",
        ],
        env={"PATH": os.environ["PATH"], "HOME": str(Path.home())},
        capture_output=True,
        text=True,
        check=True,
    )
    worker = json.loads(config.stdout)["services"]["ingest-worker"]
    forwarded = worker["environment"]
    assert forwarded[_TIMEOUT] == str(seconds)
    if recipe == _RELEASE:
        assert worker["image"].endswith(":v0.9.0")
        assert forwarded[_OLD_SWITCH] == "false"
        assert forwarded[_OLD_TIMEOUT] == str(seconds)
