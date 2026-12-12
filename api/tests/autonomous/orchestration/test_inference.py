"""Actual store/guard with direct inference bindings and stub gateway responses."""

import asyncio
from collections.abc import Awaitable, Callable
from copy import deepcopy
from decimal import Decimal
from types import SimpleNamespace
from typing import Any
from uuid import uuid4

import pytest
import pytest_asyncio

from app.autonomous.guard import ToolResult
from app.autonomous.orchestration.effects import GuardedEffects
from app.autonomous.orchestration.inference import InferenceRoutes
from app.autonomous.orchestration.policy import InferencePolicy
from app.errors import Conflict, Forbidden, ValidationError
from app.models.autonomous import AutonomousSession
from app.models.orchestration import (
    OrchestrationAccount as Account,
    OrchestrationEffect as Effect,
    OrchestrationRoot as Root,
)
from app.schemas.autonomous import Phase
from app.schemas.gateway import ChatCompletionRequest


class Gateway:
    def __init__(self) -> None:
        self.config: dict[str, Any] = {
            "configuration_revision": "a" * 64,
            "providers": [
                {
                    "name": "selected",
                    "type": "openai",
                    "tier": 1,
                    "enabled": True,
                    "base_url": "https://fixture.invalid",
                }
            ],
            "model_aliases": {"smart": {"primary": {"provider": "other", "model": "expensive"}}},
            "inference_tiers": {"overrides": {}, "defaults": {}},
            "cost_tracking": {
                "enabled": True,
                "rates": {"selected/native": {"input_per_mtok": "2", "output_per_mtok": "6"}},
            },
            "anonymization": {"enabled": True, "apply_at_tiers": [1]},
        }
        self.requests: list[ChatCompletionRequest] = []
        self.config_reads = 0
        self.config_hook: Callable[[], Awaitable[None]] | None = None
        self.response_changes: dict[str, Any] = {}
        self.prompt_tokens, self.completion_tokens = 10, 5
        self.entered = asyncio.Event()
        self.release = asyncio.Event()
        self.release.set()

    async def get_admin_config(self) -> dict[str, Any]:
        self.config_reads += 1
        if self.config_hook:
            await self.config_hook()
        return deepcopy(self.config)

    async def chat_completion(
        self, request: ChatCompletionRequest, *, configuration_revision: str
    ) -> SimpleNamespace:
        assert configuration_revision == self.config["configuration_revision"]
        self.requests.append(request)
        self.entered.set()
        await self.release.wait()
        return SimpleNamespace(
            **{
                "model": "native-provider-version-label",
                "routed_provider": "selected",
                "routed_model": "native",
                "routed_inference_tier": 1,
                "anonymization_applied": True,
                "choices": [
                    SimpleNamespace(message=SimpleNamespace(content="result"), finish_reason="stop")
                ],
                "usage": SimpleNamespace(
                    prompt_tokens=self.prompt_tokens, completion_tokens=self.completion_tokens
                ),
                **self.response_changes,
            }
        )


@pytest_asyncio.fixture
async def inference_env(policy_env: SimpleNamespace) -> SimpleNamespace:
    env = policy_env
    policy = InferencePolicy(
        provider="selected", native_model="native", max_input_bytes=32768, max_output_tokens=256
    )
    env.config.current = env.config.current.model_copy(update={"inference": policy})
    env.plan = env.plan.model_copy(update={"policy_version": env.config.current.version()})
    env.gateway = Gateway()
    env.routes = InferenceRoutes(gateway=env.gateway, operator=lambda: env.config.current)
    env.effects = GuardedEffects(
        env.store, skills=env.holder, gateway=env.gateway, inference=env.routes
    )
    await env.store.save_plan(env.plan, actor_id=env.owner_id)
    await env.store.approve(
        env.root_id, actor_id=env.owner_id, revision=1, plan_hash=env.plan.approval_hash()
    )
    env.claim = await env.store.claim(env.root_id, env.root_id, worker_id=uuid4(), seconds=60)
    return env


async def infer(
    env: SimpleNamespace, *, key: str = "infer:one", inputs: dict[str, Any] | None = None
) -> ToolResult:
    return await env.effects.infer(
        env.claim, effect_key=key, phase=Phase.analysis, inputs=inputs or {}
    )


async def test_direct_route_and_conservative_accounting_are_recoverable(
    inference_env: SimpleNamespace,
) -> None:
    env = inference_env
    result = await infer(env, inputs={"model": "unpriced", "max_tokens": 99999})
    request = env.gateway.requests[0]
    assert request.model == "selected/native" and request.max_tokens == 256
    assert request.minimum_inference_tier == request.lq_ai_project_minimum_inference_tier == 1
    assert request.anonymize is True and not request.lq_ai_skills
    assert str(env.root_id) not in request.model_dump_json()
    accounting = result.data["accounting"]
    assert result.cost_usd == Decimal(accounting["reserved_usd"])
    assert result.cost_usd > Decimal(accounting["reported_usage_cost_usd"])
    assert await infer(env, inputs={"model": "unpriced", "max_tokens": 99999}) == result
    assert len(env.gateway.requests) == 1 and env.gateway.config_reads == 2
    async with env.factory.begin() as db:
        account = await db.get(Account, env.root_id)
        assert account.reserved_usd == 0 and account.spent_usd == result.cost_usd
        assert (await db.get(AutonomousSession, env.root_id)).cost_total_usd == result.cost_usd


