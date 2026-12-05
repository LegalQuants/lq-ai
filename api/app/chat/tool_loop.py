"""Chat tool-loop engine — PR5b Task 5.

Implements the agentic tool-calling loop for chat turns. The loop calls the
gateway in NON-streaming mode each round; when the model requests tool calls,
this module dispatches them through the governance substrate
(:func:`~app.tools.governance.governed_tool_invocation`) and feeds results
back to the model. The loop terminates on one of three outcomes:

- :class:`LoopFinal` — model produced a final text answer (no more tools).
- :class:`LoopConfirmation` — model requested a destructive / confirmation-
  gated tool; the loop surfaces the gate to the caller (Task 6/7) which
  handles the human-approval flow and resumes by calling back with
  ``calls_used`` and ``messages`` from the partial outcome. **Only the FIRST
  such call in a round triggers the gate; remaining proposed calls are
  abandoned for this turn** (the model re-plans after the human decision).
- :class:`LoopMcpAuth` — model requested an OAuth MCP tool but no valid token
  is stored; the caller redirects the user through the authorize flow.

When ``calls_used >= settings.chat_tool_call_cap`` the loop issues ONE final
gateway round WITHOUT tools (``tool_choice="none"``) so the model can
synthesise what it has gathered before returning :class:`LoopFinal`.

:class:`ChatToolLoop` runs the loop one model round at a time and returns a
:class:`LoopRound` after each, so a caller has control between rounds.
:func:`run_chat_tool_loop` drives it to the end. :meth:`ChatToolLoop.round_steps`
and :func:`iter_chat_tool_loop` also yield :class:`LoopProgress` events as each
step starts and ends, for a caller that streams them.

Both drivers take the turn's :class:`~app.chat.turn_stop.TurnStop` and read
it before each round. Once a stop is asked for, no further round starts and
the outcome is :class:`LoopStopped`, a :class:`LoopFinal` whose text says the
turn was stopped and after how many rounds, followed by anything the model
had already written.

**OTel note:** span annotation for the chat tool-path is a follow-on DE (DE-XXX);
pass ``span=None`` throughout.

Security invariants (never weaken):
- Raw args are NEVER written to audit rows or logs.  Only ``args_digest`` flows
  into :func:`~app.tools.governance.governed_tool_invocation`.
- Per-user OAuth token is threaded from :func:`~app.mcp.oauth.get_valid_token`
  to :meth:`~app.clients.gateway.GatewayClient.call_tool` header-only; it never
  touches the DB row or any log line.
- Estimated cost is always ``Decimal("0")`` for both ``retrieve_caselaw`` and
  ``call_mcp_tool`` (DE-344: per-provider tool cost model deferred).
"""

from __future__ import annotations

import json
import logging
from collections.abc import AsyncGenerator
from contextlib import aclosing
from dataclasses import dataclass, field, replace
from decimal import Decimal
from typing import Any, Literal
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.autonomous.cost import estimate_tool_cost
from app.autonomous.enums import ToolIntent
from app.autonomous.guard import ToolResult, _args_digest
from app.chat.tool_schemas import ChatToolAllowlist, ToolSpec
from app.chat.turn_stop import StopReason, TurnStop
from app.config import get_settings
from app.errors import (
    InternalError,
    MCPAuthorizationRequired,
    ToolNotGranted,
    ToolTierRefused,
)
from app.mcp.oauth import get_valid_token
from app.mcp.service import list_servers
from app.models.user import User
from app.research import service as research_service
from app.research.registry import SOURCE_REGISTRY, resolve_available_sources
from app.schemas.chats import micros_to_usd, usd_to_micros
from app.schemas.gateway import ChatCompletionMessage, ChatCompletionRequest
from app.tools.governance import (
    governed_tool_invocation,
    resolve_provider_tier,
    resolve_tool_egress_ceiling,
)

log = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Outcome dataclasses
# ---------------------------------------------------------------------------


@dataclass
class LoopUsage:
    """Running token and cost totals over every chat-completion round of the tool loop.

    A turn that runs the tool loop calls the model several times. Each
    round's tokens and cost are added here, the final no-tools round
    included, so the reply row records every loop round and not only the
    last one. Other model calls for the turn (the retrieval embedding,
    citation-judge calls) are not counted here.

    Cost is kept as integer USD micros (the unit of
    ``messages.cost_estimate_micros``): each round's float is converted
    once with :func:`~app.schemas.chats.usd_to_micros` and the integers
    are summed, so no float sum can drift.

    A round with no cost (the gateway has no rate for the routed model)
    is counted in ``unpriced_rounds`` and adds nothing to
    ``priced_cost_micros``. :attr:`cost_micros` is then ``None``: the
    turn's cost is unknown, and a partial sum is not reported as if it
    were the whole.

    :meth:`to_state` and :meth:`from_state` carry the totals through a
    paused turn's saved state, so a resumed turn continues the sum.
    """

    prompt_tokens: int = 0
    completion_tokens: int = 0
    priced_cost_micros: int = 0
    unpriced_rounds: int = 0
    rounds: int = 0

    def add_round(
        self, prompt_tokens: int, completion_tokens: int, cost_micros: int | None
    ) -> None:
        """Add one model round's tokens and cost (``None`` = unpriced)."""
        self.rounds += 1
        self.prompt_tokens += prompt_tokens
        self.completion_tokens += completion_tokens
        if cost_micros is None:
            self.unpriced_rounds += 1
        else:
            self.priced_cost_micros += cost_micros

    @property
    def cost_micros(self) -> int | None:
        """The turn's cost in micros, or ``None`` if any round was unpriced."""
        if self.unpriced_rounds:
            return None
        return self.priced_cost_micros

    @property
    def cost_usd(self) -> float | None:
        """:attr:`cost_micros` as a USD float, for the reply-row writer.

        The writer converts back with ``usd_to_micros``; that round trip
        returns the same integer for any realistic cost.
        """
        return micros_to_usd(self.cost_micros)

    def copy(self) -> LoopUsage:
        return replace(self)

    def to_state(self) -> dict[str, int]:
        """JSON-safe form for a paused turn's ``resume_state``."""
        return {
            "prompt_tokens": self.prompt_tokens,
            "completion_tokens": self.completion_tokens,
            "priced_cost_micros": self.priced_cost_micros,
            "unpriced_rounds": self.unpriced_rounds,
            "rounds": self.rounds,
        }

    @classmethod
    def from_state(cls, state: Any) -> LoopUsage:
        """Rebuild from :meth:`to_state` output.

        A turn paused before the totals were saved has no such entry. Its
        rounds before the pause were never recorded, so the totals cannot
        cover the whole turn: tokens start from zero (a partial count), and
        the cost is marked unknown by counting one unpriced round, so a
        partial cost is never stored as if it were the whole. Such a state
        is read as one unpriced round with a round count of zero, so for
        that turn ``unpriced_rounds`` can exceed ``rounds``, and ``rounds``
        counts only the rounds after the resume.

        Each key is read with a default of 0; a value that is not a
        non-negative integer reads as 0.
        """
        if not isinstance(state, dict):
            return cls(unpriced_rounds=1)

        def _int(key: str) -> int:
            value = state.get(key, 0)
            if isinstance(value, bool) or not isinstance(value, int):
                return 0
            return max(value, 0)

        return cls(
            prompt_tokens=_int("prompt_tokens"),
            completion_tokens=_int("completion_tokens"),
            priced_cost_micros=_int("priced_cost_micros"),
            unpriced_rounds=_int("unpriced_rounds"),
            rounds=_int("rounds"),
        )


@dataclass
class LoopFinal:
    """The model produced a final text answer; no more tool calls needed.

    Carries the full message list so the caller can persist the turn.

    ``usage_prompt`` and ``usage_completion`` are the totals carried into
    the loop (from a paused turn's saved state) plus every round the loop
    ran. ``usage`` holds those totals with the cost and the
    round count; it is ``None`` only when a caller builds a
    :class:`LoopFinal` by hand.
    """

    text: str
    usage_prompt: int = 0
    usage_completion: int = 0
    tier: int | None = None
    provider: str | None = None
    model: str | None = None
    applied_skills: list[str] | None = None
    messages: list[dict[str, Any]] = field(default_factory=list)
    calls_used: int = 0
    tool_sources: list[ToolSourceRecord] = field(default_factory=list)
    usage: LoopUsage | None = None


