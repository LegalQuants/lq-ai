"""Tokens and cost of the model calls a chat turn makes beside its chat-model rounds.

A tool-loop turn calls the chat model once per round (summed by
:class:`app.chat.tool_loop.LoopUsage`). The same turn can also call an
embedding model (the knowledge-base query) and citation-judge models (the
checks run on the reply after the last round). :class:`TurnCosts` keeps
those calls by kind, and :class:`MeteredGateway` is how they are counted: the
turn passes a metered gateway to the code that makes those calls, and every
call it forwards adds its tokens and cost under one kind.

Costs are kept as :class:`~decimal.Decimal` USD, not integer micros: an
embedding's cost is returned at eight decimal places and is often below one
micro, so rounding each call to micros would count most of them as zero.

A call whose route has no price (the gateway returned no cost) is counted in
``unpriced_calls``. That kind's cost is then unknown (``None``) and is shown
blank; the other kinds keep theirs.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from decimal import Decimal, InvalidOperation
from typing import Any

from app.clients.gateway import EmbeddingsResult, EnsembleConfig, GatewayClient
from app.schemas.gateway import ChatCompletionRequest, ChatCompletionResponse

EMBEDDING = "embedding"
"""Kind: an embeddings call (the knowledge-base query)."""

CITATION_JUDGE = "citation_judge"
"""Kind: a citation-judge chat completion run on the reply."""


def _count(value: Any) -> int:
    """A non-negative int, or 0 for anything else (bools included)."""
    if isinstance(value, bool) or not isinstance(value, int):
        return 0
    return max(value, 0)


def _usd(value: Any) -> Decimal | None:
    """A finite, non-negative USD amount, or ``None`` (unpriced or unreadable)."""
    if isinstance(value, bool) or not isinstance(value, int | float | str | Decimal):
        return None
    try:
        amount = Decimal(str(value))
    except InvalidOperation:
        return None
    if not amount.is_finite() or amount < 0:
        return None
    return amount


@dataclass
class KindCost:
    """Running totals for one kind of call."""

    calls: int = 0
    prompt_tokens: int = 0
    completion_tokens: int = 0
    priced_cost_usd: Decimal = field(default_factory=Decimal)
    unpriced_calls: int = 0

    @property
    def cost_usd(self) -> Decimal | None:
        """This kind's cost, or ``None`` if any of its calls was unpriced."""
        return None if self.unpriced_calls else self.priced_cost_usd

    def to_state(self) -> dict[str, int | str]:
        return {
            "calls": self.calls,
            "prompt_tokens": self.prompt_tokens,
            "completion_tokens": self.completion_tokens,
            "priced_cost_usd": format(self.priced_cost_usd, "f"),
            "unpriced_calls": self.unpriced_calls,
        }

    @classmethod
    def from_state(cls, state: Any) -> KindCost:
        """Rebuild from :meth:`to_state`; an unreadable value reads as 0."""
        if not isinstance(state, dict):
            return cls()
        return cls(
            calls=_count(state.get("calls")),
            prompt_tokens=_count(state.get("prompt_tokens")),
            completion_tokens=_count(state.get("completion_tokens")),
            priced_cost_usd=_usd(state.get("priced_cost_usd")) or Decimal(0),
            unpriced_calls=_count(state.get("unpriced_calls")),
        )