@pytest.mark.parametrize(
    "mutation",
    [
        "unpriced",
        "disabled_pricing",
        "negative",
        "nan",
        "enormous",
        "bool_rate",
        "alias_collision",
        "disabled_provider",
        "missing_provider",
        "duplicate_provider",
        "weak_tier",
        "anonymization_disabled",
        "anonymization_wrong_tier",
        "revision_missing",
        "revision_malformed",
    ],
)
async def test_unavailable_route_or_pricing_refuses_before_admission(
    inference_env: SimpleNamespace, mutation: str
) -> None:
    env = inference_env
    config = env.gateway.config
    if mutation == "unpriced":
        config["cost_tracking"]["rates"] = {}
    elif mutation == "disabled_pricing":
        config["cost_tracking"]["enabled"] = False
    elif mutation in {"negative", "nan", "enormous", "bool_rate"}:
        config["cost_tracking"]["rates"]["selected/native"]["input_per_mtok"] = {
            "negative": "-1",
            "nan": "NaN",
            "enormous": "1e100000000",
            "bool_rate": True,
        }[mutation]
    elif mutation == "alias_collision":
        config["model_aliases"]["selected/native"] = config["model_aliases"]["smart"]
    elif mutation == "disabled_provider":
        config["providers"][0]["enabled"] = False
    elif mutation == "missing_provider":
        config["providers"] = []
    elif mutation == "duplicate_provider":
        config["providers"].append(deepcopy(config["providers"][0]))
    elif mutation == "weak_tier":
        config["providers"][0]["tier"] = 2
    elif mutation == "anonymization_disabled":
        config["anonymization"]["enabled"] = False
    elif mutation == "anonymization_wrong_tier":
        config["anonymization"]["apply_at_tiers"] = [4]
    elif mutation == "revision_missing":
        del config["configuration_revision"]
    else:
        config["configuration_revision"] = "invalid"
    with pytest.raises(Forbidden, match="route, protection or pricing"):
        await infer(env)
    assert not env.gateway.requests
    async with env.factory.begin() as db:
        assert await db.get(Effect, (env.root_id, "infer:one")) is None


@pytest.mark.parametrize("tiers", [[1], []])
async def test_legacy_gateway_cannot_receive_privileged_text(
    inference_env: SimpleNamespace, tiers: list[int]
) -> None:
    env = inference_env
    env.gateway.config["anonymization"]["apply_at_tiers"] = tiers
    privileged = env.plan.root.model_copy(update={"privileged": True})
    messages = [
        {"role": "system", "content": "Review the matter."},
        {"role": "user", "content": "Private question."},
    ]
    with pytest.raises(Forbidden, match="route, protection or pricing"):
        await env.routes.bind(env.plan, privileged, messages)
    assert not env.gateway.requests


@pytest.mark.parametrize("layer", ["pair", "provider", "type"])
async def test_tier_overrides_follow_gateway_precedence(
    inference_env: SimpleNamespace, layer: str
) -> None:
    env = inference_env
    env.gateway.config["providers"][0]["tier"] = 5
    tiers = env.gateway.config["inference_tiers"]
    if layer == "pair":
        tiers["overrides"] = {"selected/native": 1, "selected": 4}
        tiers["defaults"] = {"openai": 3}
    elif layer == "provider":
        tiers["overrides"] = {"selected": 1}
        tiers["defaults"] = {"openai": 4}
    else:
        tiers["defaults"] = {"openai": 1}
    await infer(env)
    assert len(env.gateway.requests) == 1


async def test_explicit_free_rates_and_equivalent_spellings(inference_env: SimpleNamespace) -> None:
    env = inference_env
    rates = env.gateway.config["cost_tracking"]["rates"]["selected/native"]
    rates.update(input_per_mtok=0, output_per_mtok="0.00000000")
    assert (await infer(env)).cost_usd == 0
    rates.update(input_per_mtok="0.0", output_per_mtok=0.0)
    assert (await infer(env)).cost_usd == 0
    assert len(env.gateway.requests) == 1


async def test_changed_price_cannot_reuse_effect_key(inference_env: SimpleNamespace) -> None:
    env = inference_env
    await infer(env)
    env.gateway.config["cost_tracking"]["rates"]["selected/native"]["output_per_mtok"] = "8"
    with pytest.raises(Conflict, match="different input"):
        await infer(env)
    assert len(env.gateway.requests) == 1


