"""Record when a knowledge base was last searched (interface redesign C49).

The Knowledge list shows each knowledge base's "Last used". Retrieval calls
:func:`record_kb_use` once per retrieval with the knowledge bases it actually
searched (chat RAG once per turn, not once per knowledge base or chunk).

What holds, and what does not:

* **It is off the request path.** :func:`record_kb_use` only schedules the
  write as a background task on the running event loop and returns at once,
  so retrieval never waits for a database connection, even with the pool
  exhausted. The task runs in a short session of its own under a 2-second
  timeout; on timeout or any error it logs and gives up, and that use is
  simply not recorded. Nothing it does can raise into retrieval.
* **It is best effort, not transactional.** The write commits on its own,
  so a retrieval whose transaction later rolls back still counts as a use,
  and a write still pending when the process shuts down is drained for a
  short while (:func:`drain_pending`) and otherwise dropped.
* **It is cheap.** Each process schedules at most one write per knowledge
  base per :data:`LAST_USED_RESOLUTION`, however many retrievals hit it;
  across processes the upsert's ``WHERE`` skips a row written less than a
  minute ago. The cost of coalescing: a write that fails is not retried
  for up to a minute.
* **It does not touch ``knowledge_bases``.** The timestamp lives in
  ``knowledge_base_usage`` (see ``docs/db-schema.md``) so it neither bumps
  the knowledge base's ``updated_at`` nor contends with the share lock a
  governed run holds on the knowledge base rows it searches.

``last_used_at`` is one value per knowledge base. Every writer is a
retrieval by the knowledge base's owner (knowledge bases are owner-scoped on
every retrieval path), so it never reveals another person's activity.
"""

from __future__ import annotations

import asyncio
import logging
import time
import uuid
from collections.abc import Iterable
from datetime import timedelta

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import Insert, insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.db.session import get_session_factory
from app.models.knowledge import KnowledgeBase, KnowledgeBaseUsage

log = logging.getLogger(__name__)

LAST_USED_RESOLUTION = timedelta(minutes=1)
"""A knowledge base's ``last_used_at`` moves at most this often."""

WRITE_TIMEOUT_SECONDS = 2.0
"""A background write gives up (and logs) after this long."""

DRAIN_TIMEOUT_SECONDS = 3.0
"""How long shutdown waits for pending writes before dropping them."""

_pending: set[asyncio.Task[None]] = set()
"""Strong references to in-flight writes, so the loop cannot garbage-collect
them mid-write; each task removes itself when done."""

_last_scheduled: dict[uuid.UUID, float] = {}
"""Monotonic time each knowledge base's write was last scheduled in this
process. Pruned of entries older than the resolution whenever it is touched,
so it holds at most the knowledge bases used in the last minute."""


def _monotonic() -> float:
    """The coalescing clock. A seam so tests can move it."""

    return time.monotonic()


def _due(kb_ids: Iterable[uuid.UUID]) -> list[uuid.UUID]:
    """Ids not scheduled in this process within the resolution; marks them.

    In-process coalescing: a busy knowledge base schedules at most one write
    a minute here, however many retrievals hit it. The upsert's ``WHERE``
    remains the rule across processes. A write that then fails is not
    retried until the minute has passed.
    """

    now = _monotonic()
    window = LAST_USED_RESOLUTION.total_seconds()
    for kb_id, at in list(_last_scheduled.items()):
        if now - at >= window:
            del _last_scheduled[kb_id]
    due = sorted(set(kb_ids) - _last_scheduled.keys())
    for kb_id in due:
        _last_scheduled[kb_id] = now
    return due


def record_kb_use(kb_ids: Iterable[uuid.UUID]) -> None:
    """Schedule "used now" for ``kb_ids`` and return at once. Never raises.

    Call once per retrieval, after the search, with the knowledge bases
    that were searched. Ids already scheduled in this process within the
    last minute are dropped (:func:`_due`), so a failed write is not retried
    for up to a minute. Tests replace this function (see ``conftest.py``);
    :func:`write_last_used` is the real write.
    """

    try:
        loop = asyncio.get_running_loop()
        ids = _due(kb_ids)
        if not ids:
            return
        factory = get_session_factory()
        task = loop.create_task(write_last_used(factory, ids), name="kb-last-used")
    except Exception:
        log.warning(
            "knowledge base last-used not recorded: could not schedule the write",
            extra={"event": "kb_last_used_write_failed"},
        )
        return
    _pending.add(task)
    task.add_done_callback(_pending.discard)


async def drain_pending(timeout: float = DRAIN_TIMEOUT_SECONDS) -> None:
    """Wait up to ``timeout`` for scheduled writes; cancel what is left.

    Called on API and worker shutdown, before the engine is disposed.
    Never raises.
    """

    try:
        loop = asyncio.get_running_loop()
        tasks = [t for t in _pending if not t.done() and t.get_loop() is loop]
        if not tasks:
            return
        _done, still_running = await asyncio.wait(tasks, timeout=timeout)
        for task in still_running:
            task.cancel()
        if still_running:
            await asyncio.gather(*still_running, return_exceptions=True)
    except Exception:
        log.warning(
            "knowledge base last-used drain failed",
            extra={"event": "kb_last_used_drain_failed"},
        )
        return
    if still_running:
        log.warning(
            "knowledge base last-used writes dropped at shutdown",
            extra={"event": "kb_last_used_write_dropped", "count": len(still_running)},
        )


async def write_last_used(
    session_factory: async_sessionmaker[AsyncSession],
    kb_ids: Iterable[uuid.UUID],
) -> None:
    """Upsert ``last_used_at = now()`` for ``kb_ids``. Never raises."""

    ids = sorted(set(kb_ids))
    if not ids:
        return
    try:
        async with asyncio.timeout(WRITE_TIMEOUT_SECONDS):
            async with session_factory() as session:
                await session.execute(_upsert_statement(ids))
                await session.commit()
    except Exception:
        # No exception text: keep the log line free of anything but ids.
        log.warning(
            "knowledge base last-used not recorded; retrieval unaffected",
            extra={
                "event": "kb_last_used_write_failed",
                "kb_ids": [str(kb_id) for kb_id in ids],
            },
        )


def _upsert_statement(ids: list[uuid.UUID]) -> Insert:
    """One INSERT ... SELECT ... ON CONFLICT for every id that still exists.

    Selecting from ``knowledge_bases`` drops ids deleted since the search,
    so a race with a delete is a no-op rather than a foreign-key error.
    """

    now = func.now()
    source = select(KnowledgeBase.id, now).where(KnowledgeBase.id.in_(ids))
    stmt = pg_insert(KnowledgeBaseUsage).from_select(["knowledge_base_id", "last_used_at"], source)
    return stmt.on_conflict_do_update(
        index_elements=[KnowledgeBaseUsage.knowledge_base_id],
        set_={"last_used_at": stmt.excluded.last_used_at},
        where=KnowledgeBaseUsage.last_used_at < stmt.excluded.last_used_at - LAST_USED_RESOLUTION,
    )
