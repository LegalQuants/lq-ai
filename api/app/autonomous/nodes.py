"""LangGraph nodes for the Autonomous executor — M4-A2/A3.

Five phase nodes run sequentially:

1. :func:`make_intake_node` — intake phase: retrieve context from KB
   when ``kb_id`` is provided in state.
2. :func:`make_analysis_node` — analysis phase: evaluate the
   incoming trigger against retrieved chunks, run skills / playbooks.
3. :func:`make_drafting_node` — drafting phase: parse the analysis
   node's structured output and dispatch per-item findings / memories /
   precedents via the chokepoint.
4. :func:`make_ethics_review_node` — ethics-review phase: validate
   the proposed output for privilege sensitivity, scope creep, etc.
5. :func:`make_delivery_node` — delivery phase: notify the user /
   downstream system and wrap up the session.

**A3.3b wiring:** nodes call the real
:func:`~app.autonomous.guard.guarded_tool_call` from
:mod:`app.autonomous.guard`. The old stub in this module is removed.

**Brake-commit contract:** :exc:`~app.errors.AutonomousBrake`
(SessionHalted / CostCapReached / ToolNotGranted) propagates from
:func:`~app.autonomous.guard.guarded_tool_call` to the executor's
terminal handler, which commits and persists the halt-state latch +
audit rows the chokepoint flushed. A node that catches a brake locally
MUST commit before returning, or the latch and audit row are silently
lost (the A2 data-loss class — see :mod:`app.autonomous.guard`).

Factory-closure style: each ``make_*_node`` function returns an async
callable bound to the resources it needs (``db``, ``gateway``) so the
LangGraph node functions remain pure-ish over the state dict and
:class:`~langgraph.graph.StateGraph` merge semantics stay clean.
"""

from __future__ import annotations

import dataclasses
import logging
from datetime import UTC, datetime
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.autonomous.audit import AuditedRetrievalOwnershipDenied, autonomous_audit
from app.autonomous.enums import ToolIntent
from app.autonomous.guard import guarded_tool_call
from app.autonomous.phases import run_phase_transition
from app.autonomous.planner import (
    PLANNER_ALLOWLIST,
    EvidenceItem,
    build_planner_messages,
    collect_evidence,
    parse_planner_decision,
    summarize_observation,
    validate_action_args,
)
from app.autonomous.prompts import assemble_analysis_messages, assemble_synthesis_messages
from app.autonomous.receipt import build_receipt_safe
from app.autonomous.state import AutonomousSessionState
from app.autonomous.structured_output import parse_structured_output
from app.config import DEFAULT_MAX_ANALYSIS_STEPS, get_settings
from app.errors import AutonomousBrake
from app.graph_types import AsyncStateNode
from app.models.autonomous import AutonomousSession
from app.research.registry import resolve_available_sources
from app.schemas.autonomous import Phase

logger = logging.getLogger(__name__)


# ---------------------------------------------------------------------------
# Phase node factories
# ---------------------------------------------------------------------------


# Cutoff that makes the since-scoped fetch return every document in a KB.
_ALL_TIME = "1970-01-01T00:00:00+00:00"