@pytest.mark.parametrize(
    "patch",
    [
        {"routed_provider": "other"},
        {"routed_model": None},
        {"routed_model": "other"},
        {"routed_inference_tier": 2},
        {"anonymization_applied": False},
        {"choices": []},
    ],
)
async def test_untrusted_response_retains_uncertain_reservation(
    inference_env: SimpleNamespace, patch: dict[str, Any]
) -> None:
    env = inference_env
    env.gateway.response_changes = patch
    with pytest.raises(ValidationError, match="untrusted"):
        await infer(env)
    async with env.factory.begin() as db:
        effect = await db.get(Effect, (env.root_id, "infer:one"))
        account = await db.get(Account, env.root_id)
        assert effect.status == "uncertain" and account.reserved_usd == effect.reserved_usd
        assert (
            account.spent_usd == (await db.get(AutonomousSession, env.root_id)).cost_total_usd == 0
        )


async def test_observed_usage_overrun_is_recorded_in_full_and_stops_root(
    inference_env: SimpleNamespace,
) -> None:
    env = inference_env
    env.gateway.completion_tokens = 1000000
    result = await infer(env)
    assert result.cost_usd == Decimal("6.0001")
    async with env.factory.begin() as db:
        assert (await db.get(Account, env.root_id)).spent_usd == result.cost_usd
        root = await db.get(Root, env.root_id)
        assert root.status == "halted" and root.stop_reason == "observed_budget_overrun"
    with pytest.raises(Conflict):
        await infer(env, key="infer:two")
    assert len(env.gateway.requests) == 1


async def test_config_io_releases_control_locks_and_halt_prevents_dispatch(
    inference_env: SimpleNamespace,
) -> None:
    env = inference_env

    async def halt() -> None:
        await asyncio.wait_for(env.store.halt(env.root_id, actor_id=env.owner_id), timeout=2)

    env.gateway.config_hook = halt
    with pytest.raises(Conflict):
        await infer(env)
    assert not env.gateway.requests


async def test_revocation_during_config_read_refuses(inference_env: SimpleNamespace) -> None:
    env = inference_env

    async def revoke() -> None:
        env.config.current = None

    env.gateway.config_hook = revoke
    with pytest.raises(Forbidden, match="disabled or changed"):
        await infer(env)
    assert not env.gateway.requests


async def test_input_limit_refuses_before_config_io(inference_env: SimpleNamespace) -> None:
    env = inference_env
    with pytest.raises(Forbidden, match="byte limit"):
        await infer(env, inputs={"text": "x" * 33000})
    assert env.gateway.config_reads == 0


async def test_cancellation_keeps_quote_reserved(inference_env: SimpleNamespace) -> None:
    env = inference_env
    env.gateway.release.clear()
    task = asyncio.create_task(infer(env))
    await asyncio.wait_for(env.gateway.entered.wait(), timeout=2)
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
    async with env.factory.begin() as db:
        effect = await db.get(Effect, (env.root_id, "infer:one"))
        assert effect.status == "uncertain"
        assert (await db.get(Account, env.root_id)).reserved_usd == effect.reserved_usd


async def test_transport_failure_does_not_echo_provider_error_text(
    inference_env: SimpleNamespace, caplog: pytest.LogCaptureFixture
) -> None:
    env = inference_env

    async def fail(request: ChatCompletionRequest, **kwargs: Any) -> SimpleNamespace:
        raise RuntimeError("PRIVATE_PROMPT_ECHO")

    env.gateway.chat_completion = fail
    with pytest.raises(Conflict, match="outcome is uncertain") as failure:
        await infer(env)
    assert "PRIVATE_PROMPT_ECHO" not in caplog.text
    assert "PRIVATE_PROMPT_ECHO" not in str(failure.value)
    async with env.factory.begin() as db:
        effect = await db.get(Effect, (env.root_id, "infer:one"))
        assert effect.status == "uncertain" and effect.result is None
        assert (await db.get(Account, env.root_id)).reserved_usd == effect.reserved_usd


async def test_gateway_revision_refusal_is_not_replayed(inference_env: SimpleNamespace) -> None:
    import respx

    from app.clients.gateway import GatewayClient

    env = inference_env
    client = GatewayClient(base_url="http://gateway.fixture", gateway_key="fixture-key")
    env.effects = GuardedEffects(
        env.store,
        skills=env.holder,
        gateway=client,
        inference=InferenceRoutes(gateway=client, operator=lambda: env.config.current),
    )
    try:
        with respx.mock() as mock:
            mock.get("http://gateway.fixture/admin/v1/config").respond(200, json=env.gateway.config)
            dispatch = mock.post("http://gateway.fixture/v1/chat/completions").respond(
                412,
                json={
                    "error": {
                        "code": "configuration_revision_mismatch",
                        "message": "changed",
                        "details": {},
                    },
                },
            )
            with pytest.raises(Conflict, match="outcome is uncertain"):
                await infer(env)
            assert dispatch.calls[0].request.headers["X-LQ-AI-Config-Revision"] == "a" * 64
            with pytest.raises(Conflict):
                await infer(env)
            assert dispatch.call_count == 1
        async with env.factory.begin() as db:
            effect = await db.get(Effect, (env.root_id, "infer:one"))
            assert effect.status == "uncertain"
            assert (await db.get(Account, env.root_id)).reserved_usd == effect.reserved_usd
    finally:
        await client.aclose()
