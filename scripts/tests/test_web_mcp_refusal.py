"""The web backend must not speak MCP (ADR 0014).

Open WebUI's MCP client is replaced by a stand-in that refuses. These tests read the vendored
backend as source, so they need none of its dependencies, and they fail when a fork refresh
brings back a way to reach an MCP server.
"""

from __future__ import annotations

import ast
import asyncio
import importlib.util
import inspect
from pathlib import Path
from types import ModuleType

import pytest

BACKEND = Path(__file__).resolve().parents[2] / "web" / "backend" / "open_webui"
STAND_IN = BACKEND / "utils" / "mcp" / "client.py"
# Upstream's tunnel transport. Only upstream's own MCP client imported it, so it is dead code here.
UNREACHED = BACKEND / "utils" / "mcp" / "tether.py"
STAND_IN_MODULE = "open_webui.utils.mcp.client"


def _load() -> ModuleType:
    spec = importlib.util.spec_from_file_location("web_mcp_stand_in", STAND_IN)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _imports(path: Path) -> list[tuple[str, str]]:
    """Every (module, name) a file imports, wherever in the file the import sits."""
    found: list[tuple[str, str]] = []
    for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
        if isinstance(node, ast.Import):
            found += [(alias.name, "") for alias in node.names]
        elif isinstance(node, ast.ImportFrom) and node.module:
            found += [(node.module, alias.name) for alias in node.names]
    return found


SOURCES = sorted(BACKEND.rglob("*.py"))


def test_every_operation_refuses_and_clean_up_does_not() -> None:
    module = _load()
    client = module.MCPClient(event_caller=None, server_name="any")
    operations = [
        name
        for name, member in inspect.getmembers(client, inspect.iscoroutinefunction)
        if name != "disconnect"
    ]
    assert "connect" in operations and "call_tool_raw" in operations
    for name in operations:
        with pytest.raises(module.MCPRefusedError, match="operator via the gateway"):
            asyncio.run(getattr(client, name)(url="https://mcp.example", headers=None, auth=None))
    assert asyncio.run(client.disconnect()) is None
    assert module.tool_visible_to({"name": "t"}, "model") is False


def test_stand_in_can_reach_nothing() -> None:
    assert {module for module, _ in _imports(STAND_IN)} == {"__future__", "typing"}


def test_stand_in_has_every_name_the_backend_imports() -> None:
    module = _load()
    names = {name for path in SOURCES for mod, name in _imports(path) if mod == STAND_IN_MODULE}
    assert names, "nothing imports the stand-in: did upstream move its MCP client?"
    assert [name for name in sorted(names) if not hasattr(module, name)] == []


def test_nothing_else_opens_an_mcp_connection() -> None:
    """The SDK's client and transports are off limits. Its types and OAuth models are not."""
    offenders = []
    for path in SOURCES:
        for module, name in _imports(path):
            full = f"{module}.{name}" if name else module
            client = full.startswith(("mcp.client", "mcp.Client", "fastmcp"))
            if client and not full.startswith("mcp.client.auth"):
                offenders.append((path, full))
            if full.startswith("open_webui.utils.mcp.tether"):
                offenders.append((path, full))
    assert [o for o in offenders if o[0] != UNREACHED] == []


def test_admin_routes_refuse_mcp() -> None:
    source = (BACKEND / "routers" / "configs.py").read_text(encoding="utf-8")
    functions = {
        node.name: ast.unparse(node)
        for node in ast.walk(ast.parse(source))
        if isinstance(node, ast.AsyncFunctionDef)
    }
    sign_in_check = functions["get_connector_auth"]
    assert "MCP_REFUSAL" in sign_in_check
    assert "await" not in sign_in_check
    verify = functions["verify_tool_servers_config"]
    refusal = "if form_data.type == 'mcp':\n            raise HTTPException(status_code=400, detail=MCP_REFUSAL)"
    assert refusal in verify
