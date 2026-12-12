import httpx
import pytest
import respx
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

from app.api.tools import router as tools_router
from app.config import GatewayConfig
from app.config_revision import REVISION_HEADER, configuration_revision
from app.main import build_tool_adapter
from app.providers.tool.echo import EchoToolAdapter
from app.router import Router
from app.tool_egress_log import RecordingToolEgressLogWriter


def _make_app(monkeypatch, *, writer=None):
    monkeypatch.setattr("app.providers.tool.egress._resolve_ips", lambda host: ["93.184.216.34"])
    cfg = GatewayConfig.model_validate(
        {
            "tool_providers": [
                {
                    "name": "echo-test",
                    "type": "echo",
                    "base_url": "https://example.test",
                    "egress_tier": 4,
                    "allowlist": {"hosts": ["example.test"]},
                }
            ]
        }
    )
    adapter = build_tool_adapter(cfg.tool_providers[0])
    assert isinstance(adapter, EchoToolAdapter)
    router_obj = Router(
        config=cfg,
        adapters={},
        tool_adapters={"echo-test": adapter},
        tool_egress_log=writer or RecordingToolEgressLogWriter(),
    )
    app = FastAPI()
    app.state.config = cfg
    app.state.router = router_obj
    app.include_router(tools_router)
    return app, adapter


def _client(app) -> AsyncClient:
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://test")


@pytest.mark.parametrize("revision", ["current", "0" * 64, "malformed"])
async def test_checked_tool_revision_refuses_before_provider(monkeypatch, revision):
    app, adapter = _make_app(monkeypatch)
    called = []
    invoke = adapter.invoke_tool

    async def record(*args, **kwargs):
        called.append(True)
        return await invoke(*args, **kwargs)

    monkeypatch.setattr(adapter, "invoke_tool", record)
    expected = configuration_revision(app.state.config)
    try:
        async with _client(app) as client:
            response = await client.post(
                "/v1/tools/echo-test/echo",
                json={"args": {}},
                headers={REVISION_HEADER: expected if revision == "current" else revision},
            )
        if revision == "current":
            assert response.status_code == 200 and called == [True]
            assert response.headers[REVISION_HEADER] == expected
        else:
            assert response.status_code == 412 and not called
            assert response.json()["error"]["code"] == "configuration_revision_mismatch"
    finally:
        await adapter.aclose()


async def test_config_reload_with_stale_tool_adapter_refuses(monkeypatch):
    app, adapter = _make_app(monkeypatch)
    app.state.config.tool_providers[0].cost_per_call = "0.25"
    rebuilt = None
    try:
        async with _client(app) as client:
            response = await client.post(
                "/v1/tools/echo-test/echo",
                json={"args": {}},
                headers={REVISION_HEADER: configuration_revision(app.state.config)},
            )
        assert response.status_code == 412
        rebuilt = build_tool_adapter(app.state.config.tool_providers[0])
        app.state.router._tool_adapters["echo-test"] = rebuilt
        async with _client(app) as client:
            accepted = await client.post(
                "/v1/tools/echo-test/echo",
                json={"args": {}},
                headers={REVISION_HEADER: configuration_revision(app.state.config)},
            )
        assert accepted.status_code == 200
    finally:
        await adapter.aclose()
        if rebuilt is not None:
            await rebuilt.aclose()


@pytest.mark.unit
async def test_tool_call_happy_path(monkeypatch) -> None:
    app, adapter = _make_app(monkeypatch)
    try:
        async with _client(app) as c:
            resp = await c.post("/v1/tools/echo-test/echo", json={"args": {"msg": "hi"}})
    finally:
        await adapter.aclose()
    assert resp.status_code == 200
    body = resp.json()
    assert body["provider"] == "echo-test"
    assert body["tool"] == "echo"
    assert body["payload"] == {"echoed": {"msg": "hi"}}
    assert body["tier"] == 4