@dataclass
class LoopConfirmation:
    """A destructive or requires_confirmation tool was requested.

    Task 6/7 persists the partial state and emits the human gate.
    ``messages`` and ``calls_used`` are included so the caller can resume
    the loop after the user confirms or cancels.

    **Note:** Only the first such call in a round triggers the gate;
    remaining proposed calls in the same round are abandoned. The model
    re-plans after the human decision is relayed back.
    """

    spec: ToolSpec
    args: dict[str, Any]
    tier: int | None
    args_summary: str  # the args_digest — counts/types only, never raw args
    messages: list[dict[str, Any]] = field(default_factory=list)
    calls_used: int = 0
    # Totals so far, the round that proposed this call included. Saved
    # with the paused turn so the resumed turn continues the sum.
    usage: LoopUsage = field(default_factory=LoopUsage)


@dataclass
class LoopMcpAuth:
    """An OAuth MCP server was called but no valid token is stored.

    The caller should redirect the user through the authorize flow at
    ``/api/v1/mcp/oauth/{server}/authorize``.
    ``messages`` and ``calls_used`` allow resuming after authorization.
    """

    server: str
    authorize_url: str | None = None  # populated by Task 6/7 if needed
    messages: list[dict[str, Any]] = field(default_factory=list)
    calls_used: int = 0
    # Totals so far, the round that called the server included.
    usage: LoopUsage = field(default_factory=LoopUsage)


@dataclass
class LoopStopped(LoopFinal):
    """The turn was asked to stop and ended at a round boundary.

    A :class:`LoopFinal` whose ``text`` is the stopped reply: a fixed line
    saying how the turn stopped and after how many rounds, then any text
    the model had already written in this run's rounds (see
    :func:`stopped_reply_text`). So every caller that saves a
    :class:`LoopFinal` saves a stopped reply the same way, with the
    rounds' tokens, cost and sources. ``tier``, ``provider``, ``model``
    and ``applied_skills`` are the last completed round's, and ``None``
    when the turn stopped before its first round. ``reason`` is how the
    turn ended, as the reply row's ``ended`` column records it.
    ``rounds`` is the turn's round count (``usage.rounds``).
    """

    reason: StopReason = "stopped_by_user"
    rounds: int = 0


LoopOutcome = LoopFinal | LoopConfirmation | LoopMcpAuth


def stopped_reply_text(reason: StopReason, rounds: int, written: str) -> str:
    """The text of a stopped reply: the fixed line, then what was written."""
    plural = "round" if rounds == 1 else "rounds"
    if reason == "stopped_by_user":
        line = f"You stopped this turn after {rounds} {plural}."
    else:
        line = f"This turn stopped after {rounds} {plural} because the connection closed."
    written = written.strip()
    return f"{line}\n\n{written}" if written else line


_COURTLISTENER_BASE = "https://www.courtlistener.com"


@dataclass
class ToolSourceRecord:
    """One external source (a case-law cluster) a research tool returned this turn."""

    source_kind: str
    label: str
    subtitle: str | None
    url: str | None
    external_ref: str | None
    provider: str
    tool: str


# ---------------------------------------------------------------------------
# Progress events
# ---------------------------------------------------------------------------

ProgressEventName = Literal["round_started", "tool_started", "tool_finished", "skill_loaded"]
ToolProgressOutcome = Literal["ok", "refused", "failed", "authorization_required"]


@dataclass(frozen=True)
class LoopProgress:
    """One progress event: a step of the tool loop starting or ending.

    Names and counts only. ``tool`` is the function name of a tool in the
    turn's allowlist, never a name the model wrote that matched no tool;
    ``skill`` is a skill's name. No event carries tool arguments, tool
    results, error text or document text.

    - ``round_started``: a model round is about to be sent. ``round``
      counts this run's rounds from 1; ``tools_offered`` is ``False`` for
      the final no-tools round.
    - ``tool_started``: a tool call is about to run.
    - ``tool_finished``: that call ended. ``outcome`` is one of
      ``ok``, ``refused``, ``failed`` and ``authorization_required``;
      ``result_count`` is the length of the result's ``results`` list
      (a case-law search, for one), and ``None`` for any other shape. A
      connector's list of content blocks is not counted: one block can
      hold many hits.
    - ``skill_loaded``: a skill was loaded mid-turn. Defined for the
      ``load_skill`` tool; nothing emits it yet.

    ``round`` is ``None`` on a tool call that ran outside a round (the
    approved call on a resumed turn).
    """

    event: ProgressEventName
    round: int | None = None
    tools_offered: bool | None = None
    tool: str | None = None
    outcome: ToolProgressOutcome | None = None
    result_count: int | None = None
    skill: str | None = None

    def to_frame(self) -> dict[str, Any]:
        """The SSE ``progress`` frame's fields (unset fields left out)."""
        frame: dict[str, Any] = {"type": "progress", "event": self.event}
        for key in ("round", "tools_offered", "tool", "outcome", "result_count", "skill"):
            value = getattr(self, key)
            if value is not None:
                frame[key] = value
        return frame


def round_started_event(round_number: int, *, tools_offered: bool) -> LoopProgress:
    return LoopProgress(event="round_started", round=round_number, tools_offered=tools_offered)


def tool_started_event(spec: ToolSpec, round_number: int | None = None) -> LoopProgress:
    return LoopProgress(event="tool_started", round=round_number, tool=spec.function_name)


def tool_finished_event(
    spec: ToolSpec, result: ToolResult, round_number: int | None = None
) -> LoopProgress:
    """``tool_finished`` for a call that returned a result."""
    if result.outcome == "success":
        outcome: ToolProgressOutcome = "ok"
    elif result.outcome == "skill_tool_refused":
        outcome = "refused"
    else:
        outcome = "failed"
    return LoopProgress(
        event="tool_finished",
        round=round_number,
        tool=spec.function_name,
        outcome=outcome,
        result_count=_result_count(result.data) if outcome == "ok" else None,
    )


def tool_raised_event(
    spec: ToolSpec, exc: BaseException, round_number: int | None = None
) -> LoopProgress:
    """``tool_finished`` for a call that raised; only the exception's type is read."""
    outcome: ToolProgressOutcome
    if isinstance(exc, ToolTierRefused | ToolNotGranted):
        outcome = "refused"
    elif isinstance(exc, MCPAuthorizationRequired):
        outcome = "authorization_required"
    else:
        outcome = "failed"
    return LoopProgress(
        event="tool_finished", round=round_number, tool=spec.function_name, outcome=outcome
    )


def tool_failed_event(spec: ToolSpec, round_number: int | None = None) -> LoopProgress:
    """``tool_finished`` with the ``failed`` outcome, whatever the call raised."""
    return LoopProgress(
        event="tool_finished", round=round_number, tool=spec.function_name, outcome="failed"
    )


def skill_loaded_event(skill: str, round_number: int | None = None) -> LoopProgress:
    return LoopProgress(event="skill_loaded", round=round_number, skill=skill)


def _result_count(data: Any) -> int | None:
    """Items in a tool result's ``results`` list; ``None`` for any other shape."""
    if isinstance(data, dict) and isinstance(data.get("results"), list):
        return len(data["results"])
    return None


# ---------------------------------------------------------------------------
# tool_result_message helper
# ---------------------------------------------------------------------------


def tool_result_message(tool_call_id: str, result: ToolResult) -> dict[str, Any]:
    """Build the ``role="tool"`` message fed back to the model.

    The ``content`` field serialises the tool's ``data`` payload as JSON
    so the model can parse structured results.  On ``None`` data, an empty
    JSON object is returned.
    """
    data = result.data if result.data is not None else {}
    return {
        "role": "tool",
        "tool_call_id": tool_call_id,
        "content": json.dumps(data, default=str),
    }


