"""Tier-floor resolution + refusal helpers (D1).

Per PRD §4.4, every chat-completion request can declare a *minimum
inference tier* — a security floor the gateway must enforce. The deployment's
tier policy combines with three explicit declarations:

1. **Request override** — ``ChatCompletionRequest.minimum_inference_tier``.
   Per-call clamping. Highest specificity (one request).
2. **Project** — forwarded by the backend on
   ``ChatCompletionRequest.lq_ai_project_minimum_inference_tier`` when the
   chat lives in a project. The backend is authoritative on chat ↔
   project; the gateway only sees the value forwarded on the request.
3. **Skill** — ``Skill.minimum_inference_tier`` (frontmatter field per
   the skill-authoring guide). Each attached skill contributes its own
   floor; multiple attached skills mean ``min(floors)`` (the strictest
   declared skill floor wins).

**PRD §1.5.2 tier ordering: lower number = stronger security.**
Tier 1 (local Ollama, air-gap-capable) is the most secure posture.
Tier 5 (consumer / free tier) is the least secure. A
``minimum_inference_tier`` value of N means "require Tier N security or
stronger" — i.e., the routed tier must be **≤ N** (a lower-numbered or
equal tier is equally or more secure; a higher-numbered tier is weaker).

The deployment minimum is ``default_minimum_tier`` for every chat. A
privileged chat also applies ``privileged_minimum_tier``, so marking a chat
privileged can only keep or narrow its eligible routes. The lowest number
across the deployment minima and any explicit declarations wins. The deployment's
allowed set is checked separately because it can have gaps.

When the resolved routed tier is weaker than the effective floor (i.e.,
``resolved_tier > floor.value``), the gateway responds **HTTP 403** with
the structured ``tier_below_minimum`` error envelope and writes a
routing-log row carrying ``refused=True`` and
``refusal_reason='tier_below_minimum'``. Per PRD §4.4 / D1
verification cases (a)-(d).

This module performs no I/O. The route
handler in :mod:`app.api.inference` calls :func:`resolve_tier_floor`
after skill-prompt assembly (so skill floors are visible) and before
dispatch (so refusal happens before any upstream call).
"""

from __future__ import annotations

from dataclasses import dataclass

from app.clients.backend import Skill
from app.config import TierPolicyConfig
from app.providers import ChatCompletionRequest


@dataclass(frozen=True)
class TierFloor:
    """Resolved tier floor with provenance.

    Under PRD §1.5.2, a lower tier number means stronger security.
    A floor of ``value=2`` allows Tier 1 (stronger than the floor) and
    Tier 2 (the floor itself) and refuses Tier 3-5 (weaker than the
    floor).  The gateway refuses a request when
    ``resolved_tier > floor.value`` — i.e., the routed tier is weaker
    (higher-numbered) than the declared floor.

    The provenance string is wired into the 403 response's
    ``details.source`` field so a caller looking at a refused request
    sees which declaration was binding. The routing log records the
    same source in ``refusal_reason``.
    """

    value: int
    """The effective floor value (most restrictive = lowest integer
    across all sources).  Under PRD §1.5.2, lower = stricter."""

    source: str
    """Source used for diagnostics. Ties favor the request, then the
    project, skills in attachment order, and finally the deployment
    setting (``default_minimum_tier`` or ``privileged_minimum_tier``).
    """


def resolve_tier_floor(
    *,
    request: ChatCompletionRequest,
    skills: list[Skill] | None = None,
    policy: TierPolicyConfig | None = None,
) -> TierFloor | None:
    """Compute the effective tier floor for a chat-completion request.

    Dispatch supplies the policy from the same snapshot as model resolution.
    Without a policy, resolve just the explicit declarations (possibly none).
    The first minimum wins ties, preserving the existing source labels.
    """

    entries: list[TierFloor] = []
    if request.minimum_inference_tier is not None:
        entries.append(TierFloor(request.minimum_inference_tier, "request"))
    if request.lq_ai_project_minimum_inference_tier is not None:
        entries.append(TierFloor(request.lq_ai_project_minimum_inference_tier, "project"))
    for skill in skills or []:
        if skill.minimum_inference_tier is not None:
            entries.append(TierFloor(skill.minimum_inference_tier, f"skill:{skill.name}"))

    if policy is not None:
        # Privilege must never relax chat: a privileged chat takes the stricter of
        # both deployment minima. The ordinary minimum comes first so a tie keeps
        # its label.
        entries.append(TierFloor(policy.default_minimum_tier, "default_minimum_tier"))
        if request.lq_ai_privileged:
            entries.append(TierFloor(policy.privileged_minimum_tier, "privileged_minimum_tier"))

    return min(entries, key=lambda entry: entry.value, default=None)


def is_refused(*, resolved_tier: int, floor: TierFloor | None) -> bool:
    """Return True iff the resolved tier is weaker than (strictly above) the floor.

    Under PRD §1.5.2 (lower tier number = stronger security), a request
    is refused when ``resolved_tier > floor.value`` — the routed model's
    tier is weaker (higher-numbered) than the declared floor.

    A floor of ``None`` (no declaration) never refuses. A resolved tier
    equal to the floor passes — the floor is the weakest tier that is
    still acceptable, not an exclusive bound.

    Example: floor=2 (requires Tier 2 or stronger).
    - resolved=1 → allowed  (Tier 1 is stronger than Tier 2)
    - resolved=2 → allowed  (Tier 2 equals the floor)
    - resolved=3 → refused  (Tier 3 is weaker than Tier 2)
    """

    if floor is None:
        return False
    return int(resolved_tier) > int(floor.value)


__all__ = ["TierFloor", "is_refused", "resolve_tier_floor"]
