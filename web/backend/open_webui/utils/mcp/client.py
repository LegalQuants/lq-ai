"""LQ.AI: a stand-in for Open WebUI's MCP client. It refuses every connection.

Open WebUI's own version of this file speaks MCP from the web backend. In LQ.AI only the
Inference Gateway speaks MCP (ADR 0014), so this file keeps the names Open WebUI imports and
reaches no server. Every Open WebUI path to an MCP server goes through `MCPClient.connect`.

On a fork refresh (docs/openwebui-rebase-runbook.md), keep this file and discard upstream's.
Upstream may import a new name from here or add a second way to connect;
`scripts/tests/test_web_mcp_refusal.py` checks for both.
"""

from __future__ import annotations

from typing import Any, NoReturn

MCP_REFUSAL = 'MCP tool servers are configured by the operator via the gateway, not added here.'


class MCPRefusedError(RuntimeError):
    """Raised instead of connecting to an MCP server."""

    def __init__(self) -> None:
        super().__init__(MCP_REFUSAL)


class OAuthTokenAuth:
    """Open WebUI builds one before it connects. It holds nothing, because nothing is sent."""

    def __init__(self, get_headers: Any) -> None:
        pass


class MCPClient:
    """The interface Open WebUI uses. Only `disconnect` does not raise: it runs as clean-up."""

    def __init__(self, event_caller: Any = None, server_name: str = '') -> None:
        self.client = None
        self.server_name = server_name
        self.instructions: str | None = None
        self.tool_definitions: dict[str, dict] = {}

    async def connect(self, *args: Any, **kwargs: Any) -> NoReturn:
        raise MCPRefusedError

    list_tool_specs = connect
    call_tool = connect
    call_tool_raw = connect
    list_resources = connect
    read_resource = connect
    read_ui_resource = connect

    async def disconnect(self) -> None:
        return None


def tool_visible_to(tool: dict, visibility: str) -> bool:
    """No MCP tool is ever listed, so none is visible."""
    return False