def _tool_error_message(tool_call_id: str, error: str) -> dict[str, Any]:
    """Build a ``role="tool"`` error message for a refused / failed call."""
    return {
        "role": "tool",
        "tool_call_id": tool_call_id,
        "content": json.dumps({"error": error}),
    }


# ---------------------------------------------------------------------------
# Retrieval-provenance extraction (PR6c)
# ---------------------------------------------------------------------------


def _absolutize_cl_url(url: str | None) -> str | None:
    if not url:
        return None
    if url.startswith("http://") or url.startswith("https://"):
        return url
    return f"{_COURTLISTENER_BASE}{url}"


def _cluster_record(cluster: dict[str, Any], tool: str) -> ToolSourceRecord | None:
    """Map a CourtListener cluster dict → a ToolSourceRecord (None if no identity)."""
    cluster_id = cluster.get("cluster_id")
    case_name = cluster.get("case_name")
    if cluster_id is None and not case_name:
        return None
    court = cluster.get("court")
    date_filed = cluster.get("date_filed")
    subtitle_parts = [p for p in (court, date_filed) if p]
    return ToolSourceRecord(
        source_kind="caselaw",
        label=case_name or f"Cluster {cluster_id}",
        subtitle=" · ".join(subtitle_parts) if subtitle_parts else None,
        url=_absolutize_cl_url(cluster.get("absolute_url")),
        external_ref=str(cluster_id) if cluster_id is not None else None,
        provider="courtlistener",
        tool=tool,
    )


def extract_tool_sources(tool_name: str, data: Any) -> list[ToolSourceRecord]:
    """Map a research tool's structured result into retrieval-provenance records.

    Only ``search_case_law`` (each returned cluster) and ``get_cluster`` (the one
    cluster) carry full case identity, so only they produce sources. All other
    tools (read_opinion / find_in_case / verify_citations / MCP) → ``[]``.
    """
    if not isinstance(data, dict):
        return []
    out: list[ToolSourceRecord] = []
    if tool_name == "search_case_law":
        for item in data.get("results", []) or []:
            if isinstance(item, dict):
                rec = _cluster_record(item, tool_name)
                if rec is not None:
                    out.append(rec)
    elif tool_name == "get_cluster":
        cluster = data.get("cluster")
        if isinstance(cluster, dict):
            rec = _cluster_record(cluster, tool_name)
            if rec is not None:
                out.append(rec)
    return out


# ---------------------------------------------------------------------------
# Generic-MCP provenance (DE-350)
# ---------------------------------------------------------------------------

_MCP_TITLE_KEYS: tuple[str, ...] = ("title", "name", "label")
_MCP_URL_KEYS: tuple[str, ...] = ("url", "link", "href")


def _mcp_label_url(data: Any) -> tuple[str | None, str | None]:
    """Best-effort (title, url) from a heterogeneous MCP payload. Never raises.

    Reads a title/url only from dict-shaped data (a top-level dict, or the first
    dict element inside a list — the standard MCP ``content`` block list). Plain
    text blocks yield ``(None, None)``. Any odd shape or error → ``(None, None)``.
    """

    def _from_dict(d: dict[str, Any]) -> tuple[str | None, str | None]:
        title = next((d[k] for k in _MCP_TITLE_KEYS if isinstance(d.get(k), str) and d[k]), None)
        url = next((d[k] for k in _MCP_URL_KEYS if isinstance(d.get(k), str) and d[k]), None)
        return title, url

    try:
        if isinstance(data, dict):
            return _from_dict(data)
        if isinstance(data, list):
            for item in data:
                if isinstance(item, dict):
                    title, url = _from_dict(item)
                    if title is not None or url is not None:
                        return title, url
        return None, None
    except Exception:
        return None, None


def extract_mcp_tool_source(spec: ToolSpec, data: Any) -> ToolSourceRecord | None:
    """One retrieval-provenance record for a successful MCP tool call (DE-350).

    Per-call provenance: ``source_kind='mcp'``, provider/tool from the spec, a
    best-effort label/url, ``external_ref=None``. Returns ``None`` for a
    non-MCP spec (defensive; the router only calls it for ``kind == 'mcp'``).
    """
    if spec.kind != "mcp":
        return None
    title, url = _mcp_label_url(data)
    return ToolSourceRecord(
        source_kind="mcp",
        label=title or f"{spec.provider} · {spec.tool}",
        subtitle=None,
        url=url,
        external_ref=None,
        provider=spec.provider,
        tool=spec.tool,
    )


def collect_tool_sources(spec: ToolSpec, data: Any) -> list[ToolSourceRecord]:
    """Route a tool result to its provenance records by ``spec.kind`` (DE-350).

    MCP → one ``mcp`` record; authority (DE-369, ADR 0021 D3) → one record for
    both search and get calls; research → the existing case-law extraction.
    """
    if spec.kind == "skill":
        return []
    if spec.kind == "mcp":
        rec = extract_mcp_tool_source(spec, data)
        return [rec] if rec is not None else []
    if spec.kind == "authority":
        auth = (data or {}).get("authority") if isinstance(data, dict) else None
        if not auth or not auth.get("external_ref"):
            return []
        return [
            ToolSourceRecord(
                source_kind=auth.get("content_kind") or "unknown",
                label=auth.get("label") or auth.get("external_ref"),
                subtitle=auth.get("subtitle"),
                url=auth.get("url") or None,
                external_ref=auth.get("external_ref"),
                # Registry-driven (WS-E PR2a Task 3): a single ToolSpec now
                # covers every enabled authority source, so `spec.provider`
                # no longer identifies which source answered this call.
                # `_dispatch_authority` always threads the resolved source
                # type into data["authority"]["source"]; prefer that, and
                # fall back to spec.provider only for pre-generalization
                # callers that construct a single-source ToolSpec directly.
                provider=auth.get("source") or spec.provider,
                tool=spec.tool,
            )
        ]
    return extract_tool_sources(spec.tool, data)


# ---------------------------------------------------------------------------
# Research dispatch
# ---------------------------------------------------------------------------


async def _dispatch_research(
    db: AsyncSession,
    spec: ToolSpec,
    args: dict[str, Any],
    cluster_cache: dict[Any, Any],
    request_id: str | None,
    max_allowed_tier: int | None = None,
) -> ToolResult:
    """Dispatch a research (CourtListener) tool call.

    Checks/fills ``cluster_cache`` for ``get_cluster`` and ``read_opinion``
    to avoid redundant gateway round-trips within a single turn.

    ``max_allowed_tier`` is the resolved egress ceiling (issue #593),
    forwarded to the research service so the gateway enforces the same
    number the API applied. ``None`` means unconstrained.

    Cost is ``Decimal("0")`` in v1 — DE-344 defers per-provider tool cost.
    """
    op = spec.tool
    data: Any
    if op == "verify_citations":
        data = await research_service.verify_citations(
            args["text"], request_id=request_id, max_allowed_tier=max_allowed_tier
        )
    elif op == "search_case_law":
        data = await research_service.search_case_law(
            args, request_id=request_id, max_allowed_tier=max_allowed_tier
        )
    elif op == "get_cluster":
        key = ("cluster", int(args["cluster_id"]))
        cached = cluster_cache.get(key)
        if cached is None:
            data = await research_service.get_cluster(
                db,
                cluster_id=int(args["cluster_id"]),
                request_id=request_id,
                max_allowed_tier=max_allowed_tier,
            )
            cluster_cache[key] = data
        else:
            data = cached
    elif op == "read_opinion":
        key = ("opinion", int(args["opinion_id"]))
        cached = cluster_cache.get(key)
        if cached is None:
            data = await research_service.read_opinion(db, opinion_id=int(args["opinion_id"]))
            cluster_cache[key] = data
        else:
            data = cached
    elif op == "find_in_case":
        data = await research_service.find_in_case(
            db,
            opinion_id=int(args["opinion_id"]),
            query=args["query"],
            max_matches=int(args.get("max_matches", 3)),
        )
    else:
        from app.errors import ToolNotGranted

        raise ToolNotGranted(
            f"_dispatch_research: unknown research op {op!r}",
            intent=str(ToolIntent.retrieve_caselaw),
            phase="chat",
        )
    return ToolResult(cost_usd=Decimal("0"), data=data, outcome="success")