def make_intake_node(
    db: AsyncSession,
    gateway: Any = None,
) -> AsyncStateNode[AutonomousSessionState]:
    """Build the intake-phase node bound to a DB session.

    The intake node transitions the session to :attr:`Phase.intake`
    then dispatches on the session's ``params`` to call
    :func:`~app.autonomous.guard.guarded_tool_call` with
    :attr:`~app.autonomous.enums.ToolIntent.retrieve_chunks` in the
    mode matching the trigger that spawned the session (M4 Tasks 9/10):

    * Watch path — ``params["file_id"]`` present: scope to the arriving
      file's chunks via mode 2 of ``_handle_retrieve_chunks``.
    * Schedule path — ``params["kb_id"]`` + ``params["since"]``: scope
      to docs attached to the KB after ``since`` (the schedule's prior
      ``last_run_at``) via mode 3.
    * Manual path — ``trigger_kind="manual"`` with ``params["kb_id"]`` and
      no ``since``: mode 3 from the epoch, so every document in the KB.
    * Schedule first-tick — ``params["kb_id"]`` with no ``since``: no
      baseline yet; skip retrieval and set
      ``first_tick_no_baseline=True`` so downstream nodes know the
      empty input is intentional.
    * No-target — neither ``file_id`` nor ``kb_id``: stay empty;
      delivery still completes with an empty-findings notification.

    Brakes (:exc:`~app.errors.AutonomousBrake`) propagate to the
    executor's terminal handler per the brake-commit contract.
    """

    async def intake_node(state: AutonomousSessionState) -> dict[str, Any]:
        session_id = state["session_id"]
        session = await db.get(AutonomousSession, session_id)
        if session is None:
            logger.error(
                "autonomous.intake_node: session not found",
                extra={"event": "autonomous_intake_session_missing", "session_id": session_id},
            )
            return {"error": f"session {session_id} not found in intake_node"}

        logger.info(
            "autonomous.intake_node: entering",
            extra={"event": "autonomous_intake_enter", "session_id": session_id},
        )
        await run_phase_transition(session, Phase.intake, db)
        await db.flush()

        updates: dict[str, Any] = {"current_phase": str(Phase.intake)}

        params = session.params or {}
        kb_id = params.get("kb_id")
        file_id = params.get("file_id")
        since = params.get("since")

        if file_id:
            # Watch path: scope to the arriving file's chunks (mode 2).
            result = await guarded_tool_call(
                session,
                ToolIntent.retrieve_chunks,
                {
                    "kb_id": str(kb_id) if kb_id else None,
                    "file_id": str(file_id),
                },
                db,
                gateway,
            )
            updates["retrieved_chunks"] = result.data.get("chunks", []) if result.data else []
        elif kb_id and (since or session.trigger_kind == "manual"):
            # Schedule path: scope to docs attached after `since` (mode 3).
            # A manual run has no baseline to wait for, so it reads every
            # document in the KB.
            result = await guarded_tool_call(
                session,
                ToolIntent.retrieve_chunks,
                {"kb_id": str(kb_id), "since": since or _ALL_TIME},
                db,
                gateway,
            )
            updates["retrieved_chunks"] = result.data.get("chunks", []) if result.data else []
        elif kb_id:
            # First-tick schedule (last_run_at was NULL at spawn): no
            # baseline yet — record the marker and skip retrieval.
            updates["retrieved_chunks"] = []
            updates["first_tick_no_baseline"] = True
        else:
            # No target at all — degenerate session (test/manual). Stay
            # empty; delivery will still complete with an empty-findings
            # notification.
            updates["retrieved_chunks"] = []

        return updates

    return intake_node


