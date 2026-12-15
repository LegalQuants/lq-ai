"""The release manifest must select a credential-aware gateway before it serves."""

import subprocess
from pathlib import Path

import yaml


def test_release_command_requires_compatible_entrypoint(tmp_path: Path) -> None:
    repo = Path(__file__).resolve().parents[2]
    manifest = yaml.safe_load((repo / "docker-compose.release.yml").read_text())
    command = manifest["services"]["gateway"]["command"]
    server = tmp_path / "uvicorn"
    server.write_text('#!/bin/sh\nprintf "%s\\n" "$@"\n')
    server.chmod(0o700)
    env = {"PATH": str(tmp_path), "GATEWAY_CONFIG_PATH": "/fixture/gateway.yaml"}

    # Legacy entrypoints pass the manifest command directly to exec.
    legacy = subprocess.run(
        ["/bin/sh", "-c", 'exec "$@"', "legacy", *command], env=env, capture_output=True
    )
    assert legacy.returncode == 127
    current = subprocess.run(
        ["/bin/sh", str(repo / "gateway/entrypoint.sh"), *command],
        env=env,
        capture_output=True,
        text=True,
        check=True,
    )
    assert current.stdout.splitlines()[-5:] == [
        "app.main:app",
        "--host",
        "0.0.0.0",
        "--port",
        "8001",
    ]