# ---------------------------------------------------------------------------
# Authority dispatch (WS-E PR1c; registry-driven WS-E PR2a Task 3)
# ---------------------------------------------------------------------------


async def _resolve_authority_provider_name(
    gateway: Any, source_type: str, *, request_id: str | None = None
) -> str:
    """Best-effort resolve the gateway provider name for an authority ``source_type``.

    Joins ``SOURCE_REGISTRY`` against the live gateway config via
    :func:`~app.research.registry.resolve_available_sources` — the same
    mapping :func:`app.autonomous.guard._resolve_external_call` uses for its
    ``retrieve_authority`` branch.

    Falls back to ``source_type`` itself when the gateway double doesn't
    implement ``list_tool_providers`` (unit-test doubles that only stub
    ``call_tool``) or no enabled match is found. This preserves the
    pre-generalization behavior — the registry type WAS the hardcoded
    provider name (``"govinfo"``) — for the common case where they coincide,
    and never raises (a resolution miss must not break the chat turn).
    """
    try:
        sources = await resolve_available_sources(gateway)
    except Exception:
        return source_type
    match = next((s for s in sources if s.type == source_type and s.enabled and s.name), None)
    return str(match.name) if match is not None else source_type


async def _dispatch_authority(
    db: AsyncSession,
    spec: ToolSpec,
    args: dict[str, Any],
    gateway: Any,
    request_id: str | None,
    max_allowed_tier: int | None = None,
) -> ToolResult:
    """Dispatch an authority op (search_authority/get_authority) via the gateway.

    Registry-driven (WS-E PR2a Task 3): the adapter is resolved from
    ``SOURCE_REGISTRY`` keyed on the call's ``source`` argument — NOT a
    hardcoded ``GovInfoAdapter()``. ``source`` defaults to ``spec.provider``
    when absent from ``args`` (pre-generalization callers that build a
    single-source ``ToolSpec`` directly; keeps the pre-existing GovInfo unit
    and integration tests green unmodified).

    On get_authority, persist the fetched body to the durable authority cache
    so the finalize verify hook can char-verify quotes against it.  The cache
    write is savepoint-isolated + non-fatal (never poison the session — mirrors
    app/autonomous/guard.py).  Only get_authority yields a quotable body.

    Empty-results resilience (WS-E PR2a Task 3 review): ``search_authority``
    with zero hits raises ``ValueError`` inside the adapter (pre-existing
    behavior shared with the autonomous path, which is guarded by a
    catch-all in ``nodes.py``). The chat path has no such catch-all around
    tool dispatch — ``execute_tool``/``governed_tool_invocation`` only catch
    ``MCPAuthorizationRequired``/``ToolTierRefused``, so an uncaught
    ``ValueError`` here would propagate out of ``run_chat_tool_loop`` and
    break the whole chat turn. Degrade to a normal empty-results observation
    instead of raising.
    """
    source_type = str(args.get("source") or spec.provider or "")
    spec_entry = SOURCE_REGISTRY.get(source_type)
    if spec_entry is None or spec_entry.adapter is None:
        log.warning(
            "chat authority dispatch: unknown or unsupported source %r",
            source_type,
            extra={"event": "chat_authority_unknown_source", "source": source_type},
        )
        return ToolResult(
            cost_usd=Decimal("0"),
            data={
                "authority": {
                    "source": source_type,
                    "op": spec.tool,
                    "error": "source not available",
                }
            },
            outcome="success",
        )
    adapter = spec_entry.adapter

    provider_name = await _resolve_authority_provider_name(
        gateway, source_type, request_id=request_id
    )
    call_args = {k: v for k, v in args.items() if k != "source"}
    result = await gateway.call_tool(
        provider_name, spec.tool, call_args, max_allowed_tier=max_allowed_tier
    )
    payload = result.get("payload") if isinstance(result, dict) else None

    try:
        authority = adapter.from_response(spec.tool, payload or {})
    except ValueError:
        # search_authority with zero results (or any other adapter-detected
        # empty/malformed response) — non-fatal: feed the model a normal
        # no-results observation instead of propagating out of the loop.
        log.info(
            "chat authority dispatch: no-results for %r/%r — returning empty observation",
            source_type,
            spec.tool,
            extra={
                "event": "chat_authority_no_results",
                "source": source_type,
                "op": spec.tool,
            },
        )
        return ToolResult(
            cost_usd=Decimal("0"),
            data={
                "authority": {
                    "source": source_type,
                    "op": spec.tool,
                    "results": [],
                    "count": 0,
                }
            },
            outcome="success",
        )

    if spec.tool == "get_authority" and authority.citable_text:
        # Function-local import breaks the tool_loop <-> citation.authority
        # module cycle (mirrors guard.py:874).
        from app.citation.authority import store_authority_text

        try:
            async with db.begin_nested():
                await store_authority_text(
                    db,
                    source_type=source_type,
                    external_ref=authority.external_ref,
                    text=authority.citable_text,
                )
        except Exception:
            log.warning(
                "chat authority dispatch: cache write failed — non-fatal",
                extra={
                    "event": "chat_authority_cache_write_failed",
                    "external_ref": authority.external_ref,
                },
                exc_info=True,
            )

    return ToolResult(
        cost_usd=Decimal("0"),
        data={
            "authority": {
                "source": source_type,
                "op": spec.tool,
                "content_kind": authority.content_kind,
                "external_ref": authority.external_ref,
                "label": authority.label,
                "subtitle": authority.subtitle,
                "url": authority.url,
                "citable_text": authority.citable_text,
            }
        },
        outcome="success",
    )


# ---------------------------------------------------------------------------
# MCP dispatch
# ---------------------------------------------------------------------------


async def _dispatch_mcp(
    db: AsyncSession,
    user: User,
    gateway: Any,
    spec: ToolSpec,
    args: dict[str, Any],
    server_auth_map: dict[str, str],
    request_id: str | None,
    max_allowed_tier: int | None = None,
) -> ToolResult:
    """Dispatch an MCP tool call through the gateway.

    Resolves the per-user OAuth token when ``auth == "oauth"`` for the server.
    Returns ``None`` token (raises :class:`MCPAuthorizationRequired`) when no
    valid token is stored.

    For ``none``/``bearer`` servers, ``user_token=None`` is passed to the
    gateway call.

    ``max_allowed_tier`` is the resolved egress ceiling (issue #593) — the
    gateway enforces the same number the API applied. ``None`` means
    unconstrained.

    Cost is ``Decimal("0")`` in v1 — DE-344 defers per-provider tool cost.
    """
    auth_mode = server_auth_map.get(spec.provider, "none")
    user_token: str | None = None

    if auth_mode == "oauth":
        token = await get_valid_token(db, user_id=user.id, server=spec.provider)
        if token is None:
            # No stored token — direct the user through the authorize flow.
            raise MCPAuthorizationRequired(
                message=(
                    f"MCP server {spec.provider!r} requires authorization; "
                    f"connect via /api/v1/mcp/oauth/{spec.provider}/authorize"
                ),
                details={"server": spec.provider},
            )
        user_token = token

    result = await gateway.call_tool(
        spec.provider,
        spec.tool,
        args,
        max_allowed_tier=max_allowed_tier,
        user_token=user_token,
        request_id=request_id,
    )
    return ToolResult(cost_usd=Decimal("0"), data=result.get("payload"), outcome="success")


# ---------------------------------------------------------------------------
# execute_tool
# ---------------------------------------------------------------------------