@pytest.mark.parametrize(
    ("family", "tool", "args"),
    [
        ("govinfo", "search_authority", {"collection": "USCODE", "query": "example"}),
        ("courtlistener", "search_case_law", {"q": "example"}),
    ],
)
async def test_transport_errors_are_safe_for_clients_health_and_logs(
    family, tool, args, monkeypatch, caplog
) -> None:
    monkeypatch.setattr("app.providers.tool.egress._resolve_ips", lambda host: ["93.184.216.34"])
    monkeypatch.setenv("TEST_PROVIDER_KEY", "fixture-private-detail")
    cfg = GatewayConfig.model_validate(
        {
            "tool_providers": [
                {
                    "name": family,
                    "type": family,
                    "base_url": "https://example.test",
                    "api_key_env": "TEST_PROVIDER_KEY",
                    "egress_tier": 4,
                    "allowlist": {"hosts": ["example.test"]},
                }
            ]
        }
    )
    adapter = build_tool_adapter(cfg.tool_providers[0])
    app = FastAPI()
    app.state.config = cfg
    app.state.router = Router(
        config=cfg,
        adapters={},
        tool_adapters={family: adapter},
        tool_egress_log=RecordingToolEgressLogWriter(),
    )
    app.include_router(tools_router)
    caplog.set_level("DEBUG")
    try:
        with respx.mock:
            respx.route(host="example.test").mock(
                side_effect=httpx.ConnectError("fixture-private-detail")
            )
            async with _client(app) as client:
                response = await client.post(f"/v1/tools/{family}/{tool}", json={"args": args})
            health = await adapter.health_check()
        assert response.status_code == 502
        assert response.json()["error"]["message"] == f"{family} network error"
        assert not health.reachable
        assert health.error == f"{family} network error"
        assert "fixture-private-detail" not in response.text + caplog.text
    finally:
        await adapter.aclose()


@pytest.mark.unit
async def test_tool_call_unknown_provider_403(monkeypatch) -> None:
    app, adapter = _make_app(monkeypatch)
    try:
        async with _client(app) as c:
            resp = await c.post("/v1/tools/missing/echo", json={"args": {}})
    finally:
        await adapter.aclose()
    assert resp.status_code == 403
    assert resp.json()["error"]["code"] == "egress_refused"


@pytest.mark.unit
async def test_tool_call_tier_ceiling_403(monkeypatch) -> None:
    app, adapter = _make_app(monkeypatch)
    try:
        async with _client(app) as c:
            resp = await c.post(
                "/v1/tools/echo-test/echo", json={"args": {}, "max_allowed_tier": 3}
            )
    finally:
        await adapter.aclose()
    assert resp.status_code == 403


@pytest.mark.unit
async def test_tool_call_unknown_tool_400(monkeypatch) -> None:
    app, adapter = _make_app(monkeypatch)
    try:
        async with _client(app) as c:
            resp = await c.post("/v1/tools/echo-test/nope", json={"args": {}})
    finally:
        await adapter.aclose()
    assert resp.status_code == 400


@pytest.mark.unit
async def test_tool_call_requires_gateway_key_when_configured(monkeypatch) -> None:
    monkeypatch.setenv("LQ_AI_GATEWAY_KEY", "secret-key")
    app, adapter = _make_app(monkeypatch)
    try:
        async with _client(app) as c:
            missing = await c.post("/v1/tools/echo-test/echo", json={"args": {}})
            ok = await c.post(
                "/v1/tools/echo-test/echo",
                json={"args": {"msg": "hi"}},
                headers={"X-LQ-AI-Gateway-Key": "secret-key"},
            )
    finally:
        await adapter.aclose()
    assert missing.status_code == 401
    assert ok.status_code == 200


@pytest.mark.unit
async def test_tools_route_registered_on_app(gateway_app) -> None:
    paths = gateway_app.openapi()["paths"]
    assert "/v1/tools/{provider}/{tool}" in paths
    assert "post" in paths["/v1/tools/{provider}/{tool}"]
    assert "/v1/tools/{provider}" in paths
    assert "get" in paths["/v1/tools/{provider}"]