async def _run_analysis_loop(
    session: AutonomousSession,
    *,
    query: str,
    params: dict[str, Any],
    chunks: list[dict[str, Any]],
    model: str,
    synthesis_intent: ToolIntent,
    db: AsyncSession,
    gateway: Any,
) -> dict[str, Any]:
    """The governed plan→act→observe→replan loop for matter-scoped sessions (WS-D PR1).

    Every step goes through :func:`~app.autonomous.guard.guarded_tool_call`
    (R5→R6→R4); bounded by ``max_analysis_steps`` + R4's cost cap.

    Brake invariant (addendum §A): :exc:`~app.errors.AutonomousBrake` from
    the action dispatch propagates immediately (brake-commit contract); every
    other exception from the action handler is caught as a non-fatal failed
    observation so a bad model-supplied arg never crashes the loop.

    P3 invariant: ``analysis_plan_trace`` carries counts/intents/short
    rationales/halt-reason only — never raw tool payloads.
    """
    max_steps = int(params.get("max_analysis_steps") or DEFAULT_MAX_ANALYSIS_STEPS)
    observations: list[str] = []
    trace: list[dict[str, str]] = []
    evidence: list[EvidenceItem] = []
    halt_reason = "step_cap"
    steps = 0

    # WS-E PR1a: resolve authority sources once before the loop (P3 minimal —
    # name/type/jurisdiction/coverage only; never auth/cost).  Passed into
    # build_planner_messages so the planner can choose an available source for
    # retrieve_authority.  Richer source↔query matching is PR2.
    try:
        available_sources = await resolve_available_sources(gateway)
    except Exception:
        logger.warning(
            "autonomous.analysis_loop: failed to resolve authority sources; continuing with empty list",
            extra={"event": "autonomous_authority_source_resolve_failed"},
            exc_info=True,
        )
        available_sources = []

    from app.config import get_settings
    from app.errors import ToolNotGranted
    from app.skills.binding import resolve_binding
    from app.skills.tools import SKILL_TOOL_MODELS, SkillTools, current_registry

    allowed = PLANNER_ALLOWLIST
    skill_tool_schemas = None
    binding = None
    settings = get_settings()
    optional_enabled = bool(settings.skill_workspaces_enabled or settings.skill_script_runner_url)
    try:
        registry = current_registry()
    except ToolNotGranted:
        # Only the operator-enabled tools require a registry to be present.
        if optional_enabled:
            raise
        registry = None
    record = (
        registry.current().get(str(params.get("skill_ref") or "")) if registry is not None else None
    )
    if (
        registry is not None
        and record is not None
        and (optional_enabled or (settings.skill_reference_read_enabled and record.on_demand_paths))
    ):
        binding = await resolve_binding(db, session.user_id, record.name, registry)
        optional = SkillTools(registry, settings).available(binding) if binding else ()
        allowed = frozenset((*allowed, *optional))
        if optional:
            assert binding is not None
            skill_tool_schemas = {
                "instructions": binding.instructions,
                "helpers": [s.model_dump() for s in binding.capabilities.scripts],
                "reference_files": [
                    {"path": path, "size_bytes": snap.size_bytes}
                    for path, snap in binding.reference_snapshots
                ],
                "tools": {
                    intent.value: SKILL_TOOL_MODELS[intent].model_json_schema()
                    for intent in optional
                },
            }

    while steps < max_steps:
        plan_res = await guarded_tool_call(
            session,
            ToolIntent.plan,
            {
                "model": model,
                "messages": build_planner_messages(
                    goal=query,
                    observations=observations,
                    allowlist=allowed,
                    available_sources=available_sources,
                    skill_tools=skill_tool_schemas,
                ),
                "anonymize": False,
            },
            db,
            gateway,
        )
        decision = parse_planner_decision((plan_res.data or {}).get("content"), allowlist=allowed)
        if decision is None:
            halt_reason = "planner_unparseable"
            break
        if decision.done:
            halt_reason = "planner_done"
            trace.append({"step": str(steps), "intent": "done", "rationale": decision.rationale})
            break

        if decision.next_intent is None:  # parser guarantees this won't happen; -O-safe belt
            halt_reason = "planner_unparseable"
            break
        try:
            validate_action_args(decision.next_intent, decision.args)
            act = await guarded_tool_call(
                session,
                decision.next_intent,
                decision.args,
                db,
                gateway,
                expected_skill_binding=binding,
            )
        except AutonomousBrake:
            raise  # brakes (SessionHalted/CostCapReached/ToolNotGranted) propagate
        except AuditedRetrievalOwnershipDenied:
            # The ownership gate already flushed the closing refusal. Keep
            # the established nonfatal observation without double-counting it.
            observations.append(f"{decision.next_intent.value} → failed ({ValueError.__name__})")
        except Exception as exc:  # validation/dispatch failure is a non-fatal observation
            observations.append(f"{decision.next_intent.value} → failed ({type(exc).__name__})")
            # Close the attempt in the audit trail. The chokepoint writes a
            # ``started`` row before it dispatches and its closing row only
            # after the handler returns, so a handler that raises left
            # ``started`` with nothing after it, and an argument rejected by
            # validate_action_args left no row at all. Either way the receipt
            # could not tell a failed call from one still in flight. Counts
            # and types only (P3): the exception class name, never its text.
            await autonomous_audit(
                db,
                session,
                "tool_call",
                tool=str(decision.next_intent),
                outcome="error",
                error_type=type(exc).__name__,
            )
        else:
            try:
                observations.append(
                    summarize_observation(decision.next_intent, decision.rationale, act)
                )
                evidence.extend(
                    collect_evidence(decision.next_intent, act, start_n=len(evidence) + 1)
                )
            except AutonomousBrake:
                raise
            except Exception as exc:
                # Dispatch already succeeded and has its closing audit row.
                # Keep postprocessing failures non-fatal for the planner.
                observations.append(
                    f"{decision.next_intent.value} → postprocessing failed ({type(exc).__name__})"
                )
        trace.append(
            {
                "step": str(steps),
                "intent": decision.next_intent.value,
                "rationale": decision.rationale,
            }
        )
        steps += 1

    # Build the evidence dicts ONCE: used both as the synthesis prompt input
    # and as analysis_evidence in the returned state.  vars() CANNOT be used
    # here because EvidenceItem is @dataclass(slots=True); dataclasses.asdict
    # is the correct serialiser.
    evidence_dicts = [dataclasses.asdict(e) for e in evidence]
    synth = await guarded_tool_call(
        session,
        synthesis_intent,
        {
            "model": model,
            "messages": await assemble_synthesis_messages(
                session,
                goal=query,
                observations=observations,
                chunks=chunks,
                evidence=evidence_dicts,
                db=db,
            ),
            "anonymize": True,
        },
        db,
        gateway,
    )
    return {
        "current_phase": str(Phase.analysis),
        "analysis_content": (synth.data or {}).get("content"),
        "analysis_outcome": synth.outcome,
        "analysis_plan_trace": {
            "steps": steps,
            "halt_reason": halt_reason,
            "decisions": trace,
        },
        "analysis_evidence": evidence_dicts,  # JSONable; consumed by delivery (P3: not in trace)
    }