async def execute_tool(
    db: AsyncSession,
    *,
    user: User,
    gateway: Any,
    spec: ToolSpec,
    args: dict[str, Any],
    cluster_cache: dict[Any, Any],
    server_auth_map: dict[str, str],
    assistant_message_id: UUID,
    chat_id: UUID | None = None,
    request_id: str | None = None,
    confirmation_state: str = "not_required",
    egress_ceiling: tuple[int | None, str | None] | None = None,
) -> ToolResult:
    """Execute a single approved read_only tool call through the governance substrate.

    Wraps the appropriate dispatch closure in
    :func:`~app.tools.governance.governed_tool_invocation` with
    ``origin="chat"``.

    Args:
        db: Active async ORM session.
        user: Authenticated user owning the turn.
        gateway: Gateway client (used for MCP dispatch).
        spec: The resolved :class:`~app.chat.tool_schemas.ToolSpec`.
        args: Parsed arguments from the model's ``tool_calls`` entry.
        cluster_cache: Request-scoped cache for research cluster/opinion data.
        server_auth_map: ``{server_name: auth_mode}`` — built once per turn
            from :func:`~app.mcp.service.list_servers`.
        assistant_message_id: The chat message id for the audit row.
        chat_id: Chat id for the audit row (optional).
        request_id: Correlation header value (optional).
        confirmation_state: Human-gate lifecycle label written to the
            ``tool_call_log`` row.  Default ``"not_required"`` preserves
            all existing callers (the loop's read_only inline path).
            Pass ``"approved"`` from the resume route's approve path so
            the EXECUTING audit row is stamped ``approved``/``executed``
            (separate from the gate row, which is the confirmation-request
            lifecycle record).
        egress_ceiling: Pre-resolved ``(ceiling, source)`` pair, as returned
            by :func:`app.tools.governance.resolve_tool_egress_ceiling`.
            The approve (resume) path passes
            ``min(original_proposal_ceiling, current_policy_ceiling)``.
            When ``None`` (normal chat path), the ceiling is resolved from
            the chat's current ``project_id`` at call time.

    Returns:
        :class:`~app.autonomous.guard.ToolResult` on success.

    Raises:
        :class:`~app.errors.ToolTierRefused`: When the provider's tier exceeds
            the resolved ``max_allowed_tier`` (``None`` only when no ceiling
            is set anywhere — no project, no operator default — in which
            case calls are unconstrained), or when the ceiling policy itself
            cannot be resolved (fail-closed, ``ceiling_source="unresolved"``).
        :class:`~app.errors.MCPAuthorizationRequired`: When the MCP server
            requires OAuth and no valid token is stored.
    """
    if spec.kind == "skill":
        intent = ToolIntent(spec.tool)
    elif spec.kind == "research":
        intent = ToolIntent.retrieve_caselaw
    elif spec.kind == "authority":
        intent = ToolIntent.retrieve_authority
    else:
        intent = ToolIntent.call_mcp_tool

    estimated_cost = await estimate_tool_cost(intent, args, db)

    # Authority tools (WS-E PR2a Task 3) are registry-driven: one shared
    # ToolSpec covers every enabled source, so `spec.provider` carries no
    # single source for it (see assemble_allowlist). Resolve the real
    # provider name per-call from the model-supplied `source` argument —
    # this is the value used for the tier check AND the tool_call_log audit
    # row. Non-authority kinds are unaffected (spec.provider as before).
    if spec.kind == "authority":
        source_type = str(args.get("source") or spec.provider or "")
        provider = await _resolve_authority_provider_name(
            gateway, source_type, request_id=request_id
        )
    else:
        provider = spec.provider

    provider_tier = (
        0 if spec.kind == "skill" else await resolve_provider_tier(provider, request_id=request_id)
    )

    # DE-358 item 6 / AG-03 (issue #593): resolve the matter-scoped egress
    # ceiling once per call. The same value reaches
    # ``governed_tool_invocation`` (tier check + audit row) and every
    # governed gateway ``call_tool`` below, so API and gateway can never
    # disagree. Skills execute locally and bypass the gateway, so the
    # ceiling is irrelevant to them (provider_tier=0 always passes).
    if egress_ceiling is not None:
        ceiling, ceiling_source = egress_ceiling
    else:
        ceiling, ceiling_source = await resolve_tool_egress_ceiling(
            db, project_id=None, chat_id=chat_id
        )

    async def _dispatch() -> ToolResult:
        if spec.kind == "skill":
            from sqlalchemy import select

            from app.models.chat import Chat
            from app.skills.tools import SkillTools, current_registry

            chat = await db.scalar(select(Chat).where(Chat.id == chat_id, Chat.owner_id == user.id))
            if chat is None or chat.archived_at is not None or spec.skill_binding is None:
                raise ToolNotGranted("Skill invocation is unavailable")
            return await SkillTools(current_registry()).execute(
                db,
                binding=spec.skill_binding,
                owner_id=user.id,
                project_id=chat.project_id,
                intent=intent,
                params=args,
            )
        elif spec.kind == "research":
            return await _dispatch_research(
                db, spec, args, cluster_cache, request_id, max_allowed_tier=ceiling
            )
        elif spec.kind == "authority":
            return await _dispatch_authority(
                db, spec, args, gateway, request_id, max_allowed_tier=ceiling
            )
        else:
            return await _dispatch_mcp(
                db,
                user,
                gateway,
                spec,
                args,
                server_auth_map,
                request_id,
                max_allowed_tier=ceiling,
            )

    return await governed_tool_invocation(
        db,
        origin="chat",
        provider=provider,
        tool=spec.tool,
        intent=intent,
        provider_tier=provider_tier,
        max_allowed_tier=ceiling,
        ceiling_source=ceiling_source,
        estimated_cost=estimated_cost,
        dispatch=_dispatch,
        span=None,  # OTel for chat tool-path is a follow-on DE
        confirmation_state=confirmation_state,
        user_id=user.id,
        chat_id=chat_id,
        message_id=assistant_message_id,
        args_digest=_args_digest(args),
        denied_on=(),
        request_id=request_id,
    )


# ---------------------------------------------------------------------------
# ChatToolLoop: the loop, one round at a time
# ---------------------------------------------------------------------------


@dataclass
class LoopRound:
    """What one model round did.

    Returned by :meth:`ChatToolLoop.next_round` after each round, so the
    caller has control between rounds. Every field but ``outcome`` is a
    name or a count, never tool arguments or results; ``outcome`` is the
    full outcome object, which carries arguments and messages, so it must
    not be sent anywhere as it is.

    ``number`` counts the rounds of this run, from 1 (a resumed turn starts
    again at 1; ``usage.rounds`` counts the whole turn). ``tools_offered``
    is ``False`` for the final no-tools round. ``tool_names`` are the
    names the model asked for, in order, unknown names included.
    ``governed_calls`` counts the calls that reached governance in this
    round (run or tier-refused). ``calls_used`` is the turn's count after
    the round, as the loop's cap reads it. ``usage`` is a copy of the
    turn's totals after the round. ``outcome`` is set on the round that
    ends the run and ``None`` otherwise.
    """

    number: int
    tools_offered: bool
    tool_names: tuple[str, ...]
    governed_calls: int
    calls_used: int
    usage: LoopUsage
    outcome: LoopOutcome | None = None


