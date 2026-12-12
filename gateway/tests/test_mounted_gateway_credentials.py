"""Exercise startup-bound credentials through production request and adapter paths."""

from pathlib import Path

import httpx
import pytest
from cryptography.fernet import Fernet, InvalidToken

from app import cli
from app.config import ProviderConfig
from app.main import app, build_adapter
from app.model_discovery import ModelDiscoverer
from app.mounted_secrets import InvalidSecretFile
from app.provider_keys import _safe_last4
from app.secrets import (
    MASTER_KEY_ENV,
    MasterKeyMissing,
    ProviderKeyResolver,
    encrypt_value,
    generate_master_key,
)


def mount(tmp_path: Path, name: str, value: str, monkeypatch: pytest.MonkeyPatch) -> Path:
    path = tmp_path / name
    path.write_text(value)
    path.chmod(0o600)
    monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv(f"{name}_FILE", str(path))
    return path


async def test_file_only_lifespan(
    tmp_path: Path, example_env: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    config = tmp_path / "gateway.yaml"
    source = Path(__file__).resolve().parents[2] / "gateway.yaml.example"
    config.write_text(
        source.read_text().replace("api_key_env: LQ_AI_GATEWAY_KEY", "api_key_env: INBOUND_KEY")
    )
    monkeypatch.setenv("GATEWAY_CONFIG_PATH", str(config))
    monkeypatch.setenv("LQ_AI_DEV_MODE", "false")
    inbound = mount(tmp_path, "INBOUND_KEY", "fixture-inbound\r\n", monkeypatch)
    mount(tmp_path, "LQ_AI_GATEWAY_KEY", "fixture-reverse\n", monkeypatch)
    master = generate_master_key()
    mount(tmp_path, MASTER_KEY_ENV, master, monkeypatch)
    upstream = mount(tmp_path, "OPENAI_API_KEY", "fixture-provider-5678", monkeypatch)
    broken = mount(tmp_path, "ANTHROPIC_API_KEY", "fixture-broken", monkeypatch)
    broken.chmod(0o644)
    async with app.router.lifespan_context(app):
        assert "anthropic-prod" not in app.state.adapters
        assert "openai-prod" in app.state.adapters
        assert app.state.backend_client._gateway_key == "fixture-reverse"
        inbound.write_text("rotated-inbound")
        upstream.write_text("rotated-provider")
        resolver = app.state.key_resolver
        assert app.state.model_discoverer.key_resolver is resolver
        assert (
            resolver.resolve(
                provider_name="encrypted",
                api_key_env=None,
                api_key_encrypted=encrypt_value("payload", master_key=master),
            )
            == "payload"
        )
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        ) as client:
            assert (
                await client.get(
                    "/admin/v1/provider-keys", headers={"X-LQ-AI-Gateway-Key": "rotated-inbound"}
                )
            ).status_code == 401
            response = await client.get(
                "/admin/v1/provider-keys", headers={"X-LQ-AI-Gateway-Key": "fixture-inbound"}
            )
            assert response.status_code == 200
            assert "fixture-" not in response.text
            row = next(
                row for row in response.json()["provider_keys"] if row["provider"] == "openai-prod"
            )
            assert row["last4"] == "5678"
    async with app.router.lifespan_context(app):
        assert app.state.key_resolver.env["INBOUND_KEY"] == "rotated-inbound"
        assert app.state.key_resolver.env["OPENAI_API_KEY"] == "rotated-provider"