def make_analysis_node(
    db: AsyncSession,
    gateway: Any = None,
) -> AsyncStateNode[AutonomousSessionState]:
    """Build the analysis-phase node bound to a DB session.

    The analysis node transitions the session to :attr:`Phase.analysis`
    then makes ONE guarded inference call through the chokepoint:

    * If state carries ``first_tick_no_baseline`` (set by intake on a
      schedule's first cron tick — no baseline yet), the node skips the
      inference call entirely and returns ``analysis_content=None``;
      downstream drafting emits the empty-findings notification.
    * If the session's ``params`` carries neither ``skill_ref`` nor
      ``playbook_id``, the node also skips the call (a degenerate
      no-target session — downstream emits a "no autonomous target
      configured" finding).
    * Otherwise the node assembles messages via
      :func:`~app.autonomous.prompts.assemble_analysis_messages` from
      the skill's SKILL.md body / playbook render plus the retrieved
      chunks, picks ``ToolIntent.run_playbook`` when ``playbook_id`` is
      set else ``ToolIntent.run_skill``, picks a model from
      ``params["model"]`` -> :attr:`settings.autonomous_default_model`,
      and calls :func:`~app.autonomous.guard.guarded_tool_call` with
      ``anonymize=True``.

    The LLM's response text lands in ``state["analysis_content"]`` and
    the call's outcome (``"success"`` or ``"gateway_error"``) lands in
    ``state["analysis_outcome"]`` — both consumed by the drafting node
    (Task 12) and the tolerant structured-output parser (Task 8).

    Brakes (:exc:`~app.errors.AutonomousBrake`) propagate to the
    executor's terminal handler per the brake-commit contract.
    """

    async def analysis_node(state: AutonomousSessionState) -> dict[str, Any]:
        if state.get("error"):
            return {}

        session_id = state["session_id"]
        session = await db.get(AutonomousSession, session_id)
        if session is None:
            return {"error": f"session {session_id} not found in analysis_node"}

        logger.info(
            "autonomous.analysis_node: entering",
            extra={"event": "autonomous_analysis_enter", "session_id": session_id},
        )
        await run_phase_transition(session, Phase.analysis, db)
        await db.flush()

        # First-tick schedule (intake had no baseline to retrieve against):
        # skip the inference call entirely; downstream drafting handles the
        # empty-input case.
        if state.get("first_tick_no_baseline"):
            return {
                "current_phase": str(Phase.analysis),
                "analysis_content": None,
                "first_tick_no_baseline": True,
            }

        params = session.params or {}
        skill_ref = params.get("skill_ref")
        playbook_id = params.get("playbook_id")
        if not skill_ref and not playbook_id:
            # Degenerate no-target session — drafting emits the
            # "no autonomous target configured" finding (Task 12).
            return {
                "current_phase": str(Phase.analysis),
                "analysis_content": None,
            }

        settings = get_settings()
        model = params.get("model") or settings.autonomous_default_model
        query = (state.get("query") or "").strip()

        if query:
            # Matter-scoped session: run the governed plan→act→observe→replan
            # loop (WS-D PR1).  The loop gate only engages when the session
            # carries a non-empty matter goal; query-less sessions (cron/watch/
            # schedule) take the unchanged single-call path below.
            # I1: choose the synthesis intent that matches the session target so
            # the synthesis call audits honestly (run_playbook vs run_skill).
            synthesis_intent = ToolIntent.run_playbook if playbook_id else ToolIntent.run_skill
            return await _run_analysis_loop(
                session,
                query=query,
                params=params,
                chunks=state.get("retrieved_chunks") or [],
                model=model,
                synthesis_intent=synthesis_intent,
                db=db,
                gateway=gateway,
            )

        # ---- unchanged single-call path (query-less sessions) ----
        chunks = state.get("retrieved_chunks") or []
        messages = await assemble_analysis_messages(session, chunks=chunks, db=db)
        intent = ToolIntent.run_playbook if playbook_id else ToolIntent.run_skill

        result = await guarded_tool_call(
            session,
            intent,
            {
                "model": model,
                "messages": messages,
                "anonymize": True,
            },
            db,
            gateway,
        )

        return {
            "current_phase": str(Phase.analysis),
            "analysis_content": (result.data or {}).get("content"),
            "analysis_outcome": result.outcome,
        }

    return analysis_node