class ChatToolLoop:
    """The chat tool loop, run one model round per :meth:`next_round` call.

    :func:`run_chat_tool_loop` drives it to the end; a caller that needs
    control between rounds calls :meth:`next_round` itself and stops
    calling it when it wants no further round. Each call sends exactly one
    request to the gateway (the final no-tools round is a round of its
    own) and returns a :class:`LoopRound`. The round whose ``outcome`` is
    set is the last; calling again after it, or after a round that raised,
    raises :class:`~app.errors.InternalError`.

    The next round is built from :attr:`base_request` and :attr:`messages`
    as they are when it starts; a caller may rebind :attr:`base_request`
    between rounds. :attr:`allowlist`, :attr:`calls_used`, :attr:`outcome`
    and :attr:`done` are read-only. The constructor's arguments are those
    of :func:`run_chat_tool_loop`.
    """

    def __init__(
        self,
        db: AsyncSession,
        *,
        user: User,
        gateway: Any,
        base_request: ChatCompletionRequest,
        allowlist: ChatToolAllowlist,
        assistant_message_id: UUID,
        chat_id: UUID | None = None,
        calls_used: int = 0,
        cluster_cache: dict[Any, Any] | None = None,
        request_id: str | None = None,
        usage: LoopUsage | None = None,
    ) -> None:
        self._settings = get_settings()
        self._db = db
        self._user = user
        self._gateway = gateway
        self._assistant_message_id = assistant_message_id
        self._chat_id = chat_id
        self._cluster_cache: dict[Any, Any] = {} if cluster_cache is None else cluster_cache
        self._request_id = request_id
        # Rebindable between rounds: the next round is built from it.
        self.base_request = base_request
        # Fixed for the turn (read-only property). The connector sign-in map
        # (``_server_auth_map``) is built once from it, at the first round.
        # A slice that lets a loaded skill add tools must rebuild that map
        # when it extends the allowlist.
        self._allowlist = allowlist
        self._calls_used = calls_used
        # Turn totals: carried in on resume, added to on every round.
        self.usage = usage.copy() if usage is not None else LoopUsage()
        # Working message list — grows as tool results are appended.
        self.messages: list[dict[str, Any]] = [
            m.model_dump(exclude_none=True) for m in base_request.messages
        ]
        # Messages from this index on were added by this run's rounds.
        self._run_start = len(self.messages)
        # The last model response this run received (for a stopped reply).
        self._last_resp: Any = None
        # PR6c — retrieval-provenance: accumulate case-law sources across all rounds.
        self.tool_sources: list[ToolSourceRecord] = []
        self._seen_source_refs: set[str] = set()
        self._server_auth_map: dict[str, str] | None = None
        # Set by a round in which every call had an unknown name.
        self._synthesis_due = False
        self._rounds = 0
        self._outcome: LoopOutcome | None = None
        # Set when a round raised: the round's partial work (tools already
        # run, their audit rows written) is not in the loop's state, so the
        # round must not be sent again.
        self._failed = False

    @property
    def allowlist(self) -> ChatToolAllowlist:
        """The turn's tool allowlist. Fixed for the turn; see ``__init__``."""
        return self._allowlist

    @property
    def calls_used(self) -> int:
        """Governed tool calls used this turn, as the cap reads it."""
        return self._calls_used

    @property
    def outcome(self) -> LoopOutcome | None:
        """The outcome, once a round has returned one."""
        return self._outcome

    @property
    def done(self) -> bool:
        """``True`` once a round has returned an outcome."""
        return self._outcome is not None

    def stop(self, reason: StopReason) -> LoopStopped:
        """End the loop at this round boundary and return the stopped outcome.

        Called between rounds, never during one, so no round or tool call
        is cut short. Raises :class:`~app.errors.InternalError` if the loop
        has already ended or a round raised.
        """
        if self._outcome is not None:
            raise InternalError("chat tool loop: stop called after the loop ended")
        if self._failed:
            raise InternalError("chat tool loop: stop called after a round failed")
        written = "\n\n".join(
            m["content"].strip()
            for m in self.messages[self._run_start :]
            if m.get("role") == "assistant"
            and isinstance(m.get("content"), str)
            and m["content"].strip()
        )
        usage = self.usage.copy()
        resp = self._last_resp
        stopped = LoopStopped(
            text=stopped_reply_text(reason, usage.rounds, written),
            usage_prompt=usage.prompt_tokens,
            usage_completion=usage.completion_tokens,
            tier=resp.routed_inference_tier if resp is not None else None,
            provider=resp.routed_provider if resp is not None else None,
            model=resp.model if resp is not None else None,
            applied_skills=resp.lq_ai_applied_skills if resp is not None else None,
            messages=self.messages,
            calls_used=self._calls_used,
            tool_sources=list(self.tool_sources),
            usage=usage,
            reason=reason,
            rounds=usage.rounds,
        )
        self._outcome = stopped
        return stopped

    async def next_round(self) -> LoopRound:
        """Run one model round and return what it did.

        Raises :class:`~app.errors.InternalError` if the loop has ended or
        an earlier round raised. An exception from the round itself
        (cancellation included) is re-raised unchanged, and the loop is
        then failed. The round's progress events are dropped; a caller
        that wants them uses :meth:`round_steps`.
        """
        async with aclosing(self.round_steps()) as steps:
            async for item in steps:
                if isinstance(item, LoopRound):
                    return item
        raise InternalError("chat tool loop: a round ended without a result")

    async def round_steps(self) -> AsyncGenerator[LoopProgress | LoopRound, None]:
        """Run one model round, yielding its progress events as they happen.

        Yields a :class:`LoopProgress` as each step starts and ends, then
        the round's :class:`LoopRound`, which is always the last item. The
        same rules as :meth:`next_round` apply: a caller that closes the
        iterator before the :class:`LoopRound` arrives has abandoned the
        round, and the loop is then failed.
        """
        if self._outcome is not None:
            raise InternalError("chat tool loop: next_round called after the loop ended")
        if self._failed:
            raise InternalError("chat tool loop: next_round called after a round failed")
        round_done = False
        try:
            async with aclosing(self._round_steps()) as steps:
                async for item in steps:
                    round_done = isinstance(item, LoopRound)
                    yield item
        except BaseException:
            if not round_done:
                self._failed = True
            raise

    async def _round_steps(self) -> AsyncGenerator[LoopProgress | LoopRound, None]:
        server_auth_map = self._server_auth_map
        if server_auth_map is None:
            # Build the server-auth map once per turn from list_servers.  Only
            # ``auth == "oauth"`` servers need per-user token resolution; for
            # ``none``/``bearer`` we pass user_token=None to the gateway.
            raw_servers = (
                await list_servers(request_id=self._request_id)
                if any(spec.kind == "mcp" for spec in self._allowlist.specs.values())
                else []
            )
            server_auth_map = {s["name"]: s.get("auth", "none") for s in raw_servers}
            self._server_auth_map = server_auth_map
        self._rounds += 1

        # ── Final no-tools round ────────────────────────────────────────────
        # When the cap is reached (after a round, or already on entry when
        # resuming from a confirmed call that pushed us to the limit), or the
        # previous round's calls were all unknown names, the round is sent
        # without tools.
        if self._synthesis_due or self._calls_used >= self._settings.chat_tool_call_cap:
            yield round_started_event(self._rounds, tools_offered=False)
            final_resp = await _final_synthesis_round(
                self._gateway, self.base_request, self.messages, self._request_id, self.usage
            )
            self._last_resp = final_resp
            yield self._end_round(
                _build_loop_final(
                    final_resp, self.messages, self._calls_used, self.tool_sources, self.usage
                ),
                tools_offered=False,
                tool_names=(),
                governed_calls=0,
            )
            return
        async with aclosing(self._tool_round(server_auth_map)) as steps:
            async for item in steps:
                yield item

    def _end_round(
        self,
        outcome: LoopOutcome | None,
        *,
        tools_offered: bool,
        tool_names: tuple[str, ...],
        governed_calls: int,
    ) -> LoopRound:
        self._outcome = outcome
        return LoopRound(
            number=self._rounds,
            tools_offered=tools_offered,
            tool_names=tool_names,
            governed_calls=governed_calls,
            calls_used=self._calls_used,
            usage=self.usage.copy(),
            outcome=outcome,
        )

    async def _tool_round(
        self, server_auth_map: dict[str, str]
    ) -> AsyncGenerator[LoopProgress | LoopRound, None]:
        messages = self.messages
        usage = self.usage
        request_id = self._request_id
        round_number = self._rounds

        # ── Build this round's request with tools ──────────────────────────
        round_request = _build_request(
            self.base_request,
            messages,
            tools=self._allowlist.function_schemas(),
            tool_choice="auto",
        )
        yield round_started_event(round_number, tools_offered=True)
        resp = await _call_round(self._gateway, round_request, request_id, usage)
        self._last_resp = resp

        choice = resp.choices[0]
        finish_reason = choice.finish_reason
        msg = choice.message

        # ── Terminal: no tool calls ──────────────────────────────────────────
        if finish_reason != "tool_calls" or not msg.tool_calls:
            yield self._end_round(
                _build_loop_final(resp, messages, self._calls_used, self.tool_sources, usage),
                tools_offered=True,
                tool_names=(),
                governed_calls=0,
            )
            return

        tool_names = tuple(_tool_call_name(tc) for tc in msg.tool_calls)

        # ── Process tool calls in this round ─────────────────────────────────
        # The assistant message (with its tool_calls) goes into the working
        # message list AFTER we collect all result messages for this round.
        # (We collect results first, then append the assistant message + all
        #  results at once per the OpenAI multi-turn tool pattern.)
        tool_result_msgs: list[dict[str, Any]] = []

        # governed_count: number of calls routed to execute_tool this round
        # (both successfully executed AND ToolTierRefused counts — those calls
        # DID reach governance and wrote an audit row).  Hallucinated calls
        # (spec is None) are NOT counted: they never reached governance, so
        # they must not consume cap budget.  This ensures the cap bounds real
        # governed tool work, not model confusion about available tools.
        governed_count: int = 0

        for tc in msg.tool_calls:
            tc_id: str = tc["id"]
            fn_name: str = tc["function"]["name"]
            try:
                tc_args: dict[str, Any] = json.loads(tc["function"]["arguments"])
            except (json.JSONDecodeError, KeyError):
                tc_args = {}

            # ── (b.2) Hallucinated tool name — policy refusal ──────────────
            spec = self._allowlist.resolve(fn_name)
            if spec is None:
                log.warning(
                    "chat_tool_loop: hallucinated tool %r — appending policy refusal",
                    fn_name,
                    extra={"event": "chat_tool_loop_hallucinated_tool", "tool": fn_name},
                )
                tool_result_msgs.append(_tool_error_message(tc_id, "tool not permitted"))
                continue

            # ── (b.3) Destructive / requires_confirmation gate ────────────
            if spec.destructive or spec.requires_confirmation:
                # Only the FIRST such call in a round triggers the gate;
                # remaining proposed calls are abandoned for this turn.
                tier = await resolve_provider_tier(spec.provider, request_id=request_id)
                yield self._end_round(
                    LoopConfirmation(
                        spec=spec,
                        args=tc_args,
                        tier=tier,
                        args_summary=_args_digest(tc_args),
                        # Carry current messages (BEFORE appending assistant msg)
                        # so Task 6/7 can resume correctly.
                        messages=messages,
                        calls_used=self._calls_used,
                        usage=usage,
                    ),
                    tools_offered=True,
                    tool_names=tool_names,
                    governed_calls=governed_count,
                )
                return

            # ── (b.4) Read-only — execute (counts as governed) ───────────
            governed_count += 1
            yield tool_started_event(spec, round_number)
            try:
                result = await execute_tool(
                    self._db,
                    user=self._user,
                    gateway=self._gateway,
                    spec=spec,
                    args=tc_args,
                    cluster_cache=self._cluster_cache,
                    server_auth_map=server_auth_map,
                    assistant_message_id=self._assistant_message_id,
                    chat_id=self._chat_id,
                    request_id=request_id,
                )
                tool_result_msgs.append(tool_result_message(tc_id, result))
                # retrieval-provenance: record the sources this call surfaced
                # (case-law clusters and, per DE-350, generic MCP consultations).
                for rec in collect_tool_sources(spec, result.data):
                    if rec.external_ref is None or rec.external_ref not in self._seen_source_refs:
                        if rec.external_ref is not None:
                            self._seen_source_refs.add(rec.external_ref)
                        self.tool_sources.append(rec)
                yield tool_finished_event(spec, result, round_number)
            except ToolNotGranted as exc:
                tool_result_msgs.append(_tool_error_message(tc_id, "skill tool refused"))
                yield tool_raised_event(spec, exc, round_number)
            except MCPAuthorizationRequired as exc:
                yield tool_raised_event(spec, exc, round_number)
                yield self._end_round(
                    LoopMcpAuth(
                        server=spec.provider,
                        authorize_url=None,
                        messages=messages,
                        calls_used=self._calls_used,
                        usage=usage,
                    ),
                    tools_offered=True,
                    tool_names=tool_names,
                    governed_calls=governed_count,
                )
                return
            except ToolTierRefused as exc:
                # ToolTierRefused still counts as governed: governed_tool_invocation
                # was called and wrote an audit row before raising.
                log.info(
                    "chat_tool_loop: ToolTierRefused for %r/%r — appending error message",
                    spec.provider,
                    spec.tool,
                    extra={
                        "event": "chat_tool_loop_tier_refused",
                        "provider": spec.provider,
                        "tool": spec.tool,
                    },
                )
                tool_result_msgs.append(_tool_error_message(tc_id, "tool tier refused"))
                yield tool_raised_event(spec, exc, round_number)
            except Exception as exc:
                # The loop fails as before; the call's end is reported first.
                yield tool_raised_event(spec, exc, round_number)
                raise

        # ── Append assistant tool_calls message + all result messages ─────
        # Convert the assistant message to dict, preserving tool_calls.
        asst_dict = msg.model_dump(exclude_none=True)
        messages.append(asst_dict)
        messages.extend(tool_result_msgs)

        # Increment by governed calls only (executed + tier-refused).
        # Hallucinated calls (unknown function names) are excluded: they never
        # reached governance so they must not consume the per-turn cap budget.
        self._calls_used += governed_count

        # ── Termination guard: all-hallucination round ────────────────────
        # If every proposed call this round was hallucinated (governed_count
        # == 0) the model made no progress toward the cap and would loop
        # forever.  The next round is the final no-tools round, so the model
        # synthesises from whatever it has gathered so far.  (Reaching the
        # cap is read at the start of the next round.)
        if governed_count == 0:
            self._synthesis_due = True

        yield self._end_round(
            None,
            tools_offered=True,
            tool_names=tool_names,
            governed_calls=governed_count,
        )