@pytest.mark.parametrize("value", ["", "test-é", "test\nkey", "test\x7fkey"])
def test_invalid_optional_provider_cannot_become_anonymous(
    value: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    broken = mount(tmp_path, "LOCAL_TOKEN", value, monkeypatch)
    mount(tmp_path, "LATER", "later", monkeypatch)
    resolver = ProviderKeyResolver.bind(service_keys=set(), provider_keys={"LOCAL_TOKEN"})
    broken.write_text("now valid")
    config = ProviderConfig(name="local", tier=1, type="ollama", base_url="http://localhost:11434")
    for name in ["LOCAL_TOKEN", "LATER"]:
        with pytest.raises(ValueError, match="unavailable"):
            build_adapter(config.model_copy(update={"api_key_env": name}), resolver)
    assert build_adapter(config, resolver) is not None


@pytest.mark.parametrize("name", ["LQ_AI_GATEWAY_KEY", "INBOUND_KEY"])
@pytest.mark.parametrize("value", ["synthetic-é", "synthetic\r\nkey", "synthetic\x7fkey"])
def test_mounted_service_keys_must_fit_the_service_header(
    name: str, value: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    mount(tmp_path, name, value, monkeypatch)
    with pytest.raises(InvalidSecretFile) as failure:
        ProviderKeyResolver.bind(
            service_keys={"LQ_AI_GATEWAY_KEY", "INBOUND_KEY"}, provider_keys=set()
        )
    assert str(failure.value) == f"{name}_FILE must contain a printable ASCII header value"
    assert failure.value.__context__ is None


def test_mounted_vertex_credential_path_accepts_unicode(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    mount(tmp_path, "VERTEX_PATH", "/run/opérateur/account.json", monkeypatch)
    resolver = ProviderKeyResolver.bind(
        service_keys=set(), provider_keys=set(), provider_path_keys={"VERTEX_PATH"}
    )
    assert resolver.env["VERTEX_PATH"] == "/run/opérateur/account.json"


def test_global_file_errors_abort(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    p = mount(tmp_path, MASTER_KEY_ENV, "synthetic-malformed", monkeypatch)
    with pytest.raises(MasterKeyMissing, match="malformed") as failure:
        ProviderKeyResolver.bind(service_keys=set(), provider_keys=set())
    assert "synthetic-malformed" not in str(failure.value)
    p.unlink()
    with pytest.raises(InvalidSecretFile):
        ProviderKeyResolver.bind(service_keys=set(), provider_keys=set())


def test_cli_rotation_and_rollback(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    assert cli.main(["generate-master-key"]) == 0
    out = capsys.readouterr()
    previous = out.out.strip()
    assert previous not in out.err
    path = mount(tmp_path, MASTER_KEY_ENV, previous, monkeypatch)
    assert cli.main(["encrypt-key", "--plaintext", "synthetic-value"]) == 0
    old_token = capsys.readouterr().out.strip().encode()
    following = generate_master_key()
    path.write_text(following)
    assert cli.main(["encrypt-key", "--plaintext", "synthetic-value"]) == 0
    new_token = capsys.readouterr().out.strip().encode()
    assert Fernet(following).decrypt(new_token) == b"synthetic-value"
    with pytest.raises(InvalidToken):
        Fernet(following).decrypt(old_token)
    path.write_text(previous)
    restored = ProviderKeyResolver.bind(service_keys=set(), provider_keys=set())
    assert (
        restored.resolve(
            provider_name="rollback", api_key_env=None, api_key_encrypted=old_token.decode()
        )
        == "synthetic-value"
    )


async def test_discovery_rejects_invalid_optional_source(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    mount(tmp_path, "LOCAL_TOKEN", "", monkeypatch)
    resolver = ProviderKeyResolver.bind(service_keys=set(), provider_keys={"LOCAL_TOKEN"})

    async def called(request: httpx.Request) -> httpx.Response:
        assert "authorization" not in request.headers
        return httpx.Response(200, json={"models": [{"name": "fixture"}]})

    async with httpx.AsyncClient(transport=httpx.MockTransport(called)) as http:
        discovery = ModelDiscoverer(client=http, key_resolver=resolver)
        local = ProviderConfig(
            name="keyless", tier=1, type="ollama", base_url="http://localhost:11434"
        )
        invalid = local.model_copy(update={"name": "broken", "api_key_env": "LOCAL_TOKEN"})
        assert await discovery.discover_ollama(invalid) == []
        assert len(await discovery.discover_ollama(local)) == 1


def test_short_mounted_key_never_appears_in_admin_status(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    mount(tmp_path, "SHORT_KEY", "abcd", monkeypatch)
    resolver = ProviderKeyResolver.bind(service_keys=set(), provider_keys={"SHORT_KEY"})
    assert (
        _safe_last4(
            resolver, provider_name="fixture", api_key_env="SHORT_KEY", api_key_encrypted=None
        )
        is None
    )


async def test_production_gateway_refuses_missing_key(example_env, monkeypatch) -> None:
    monkeypatch.setenv("LQ_AI_DEV_MODE", "false")
    monkeypatch.delenv("LQ_AI_GATEWAY_KEY", raising=False)
    monkeypatch.delenv("LQ_AI_GATEWAY_KEY_FILE", raising=False)
    monkeypatch.setenv(
        "GATEWAY_CONFIG_PATH", str(Path(__file__).resolve().parents[2] / "gateway.yaml.example")
    )
    with pytest.raises(RuntimeError, match="Production gateway authentication"):
        async with app.router.lifespan_context(app):
            pytest.fail("Production gateway started without a key")
