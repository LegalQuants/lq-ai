"""Shared query-parameter vocabulary for the list pages' filter rows.

The redesigned All chats and All matters pages (interface redesign C42)
filter on the server. Both offer an "Updated" dropdown whose values are a
small closed set of rolling windows rather than free-form dates, so the two
endpoints share one vocabulary and one cutoff rule here.

Every filter built on this module only narrows a set the caller is already
allowed to see: the handlers AND these predicates onto their existing
ownership and matter-access scoping, never in place of it.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Literal, get_args

UpdatedWithin = Literal["1d", "7d", "30d", "90d", "365d"]
"""Rolling windows for the "Updated" filter, counted back from the request.

``1d`` is the last 24 hours, not the calendar day: the server does not know
the caller's time zone, and a rolling window means the same thing to every
caller."""

UPDATED_WITHIN_VALUES: tuple[str, ...] = get_args(UpdatedWithin)

ShareScopeFilter = Literal["personal", "members", "org"]
"""The matter list's Access filter: a matter's ambient grant
(``projects.share_scope``, CHECK-constrained to these three values)."""

SKILL_FILTER_MAX_LEN = 200
"""Upper bound on the chat list's ``skill`` filter value. Skill names are
far shorter; the bound only turns an absurd value into a 422."""

_WINDOW_DAYS: dict[str, int] = {"1d": 1, "7d": 7, "30d": 30, "90d": 90, "365d": 365}


def _utcnow() -> datetime:
    """The request's "now". A seam so tests can move the clock."""

    return datetime.now(UTC)


def updated_cutoff(window: UpdatedWithin) -> datetime:
    """Return the earliest timestamp that still counts as inside ``window``."""

    return _utcnow() - timedelta(days=_WINDOW_DAYS[window])