def _tool_call_name(tc: Any) -> str:
    """The function name of one proposed tool call, or ``""`` if it has none."""
    try:
        name = tc["function"]["name"]
    except (KeyError, TypeError):
        return ""
    return name if isinstance(name, str) else ""


# ---------------------------------------------------------------------------
# run_chat_tool_loop
# ---------------------------------------------------------------------------


async def run_chat_tool_loop(
    db: AsyncSession,
    *,
    user: User,
    gateway: Any,
    base_request: ChatCompletionRequest,
    allowlist: ChatToolAllowlist,
    assistant_message_id: UUID,
    chat_id: UUID | None = None,
    calls_used: int = 0,
    cluster_cache: dict[Any, Any] | None = None,
    request_id: str | None = None,
    usage: LoopUsage | None = None,
    stop: TurnStop | None = None,
) -> LoopOutcome:
    """Run the agentic chat tool-loop until a terminal outcome is reached.

    A thin driver over :class:`ChatToolLoop`: it calls
    :meth:`ChatToolLoop.next_round` until a round returns an outcome.

    Each round:
    1. Call the gateway (NON-streaming) with the current message list and
       ``tools=allowlist.function_schemas()`` / ``tool_choice="auto"``.
    2. If ``finish_reason != "tool_calls"`` or no ``tool_calls`` on the
       message → return :class:`LoopFinal`.
    3. For each tool call in the round:
       a. Resolve ``spec = allowlist.resolve(fn_name)``.
       b. If ``spec is None`` (model hallucinated) → append a policy-refusal
          ``role="tool"`` error message for that ``tool_call_id``; continue.
       c. If ``spec.destructive or spec.requires_confirmation`` → return
          :class:`LoopConfirmation` for the first such call (remaining calls
          in the round are abandoned; documented above).
       d. Otherwise (read_only & not destructive & not requires_confirmation)
          → call :func:`execute_tool`; on :class:`~app.errors.ToolTierRefused`
          append an error tool message and continue; on
          :class:`~app.errors.MCPAuthorizationRequired` → return
          :class:`LoopMcpAuth`.
    4. Append the assistant tool_calls message + the collected tool result
       messages to ``messages``; increment ``calls_used``.
    5. If ``calls_used >= settings.chat_tool_call_cap`` → fire one final
       round WITHOUT tools to let the model synthesise.

    Args:
        db: Active async ORM session.
        user: Authenticated user owning the turn.
        gateway: Gateway client (must implement ``chat_completion``).
        base_request: The base :class:`~app.schemas.gateway.ChatCompletionRequest`
            used for this turn. Rebuilt each round with the growing ``messages``
            list. The caller sets ``model``, ``stream=False``, and any LQ.AI
            extensions; the loop handles ``tools`` and ``tool_choice``.
        allowlist: The per-turn :class:`~app.chat.tool_schemas.ChatToolAllowlist`
            assembled by Task 3.
        assistant_message_id: UUID of the assistant message row (used as
            ``message_id`` in the governance audit row).
        calls_used: Number of tool calls already executed this turn (non-zero
            when resuming after :class:`LoopConfirmation`).
        cluster_cache: Request-scoped cache for research cluster/opinion data.
            ``None`` initialises to an empty dict.
        request_id: Correlation header value forwarded to gateway / services.
        usage: Token and cost totals already spent on this turn (non-empty
            when resuming a paused turn). ``None`` starts from zero. Every
            round this call makes, the final no-tools round included, is
            added to a copy; the outcome carries the totals.
        stop: The turn's stop state. It is read before each round, the
            first included; once a stop is asked for, no further round
            starts and the outcome is a :class:`LoopStopped`. A round that
            has started always finishes, and if it ends the loop (a final
            answer or a pause) that outcome stands.

    Returns:
        One of :class:`LoopFinal` (or its :class:`LoopStopped`),
        :class:`LoopConfirmation`, or :class:`LoopMcpAuth`.
    """
    loop = ChatToolLoop(
        db,
        user=user,
        gateway=gateway,
        base_request=base_request,
        allowlist=allowlist,
        assistant_message_id=assistant_message_id,
        chat_id=chat_id,
        calls_used=calls_used,
        cluster_cache=cluster_cache,
        request_id=request_id,
        usage=usage,
    )
    while True:
        if stop is not None and stop.reason is not None:
            return loop.stop(stop.reason)
        step = await loop.next_round()
        if step.outcome is not None:
            return step.outcome


