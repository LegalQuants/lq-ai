"""Record when a knowledge base was last searched (interface redesign C49).

The Knowledge list shows each knowledge base's "Last used". Retrieval calls
:func:`record_kb_use` once per retrieval with the knowledge bases it actually
searched (chat RAG once per turn, not once per knowledge base or chunk).

Three properties matter more than the timestamp itself:

* **It can never fail or block retrieval.** The write runs in a short
  session of its own, committed at once, under a short timeout, and every
  exception is logged and swallowed. A write in the caller's session would
  hold its lock until the caller commits, which for a chat turn can be after
  the whole model call, and an error there would abort the caller's
  transaction.
* **It is cheap.** One statement per retrieval, and a knowledge base's row
  moves at most once per :data:`LAST_USED_RESOLUTION`: the upsert's
  ``WHERE`` skips a row written less than a minute ago, so busy knowledge
  bases do not turn every search into a write.
* **It does not touch ``knowledge_bases``.** The timestamp lives in
  ``knowledge_base_usage`` (migration 0081) so it neither bumps the
  knowledge base's ``updated_at`` nor contends with the share lock a
  governed run holds on the knowledge base rows it searches.
"""

from __future__ import annotations

import asyncio
import logging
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
"""Give up on the write (and log) rather than hold retrieval up longer."""


async def record_kb_use(kb_ids: Iterable[uuid.UUID]) -> None:
    """Mark ``kb_ids`` as used now. Never raises.

    Call once per retrieval, after the search, with the knowledge bases
    that were searched. Tests replace this function (see ``conftest.py``);
    :func:`write_last_used` is the real write.
    """

    try:
        factory = get_session_factory()
    except Exception:
        log.warning(
            "knowledge base last-used not recorded: no session factory",
            extra={"event": "kb_last_used_write_failed"},
        )
        return
    await write_last_used(factory, kb_ids)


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
