"""The production settings path consumes file secrets once per process."""

from pathlib import Path

import pytest

from app.config import Settings, get_settings, require_gateway_credential
from app.mounted_secrets import InvalidSecretFile, SecretSourceConflict


def test_worker_and_api_share_cached_credential(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    path = tmp_path / "key"
    path.write_text("first\r\n")
    path.chmod(0o600)
    monkeypatch.setenv("LQ_AI_GATEWAY_KEY_FILE", str(path))
    monkeypatch.setenv("LQ_AI_GATEWAY_KEY", "")
    get_settings.cache_clear()
    try:
        settings = get_settings()
        require_gateway_credential(settings)
        assert settings.lq_ai_gateway_key == "first"
        assert "lq_ai_gateway_key" not in settings.model_dump()
        assert "lq_ai_gateway_key=" not in repr(settings)
        path.write_text("second")
        assert get_settings().lq_ai_gateway_key == "first"
        get_settings.cache_clear()
        assert get_settings().lq_ai_gateway_key == "second"
    finally:
        get_settings.cache_clear()


def test_configuration_errors_do_not_include_settings_input(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("LQ_AI_GATEWAY_KEY", "synthetic-direct-canary")
    monkeypatch.setenv("LQ_AI_GATEWAY_KEY_FILE", "/private/synthetic-mount")
    with pytest.raises(SecretSourceConflict) as failure:
        Settings()
    assert "synthetic" not in str(failure.value)
    assert failure.value.__context__ is None
    monkeypatch.setenv("LQ_AI_GATEWAY_KEY", "")
    with pytest.raises(InvalidSecretFile) as missing:
        Settings()
    assert "synthetic" not in str(missing.value)
    assert missing.value.__context__ is None


def test_production_startup_requires_key(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("LQ_AI_GATEWAY_KEY", "")
    monkeypatch.delenv("LQ_AI_GATEWAY_KEY_FILE", raising=False)
    monkeypatch.setenv("LQ_AI_DEV_MODE", "false")
    with pytest.raises(RuntimeError, match="Configure LQ_AI_GATEWAY_KEY"):
        require_gateway_credential(Settings(_env_file=None))  # type: ignore[call-arg]