def make_drafting_node(
    db: AsyncSession,
    gateway: Any = None,
) -> AsyncStateNode[AutonomousSessionState]:
    """Build the drafting-phase node bound to a DB session.

    The drafting node transitions the session to :attr:`Phase.drafting`,
    then turns the analysis node's raw ``analysis_content`` into a set of
    durable proposals — each dispatched as its OWN
    :func:`~app.autonomous.guard.guarded_tool_call` so every finding,
    memory, and precedent is independently brake-checked and audited.

    Four input cases, in priority order:

    1. ``analysis_outcome == "gateway_error"`` — the analysis inference
       call failed at the gateway. Emit ONE explanatory finding
       (severity ``warn``) and continue honestly; no findings/memories/
       precedents are fabricated from a failed call.
    2. ``first_tick_no_baseline`` — the schedule's first cron tick had no
       baseline to analyze. Emit ONE ``info`` "baseline set" finding.
    3. Unparseable ``analysis_content`` — the tolerant parser
       (:func:`~app.autonomous.structured_output.parse_structured_output`)
       returns ``is_structured=False``. Emit ONE ``info`` finding carrying
       the raw content (truncated) so nothing is silently dropped.
    4. Structured output — dispatch each parsed finding via
       :attr:`~app.autonomous.enums.ToolIntent.emit_finding`, each
       suggested memory via
       :attr:`~app.autonomous.enums.ToolIntent.propose_memory`, and each
       suggested precedent via
       :attr:`~app.autonomous.enums.ToolIntent.propose_precedent`. The
       parser's ``privilege_concerns`` / ``scope_concerns`` are forwarded
       in the returned state for the ethics-review node. When the session
       opted in to artifacts (``params["emit_artifacts"]`` truthy — Donna
       ask #8), each parsed artifact is additionally dispatched via
       :attr:`~app.autonomous.enums.ToolIntent.emit_artifact`; skip /
       storage-error outcomes surface as honest explanatory findings
       (two or more storage failures aggregate into ONE warn finding
       naming every failed artifact — DE-333).

    Every return path emits ``findings`` (the list of dispatched finding
    dicts), ``findings_count`` (its length), and ``artifacts_count`` (the
    number of artifacts PERSISTED through the chokepoint; 0 on cases 1-3
    and when the opt-in flag is off) — ``findings_count`` counts findings
    ONLY, never memories, precedents, or artifacts (though the
    artifact-explanatory info/warn findings DO count: they go through
    ``emit_finding`` like any other finding).

    Brakes propagate to the executor's terminal handler per the
    brake-commit contract.
    """

    async def drafting_node(state: AutonomousSessionState) -> dict[str, Any]:
        if state.get("error"):
            return {}

        session_id = state["session_id"]
        session = await db.get(AutonomousSession, session_id)
        if session is None:
            return {"error": f"session {session_id} not found in drafting_node"}

        logger.info(
            "autonomous.drafting_node: entering",
            extra={"event": "autonomous_drafting_enter", "session_id": session_id},
        )
        await run_phase_transition(session, Phase.drafting, db)
        await db.flush()

        # Case 1 — honest gateway_error path: emit ONE explanatory finding.
        if state.get("analysis_outcome") == "gateway_error":
            finding = {
                "title": "Autonomous analysis failed at the gateway",
                "summary": (
                    "The analysis inference call returned a gateway error. "
                    "No findings, memories, or precedents were produced."
                ),
                "severity": "warn",
            }
            await guarded_tool_call(
                session,
                ToolIntent.emit_finding,
                {"finding": finding},
                db,
                gateway,
            )
            return {
                "current_phase": str(Phase.drafting),
                "findings": [finding],
                "findings_count": 1,
                "artifacts_count": 0,
            }

        # Case 2 — schedule first tick: emit ONE baseline finding.
        if state.get("first_tick_no_baseline"):
            finding = {
                "title": "First scheduled tick — baseline set",
                "summary": (
                    "No documents attached before this run; "
                    "the next run will analyze what arrives in between."
                ),
                "severity": "info",
            }
            await guarded_tool_call(
                session,
                ToolIntent.emit_finding,
                {"finding": finding},
                db,
                gateway,
            )
            return {
                "current_phase": str(Phase.drafting),
                "findings": [finding],
                "findings_count": 1,
                "artifacts_count": 0,
            }

        parsed = parse_structured_output(state.get("analysis_content"))

        # Case 3 — tolerant fallback: ONE finding carrying the raw content.
        if not parsed.is_structured:
            finding = {
                "title": "Unstructured autonomous output",
                "summary": parsed.raw_content[:8000] if parsed.raw_content else "(empty)",
                "severity": "info",
            }
            await guarded_tool_call(
                session,
                ToolIntent.emit_finding,
                {"finding": finding},
                db,
                gateway,
            )
            return {
                "current_phase": str(Phase.drafting),
                "findings": [finding],
                "findings_count": 1,
                "artifacts_count": 0,
            }

        # Case 4 — structured: dispatch each item as its own guarded call.
        findings: list[dict[str, Any]] = []
        for finding in parsed.findings:
            await guarded_tool_call(
                session,
                ToolIntent.emit_finding,
                {"finding": finding},
                db,
                gateway,
            )
            findings.append(finding)

        for memory in parsed.suggested_memories:
            await guarded_tool_call(
                session,
                ToolIntent.propose_memory,
                {
                    "category": memory.get("category", "general"),
                    "content": memory.get("content", ""),
                    # rationale is accepted but ignored by the handler
                    # (AutonomousMemory has no rationale column); passed per
                    # the M4-D2 design — harmless.
                    "rationale": memory.get("rationale"),
                },
                db,
                gateway,
            )

        for precedent in parsed.suggested_precedents:
            await guarded_tool_call(
                session,
                ToolIntent.propose_precedent,
                {
                    "pattern_kind": precedent.get("pattern_kind", "general"),
                    "summary": precedent.get("summary", ""),
                },
                db,
                gateway,
            )

        # Donna ask #8 — document-grade artifacts, OPT-IN ONLY. When the
        # session flag is off, ``parsed.artifacts`` is ignored entirely
        # (defense-in-depth: the model was never instructed to emit the
        # ``artifacts`` key, so an unasked-for emission must never persist —
        # and no finding is emitted about it either).
        artifacts_count = 0
        if (session.params or {}).get("emit_artifacts") and parsed.artifacts:
            # (name, error_text) per storage failure — findings are emitted
            # AFTER the loop so N>=2 failures aggregate into ONE warn
            # finding instead of one per artifact (DE-333). Audit rows for
            # every emit_artifact attempt are unaffected: the chokepoint
            # writes them at dispatch time.
            storage_failures: list[tuple[str, str]] = []
            for artifact in parsed.artifacts:
                result = await guarded_tool_call(
                    session,
                    ToolIntent.emit_artifact,
                    {
                        "artifact": {
                            "name": artifact.get("name"),
                            # Key mapping: ARTIFACT_OUTPUT_INSTRUCTION tells
                            # the model to emit ``content_md``; the chokepoint
                            # handler takes ``content``. Tolerate both so a
                            # model that emits ``content`` anyway still lands.
                            "content": artifact.get("content_md") or artifact.get("content") or "",
                            "mime": "text/markdown",
                        }
                    },
                    db,
                    gateway,
                )
                data = result.data or {}
                if data.get("artifact_id"):
                    # Persisted — only real persists count toward the tally.
                    artifacts_count += 1
                    continue
                if data.get("skipped") == "no_target_kb":
                    # The session has no target KB, so EVERY remaining
                    # artifact would skip for the same reason — emit ONE
                    # ``info`` finding total (not one per artifact) and stop
                    # attempting further artifacts.
                    artifact_name = str(artifact.get("name") or "(unnamed)")[:255]
                    finding = {
                        "title": "Artifact not persisted — no target knowledge base",
                        "summary": (
                            f"The run produced the artifact "
                            f"{artifact_name!r} but has no "
                            "target knowledge base to save it into. Configure a "
                            "target KB on the schedule or watch to persist "
                            "artifacts."
                        ),
                        "severity": "info",
                    }
                    await guarded_tool_call(
                        session,
                        ToolIntent.emit_finding,
                        {"finding": finding},
                        db,
                        gateway,
                    )
                    findings.append(finding)
                    break
                if data.get("skipped") == "empty_content":
                    # Nothing to persist and nothing to explain — counted
                    # nowhere; the remaining artifacts may still be fine.
                    continue
                if result.outcome == "storage_error":
                    # Storage failures are per-artifact (and possibly
                    # transient) — record the failure and continue with the
                    # remaining artifacts; the warn finding(s) are emitted
                    # after the loop (aggregated when N>=2, DE-333).
                    error_text = str(data.get("error") or "")[:500]
                    artifact_name = str(artifact.get("name") or "(unnamed)")[:255]
                    storage_failures.append((artifact_name, error_text))
                    continue

            if storage_failures:
                if len(storage_failures) == 1:
                    # A single failure keeps the per-artifact message: the
                    # name AND the error text stay actionable.
                    artifact_name, error_text = storage_failures[0]
                    summary = (
                        f"The artifact {artifact_name!r} "
                        f"could not be uploaded to object storage: {error_text}"
                    )
                else:
                    # N>=2 failures almost always share one cause (object
                    # storage down) — ONE aggregated warn finding naming
                    # every failed artifact, not one per artifact (DE-333).
                    names = ", ".join(name for name, _ in storage_failures)
                    # Audit rows record the outcome, not the error text — keep
                    # each distinct error here so the finding stays actionable.
                    errors = "; ".join(dict.fromkeys(err for _, err in storage_failures))
                    summary = (
                        f"{len(storage_failures)} artifacts could not be "
                        f"stored — object storage unavailable: {names} "
                        f"(error: {errors})"
                    )
                finding = {
                    "title": "Artifact persistence failed at storage",
                    "summary": summary,
                    "severity": "warn",
                }
                await guarded_tool_call(
                    session,
                    ToolIntent.emit_finding,
                    {"finding": finding},
                    db,
                    gateway,
                )
                findings.append(finding)

        # ``findings_count`` counts findings ONLY — memories, precedents,
        # and artifacts are deliberately excluded (the artifact-explanatory
        # info/warn findings above DO count: they were dispatched through
        # emit_finding and appended to ``findings`` like any other finding).
        return {
            "current_phase": str(Phase.drafting),
            "findings": findings,
            "findings_count": len(findings),
            "artifacts_count": artifacts_count,
            "privilege_concerns": parsed.privilege_concerns,
            "scope_concerns": parsed.scope_concerns,
        }

    return drafting_node