@dataclass
class TurnCosts:
    """A turn's non-chat-model calls, by kind. A kind that made no call is absent."""

    kinds: dict[str, KindCost] = field(default_factory=dict)

    def add(
        self, kind: str, *, prompt_tokens: int, completion_tokens: int, cost_usd: Decimal | None
    ) -> None:
        """Add one call (``cost_usd=None`` = unpriced)."""
        entry = self.kinds.setdefault(kind, KindCost())
        entry.calls += 1
        entry.prompt_tokens += prompt_tokens
        entry.completion_tokens += completion_tokens
        if cost_usd is None:
            entry.unpriced_calls += 1
        else:
            entry.priced_cost_usd += cost_usd

    @property
    def priced_cost_usd(self) -> Decimal:
        """The known cost over every kind; unpriced calls add nothing."""
        return sum((k.priced_cost_usd for k in self.kinds.values()), Decimal(0))

    def copy(self) -> TurnCosts:
        return TurnCosts.from_state(self.to_state())

    def to_record(self) -> dict[str, dict[str, int | str | None]]:
        """The turn record's form: per kind, calls, tokens and cost as a
        decimal string, or ``None`` when the kind had an unpriced call."""
        record: dict[str, dict[str, int | str | None]] = {}
        for name, k in sorted(self.kinds.items()):
            cost = k.cost_usd
            record[name] = {
                "calls": k.calls,
                "prompt_tokens": k.prompt_tokens,
                "completion_tokens": k.completion_tokens,
                "cost_usd": None if cost is None else format(cost, "f"),
            }
        return record

    def to_state(self) -> dict[str, dict[str, int | str]]:
        return {name: k.to_state() for name, k in self.kinds.items()}

    @classmethod
    def from_state(cls, state: Any) -> TurnCosts:
        if not isinstance(state, dict):
            return cls()
        return cls(
            kinds={
                str(name): KindCost.from_state(value)
                for name, value in state.items()
                if isinstance(value, dict)
            }
        )


class MeteredGateway(GatewayClient):
    """Borrow a gateway for one turn; count each model call under one kind.

    Owns no HTTP client (the borrowed one is closed by its owner). Only the
    calls the turn's embedding and citation-judge code makes are forwarded:
    ``chat_completion``, ``embeddings`` and the two configuration reads.
    """

    def __init__(self, gateway: GatewayClient, costs: TurnCosts, kind: str) -> None:
        self._gateway = gateway
        self._costs = costs
        self._kind = kind

    async def chat_completion(
        self,
        request: ChatCompletionRequest,
        *,
        request_id: str | None = None,
        configuration_revision: str | None = None,
    ) -> ChatCompletionResponse:
        kwargs: dict[str, str] = {}
        if request_id is not None:
            kwargs["request_id"] = request_id
        if configuration_revision is not None:
            kwargs["configuration_revision"] = configuration_revision
        response = await self._gateway.chat_completion(request, **kwargs)
        usage = getattr(response, "usage", None)
        self._costs.add(
            self._kind,
            prompt_tokens=_count(getattr(usage, "prompt_tokens", 0)),
            completion_tokens=_count(getattr(usage, "completion_tokens", 0)),
            cost_usd=_usd(getattr(response, "cost_estimate", None)),
        )
        return response

    async def embeddings(
        self,
        *,
        model: str,
        input_: str | list[str],
        request_id: str | None = None,
        chat_id: uuid.UUID | None = None,
        message_id: uuid.UUID | None = None,
    ) -> EmbeddingsResult:
        kwargs: dict[str, Any] = {"model": model, "input_": input_}
        if request_id is not None:
            kwargs["request_id"] = request_id
        if chat_id is not None:
            kwargs["chat_id"] = chat_id
        if message_id is not None:
            kwargs["message_id"] = message_id
        result = await self._gateway.embeddings(**kwargs)
        usage = result.payload.get("usage") if isinstance(result.payload, dict) else None
        self._costs.add(
            self._kind,
            prompt_tokens=_count(usage.get("prompt_tokens")) if isinstance(usage, dict) else 0,
            completion_tokens=0,
            cost_usd=_usd(result.cost_estimate),
        )
        return result

    async def get_citation_engine_judge_model(self, *, fallback: str = "fast") -> str:
        return await self._gateway.get_citation_engine_judge_model(fallback=fallback)

    async def get_citation_engine_ensemble_config(self) -> EnsembleConfig | None:
        return await self._gateway.get_citation_engine_ensemble_config()


def metered(
    gateway: GatewayClient | None, costs: TurnCosts | None, kind: str
) -> GatewayClient | None:
    """``gateway`` metered into ``costs``, or ``gateway`` unchanged when either is ``None``."""
    if gateway is None or costs is None:
        return gateway
    return MeteredGateway(gateway, costs, kind)