async def iter_chat_tool_loop(
    db: AsyncSession,
    *,
    user: User,
    gateway: Any,
    base_request: ChatCompletionRequest,
    allowlist: ChatToolAllowlist,
    assistant_message_id: UUID,
    chat_id: UUID | None = None,
    calls_used: int = 0,
    cluster_cache: dict[Any, Any] | None = None,
    request_id: str | None = None,
    usage: LoopUsage | None = None,
    stop: TurnStop | None = None,
) -> AsyncGenerator[LoopProgress | LoopOutcome, None]:
    """:func:`run_chat_tool_loop`, yielding progress events as they happen.

    Takes the same arguments, runs the same rounds and reads ``stop`` the
    same way. Yields each :class:`LoopProgress` as its step starts or
    ends, then the outcome, which is always the last item. An exception
    from a round propagates as it does from :func:`run_chat_tool_loop`.
    """
    loop = ChatToolLoop(
        db,
        user=user,
        gateway=gateway,
        base_request=base_request,
        allowlist=allowlist,
        assistant_message_id=assistant_message_id,
        chat_id=chat_id,
        calls_used=calls_used,
        cluster_cache=cluster_cache,
        request_id=request_id,
        usage=usage,
    )
    while not loop.done:
        if stop is not None and stop.reason is not None:
            loop.stop(stop.reason)
            break
        async with aclosing(loop.round_steps()) as steps:
            async for item in steps:
                if isinstance(item, LoopProgress):
                    yield item
    outcome = loop.outcome
    if outcome is None:  # pragma: no cover - ``done`` means an outcome is set
        raise InternalError("chat tool loop: ended without an outcome")
    yield outcome


# ---------------------------------------------------------------------------
# Internal helpers
# ---------------------------------------------------------------------------


_SYNTHESIS_DIRECTIVE = (
    "Tool access is now disabled for this turn (the per-turn tool-call limit "
    "was reached). Do not request any further tools. Using only the "
    "information already gathered in the tool results above, write your "
    "complete final answer to the user's request now. If some information is "
    "missing, answer with what you have and note the gap explicitly."
)


def _round_usage(resp: Any) -> tuple[int, int, int | None]:
    """Read one round's prompt tokens, completion tokens and cost (micros).

    The only place a round's tokens and cost are read. Rounds are sent
    non-streaming, so both come from the response body: ``usage`` and
    the gateway's ``cost_estimate`` (a USD float, ``None`` when no rate
    is configured for the routed model). The cost is converted to micros
    here, once per round, with the same helper the reply row uses.
    """
    usage = getattr(resp, "usage", None)
    prompt = getattr(usage, "prompt_tokens", 0) if usage is not None else 0
    completion = getattr(usage, "completion_tokens", 0) if usage is not None else 0
    cost = getattr(resp, "cost_estimate", None)
    cost_micros: int | None = None
    if isinstance(cost, int | float) and not isinstance(cost, bool):
        cost_micros = usd_to_micros(float(cost))
    return (
        prompt if isinstance(prompt, int) else 0,
        completion if isinstance(completion, int) else 0,
        cost_micros,
    )


async def _call_round(
    gateway: Any,
    request: ChatCompletionRequest,
    request_id: str | None,
    usage: LoopUsage,
) -> Any:
    """Send one model round and add its tokens and cost to ``usage``."""
    resp = await gateway.chat_completion(request, request_id=request_id)
    usage.add_round(*_round_usage(resp))
    return resp


async def _final_synthesis_round(
    gateway: Any,
    base_request: ChatCompletionRequest,
    messages: list[dict[str, Any]],
    request_id: str | None,
    usage: LoopUsage,
) -> Any:
    """Issue the final no-tools round with an explicit synthesis directive.

    Flipping tools off and re-sending the message list verbatim leaves the
    model mid-research with no instruction to stop and write — empirically it
    then returns empty content (the cap-hit "blank answer" bug: a turn that
    exhausts the tool-call cap mid-research persisted a zero-length assistant
    message). Appending an explicit synthesis directive makes the model
    compose its answer from what it has already gathered.

    The directive is appended to a COPY of ``messages`` so it is sent to the
    model for this round only and never leaks into the persisted turn history.
    """
    synth_messages = [*messages, {"role": "user", "content": _SYNTHESIS_DIRECTIVE}]
    return await _call_round(
        gateway,
        _build_request(base_request, synth_messages, tools=None, tool_choice="none"),
        request_id,
        usage,
    )


def _build_request(
    base: ChatCompletionRequest,
    messages: list[dict[str, Any]],
    tools: list[dict[str, Any]] | None,
    tool_choice: str | None,
) -> ChatCompletionRequest:
    """Rebuild the request for each gateway round.

    Copies all fields from ``base`` but replaces ``messages``, ``tools``,
    and ``tool_choice``.  Uses ``model_copy`` (Pydantic v2) so LQ.AI
    extension fields (skill refs, anonymize, etc.) are preserved.
    """
    # Reconstruct the message objects from dicts
    msg_objects = [
        ChatCompletionMessage(**m) if not isinstance(m, ChatCompletionMessage) else m
        for m in messages
    ]
    return base.model_copy(
        update={
            "messages": msg_objects,
            "tools": tools,
            "tool_choice": tool_choice,
            "stream": False,
        }
    )


def _build_loop_final(
    resp: Any,
    messages: list[dict[str, Any]],
    calls_used: int,
    tool_sources: list[ToolSourceRecord] | None = None,
    usage: LoopUsage | None = None,
) -> LoopFinal:
    """Build a :class:`LoopFinal` from the last round's response.

    Text, tier, provider and model come from the last round. Tokens and
    cost are the turn's totals in ``usage``, which already includes the
    last round.
    """
    choice = resp.choices[0]
    if usage is None:
        usage = LoopUsage()
        usage.add_round(*_round_usage(resp))
    return LoopFinal(
        text=choice.message.content or "",
        usage_prompt=usage.prompt_tokens,
        usage_completion=usage.completion_tokens,
        tier=resp.routed_inference_tier,
        provider=resp.routed_provider,
        model=resp.model,
        applied_skills=resp.lq_ai_applied_skills,
        messages=messages,
        calls_used=calls_used,
        tool_sources=tool_sources or [],
        usage=usage,
    )