def make_ethics_review_node(
    db: AsyncSession,
    gateway: Any = None,
) -> AsyncStateNode[AutonomousSessionState]:
    """Build the ethics-review-phase node bound to a DB session.

    The ethics-review node transitions the session to
    :attr:`Phase.ethics_review`, then emits ONE guarded
    :attr:`~app.autonomous.enums.ToolIntent.emit_finding` summarizing the
    ``privilege_concerns`` / ``scope_concerns`` the drafting node (Task 12)
    forwarded from the structured-output JSON. When both lists are empty it
    emits a single ``info`` "no concerns flagged" finding. A dedicated
    ethics LLM gate is a future enhancement (DE); ``emit_finding`` is the
    only tool intent permitted in this phase.

    Brakes propagate to the executor's terminal handler per the
    brake-commit contract.
    """

    async def ethics_review_node(state: AutonomousSessionState) -> dict[str, Any]:
        if state.get("error"):
            return {}

        session_id = state["session_id"]
        session = await db.get(AutonomousSession, session_id)
        if session is None:
            return {"error": f"session {session_id} not found in ethics_review_node"}

        logger.info(
            "autonomous.ethics_review_node: entering",
            extra={"event": "autonomous_ethics_review_enter", "session_id": session_id},
        )
        await run_phase_transition(session, Phase.ethics_review, db)
        await db.flush()

        privilege = state.get("privilege_concerns") or []
        scope = state.get("scope_concerns") or []

        # Drafting forwards the concern lists only when it parsed a structured
        # analysis. Without them there was nothing to review.
        if "privilege_concerns" not in state:
            title = "Ethics review: not performed"
            summary = "There was no structured analysis output to review."
        elif privilege or scope:
            summary_lines: list[str] = []
            if privilege:
                summary_lines.append(f"Privilege concerns ({len(privilege)}):")
                summary_lines.extend(f"  - {c}" for c in privilege)
            if scope:
                summary_lines.append(f"Scope concerns ({len(scope)}):")
                summary_lines.extend(f"  - {c}" for c in scope)
            title = "Ethics-review concerns flagged"
            summary = "\n".join(summary_lines)
        else:
            title = "Ethics review: no concerns flagged"
            summary = (
                "The analysis output did not surface privilege or scope concerns. "
                "A dedicated ethics LLM gate is a future enhancement (DE)."
            )

        await guarded_tool_call(
            session,
            ToolIntent.emit_finding,
            {"finding": {"title": title, "summary": summary, "severity": "info"}},
            db,
            gateway,
        )

        return {"current_phase": str(Phase.ethics_review)}

    return ethics_review_node