# ---------------------------------------------------------------------------
# GET /v1/tools/{provider} — discovery endpoint (PR4a Task 6)
# ---------------------------------------------------------------------------


@pytest.mark.unit
async def test_discovery_lists_tools(monkeypatch) -> None:
    """GET /v1/tools/{provider} returns 200 with provider name and tool list."""
    app, adapter = _make_app(monkeypatch)
    try:
        async with _client(app) as c:
            resp = await c.get("/v1/tools/echo-test")
    finally:
        await adapter.aclose()
    assert resp.status_code == 200
    body = resp.json()
    assert body["provider"] == "echo-test"
    tools = body["tools"]
    assert isinstance(tools, list)
    assert len(tools) >= 1
    names = [t["name"] for t in tools]
    assert "echo" in names


@pytest.mark.unit
async def test_discovery_unknown_provider_404(monkeypatch) -> None:
    """GET /v1/tools/{unknown} returns 404 with unknown_provider error code."""
    app, adapter = _make_app(monkeypatch)
    try:
        async with _client(app) as c:
            resp = await c.get("/v1/tools/nope")
    finally:
        await adapter.aclose()
    assert resp.status_code == 404
    assert resp.json()["error"]["code"] == "unknown_provider"


@pytest.mark.unit
async def test_discovery_requires_gateway_key_when_configured(monkeypatch) -> None:
    """GET /v1/tools/{provider} is gated by the gateway key when LQ_AI_GATEWAY_KEY is set."""
    monkeypatch.setenv("LQ_AI_GATEWAY_KEY", "secret-key")
    app, adapter = _make_app(monkeypatch)
    try:
        async with _client(app) as c:
            missing = await c.get("/v1/tools/echo-test")
            ok = await c.get(
                "/v1/tools/echo-test",
                headers={"X-LQ-AI-Gateway-Key": "secret-key"},
            )
    finally:
        await adapter.aclose()
    assert missing.status_code == 401
    assert ok.status_code == 200


# ---------------------------------------------------------------------------
# user_token transport test (PR4a Task 5)
# ---------------------------------------------------------------------------


@pytest.mark.unit
async def test_tool_call_forwards_user_token_to_route_tool_call(monkeypatch) -> None:
    """user_token sent via X-LQ-AI-User-Token header is forwarded to Router.route_tool_call."""
    captured: dict[str, object] = {}

    async def _fake_route_tool_call(
        provider_name: str,
        tool: str,
        args: dict[str, object],
        *,
        request_id: str,
        max_allowed_tier: int | None = None,
        user_token: str | None = None,
        require_anonymization: bool = False,
        anonymizer=None,
    ) -> object:
        captured["user_token"] = user_token
        from app.router import ToolCallRoutedResult

        return ToolCallRoutedResult(provider=provider_name, tool=tool, payload={"ok": True}, tier=2)

    app, adapter = _make_app(monkeypatch)
    app.state.router.route_tool_call = _fake_route_tool_call  # type: ignore[method-assign]

    try:
        async with _client(app) as c:
            resp = await c.post(
                "/v1/tools/echo-test/echo",
                json={"args": {"q": "x"}},
                headers={"X-LQ-AI-User-Token": "t"},
            )
    finally:
        await adapter.aclose()

    assert resp.status_code == 200
    assert captured["user_token"] == "t"


@pytest.mark.unit
async def test_discovery_returns_502_on_tool_provider_error(monkeypatch) -> None:
    """GET /v1/tools/{provider} returns 502 with tool_provider_unavailable when list_tools raises."""
    from app.providers.tool.base import ToolProviderError

    app, adapter = _make_app(monkeypatch)

    async def _failing_list_tools(*, user_token: str | None = None):  # type: ignore[override]
        raise ToolProviderError("upstream exploded")

    adapter.list_tools = _failing_list_tools  # type: ignore[method-assign]

    try:
        async with _client(app) as c:
            resp = await c.get("/v1/tools/echo-test")
    finally:
        await adapter.aclose()

    assert resp.status_code == 502
    assert resp.json()["error"]["code"] == "tool_provider_unavailable"