def make_delivery_node(
    db: AsyncSession,
    gateway: Any = None,
) -> AsyncStateNode[AutonomousSessionState]:
    """Build the delivery-phase node bound to a DB session.

    The delivery node transitions the session to :attr:`Phase.delivery`,
    calls :func:`~app.autonomous.guard.guarded_tool_call` with
    :attr:`~app.autonomous.enums.ToolIntent.notify` to write the
    in-app notification row (payload always carries ``finding_count`` AND
    ``artifact_count`` — Donna ask #8; the body mentions documents only
    when ``artifact_count > 0``), writes the terminal
    ``autonomous_session.completed`` audit row (so the receipt's
    ``terminal_reason`` populates; it carries ``artifacts_count`` next to
    ``findings_count``), then marks the session as completed and commits.

    Brakes propagate to the executor's terminal handler per the
    brake-commit contract.
    """

    async def delivery_node(state: AutonomousSessionState) -> dict[str, Any]:
        if state.get("error"):
            return {}

        session_id = state["session_id"]
        session = await db.get(AutonomousSession, session_id)
        if session is None:
            return {"error": f"session {session_id} not found in delivery_node"}

        logger.info(
            "autonomous.delivery_node: entering",
            extra={"event": "autonomous_delivery_enter", "session_id": session_id},
        )
        await run_phase_transition(session, Phase.delivery, db)

        # Notify the user via the chokepoint — this is the canonical tool
        # call in the delivery phase; it must not bypass the gate.
        findings_count = state.get("findings_count", len(state.get("findings") or []))
        artifact_count = state.get("artifacts_count", 0)
        # Counts only, no content — one sentence; the document clause is
        # appended only when artifacts persisted. The payload ALWAYS carries
        # artifact_count (0 is honest, and lets a client distinguish
        # "feature present, zero artifacts" from a pre-artifacts payload).
        body = f"Session completed with {findings_count} finding(s)"
        if artifact_count > 0:
            body += f" and {artifact_count} document(s) saved to the knowledge base"
        body += "."
        await guarded_tool_call(
            session,
            ToolIntent.notify,
            {
                "title": "Autonomous session complete",
                "body": body,
                "payload": {"finding_count": findings_count, "artifact_count": artifact_count},
            },
            db,
            gateway,
        )

        # Write the terminal 'completed' audit row BEFORE build_receipt so the
        # receipt's terminal_reason derives from it (bug fix: 2026-05-27
        # acceptance showed terminal_reason=None because no completed row existed).
        await autonomous_audit(
            db,
            session,
            "completed",
            cost_total_usd=str(session.cost_total_usd or "0"),
            findings_count=findings_count,
            artifacts_count=artifact_count,
        )
        session.status = "completed"
        session.completed_at = datetime.now(UTC)
        # Persist the receipt into result BEFORE the commit so the JSONB
        # column is populated atomically with the terminal status update.
        # build_receipt reads audit rows that were flushed during the run
        # and are visible in the same session/transaction.
        receipt = await build_receipt_safe(session, db)
        # D5 transparency: if the agentic-loop ran, merge its plan trace into
        # the receipt under "plan_trace".  Strictly additive — only injected
        # when the trace exists in state (query-less / non-matter sessions have
        # no trace and their receipt shape is unchanged).  We must guard against
        # build_receipt_safe returning None (DE-325 best-effort contract) —
        # skip the merge in that case; the session still transitions to terminal.
        plan_trace = state.get("analysis_plan_trace")
        if isinstance(receipt, dict) and plan_trace is not None:
            receipt["plan_trace"] = plan_trace
        # WS-D PR2: fiduciary ledger + gate for matter sessions (best-effort).
        # Re-parse analysis_content to recover findings WITH their citations
        # (single source of truth — drafting node strips citations from the
        # state "findings" list; re-parsing from the raw content is the correct
        # approach). Isolated in a SAVEPOINT so a flush error inside the bridge
        # rolls back ONLY the manufactured chat/citation rows and leaves the
        # outer transaction (session status + audit rows) usable for the
        # terminal commit — the PR1-C1 lesson.
        parsed = parse_structured_output(state.get("analysis_content"))
        findings = parsed.findings if parsed.is_structured else []
        evidence = state.get("analysis_evidence") or []
        work_product = state.get("analysis_content") or ""
        if findings and evidence and work_product:
            try:
                from app.autonomous.ledger_bridge import build_session_ledger

                async with db.begin_nested():  # SAVEPOINT — isolates best-effort enrichment
                    verdict = await build_session_ledger(
                        db,
                        session=session,
                        work_product_text=work_product,
                        findings=findings,
                        evidence=evidence,
                        gateway=gateway,
                    )
                if verdict is not None and isinstance(receipt, dict):
                    receipt["fiduciary_gate"] = verdict
            except Exception:
                logger.warning(
                    "autonomous ledger bridge failed",
                    extra={
                        "event": "autonomous_ledger_bridge_failed",
                        "session_id": session_id,
                    },
                    exc_info=True,
                )
        session.result = receipt
        await db.commit()

        return {"current_phase": str(Phase.delivery)}

    return delivery_node
