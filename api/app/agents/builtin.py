"""The built-in default agent, and the write that stores it.

The running release's default agent file is ``builtin/lq-ai.md`` beside
this module, a byte-for-byte copy of the repository's ``agents/lq-ai.md``
(a test holds the two equal). It travels inside the API package so that
every image has it.

:func:`store_default_agent` is meant to run when the API starts. Nothing
calls it yet: until something does, no built-in agent's row is stored, the
agent list holds only the user's own agents, the name ``lq-ai`` is still
refused for a user's agent, and a chat moved off a deleted version is left
with no agent. What it does:

1. The built-in agent's row is added if there is none.
2. The file is saved as the version its ``version`` line names, as shipped,
   ``version`` line included, if that version is absent. Older versions are
   never rewritten or removed.
3. If that version is already stored with a different fingerprint, the
   stored text is kept and an error is logged: a release must not change a
   shipped version's text without a new number. A repository test pins each
   shipped version's fingerprint so a release cannot ship that.
4. Each version in :data:`WITHDRAWN_DEFAULT_VERSIONS` that is still active
   is withdrawn, after the version above is added and after the chats on it
   are moved to the newest active default version. The database refuses to
   withdraw the built-in agent's only active version.

Several API processes may run it at once: the whole write holds a
transaction-scoped advisory lock, so one process does it and the others
then find it done.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from pathlib import Path
from typing import Final

from sqlalchemy import func, select, text as sql_text
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.agents.file_format import parse_agent_file
from app.agents.lifecycle import move_chats
from app.agents.store import DEFAULT_AGENT_NAME
from app.models.agent import Agent, AgentVersion

log = logging.getLogger(__name__)

DEFAULT_AGENT_FILE: Final = Path(__file__).resolve().parent / "builtin" / "lq-ai.md"

WITHDRAWN_DEFAULT_VERSIONS: Final[frozenset[int]] = frozenset()
"""Shipped default versions a release takes out of use. Empty: no release
has withdrawn one yet. The running release's own version is never
withdrawn."""

# pg_advisory_xact_lock key for the default agent's write ("lqagent0" as bytes).
_START_LOCK: Final = 0x6C71_6167_656E_7430


@dataclass(frozen=True)
class DefaultAgentWrite:
    """What the default agent's write found and did."""

    version: int
    added: bool
    text_differs: bool
    withdrawn: tuple[int, ...]


def read_default_agent_file() -> str:
    """The running release's default agent file, as shipped."""
    # Bytes, decoded here, so no newline translation plays a part.
    return DEFAULT_AGENT_FILE.read_bytes().decode("utf-8")


async def store_default_agent(
    db: AsyncSession,
    *,
    text: str | None = None,
    withdrawn: frozenset[int] = WITHDRAWN_DEFAULT_VERSIONS,
) -> DefaultAgentWrite:
    """Write the default agent's row and shipped version; does not commit.

    ``text`` and ``withdrawn`` default to the release's own; tests pass
    others. Raises if the file is not a valid repository agent file named
    ``lq-ai``.
    """
    parsed = parse_agent_file(read_default_agent_file() if text is None else text, mode="repo")
    if parsed.name != DEFAULT_AGENT_NAME or parsed.version is None:
        raise ValueError(f"the default agent file must be named {DEFAULT_AGENT_NAME!r}")
    shipped = parsed.version

    await db.execute(select(func.pg_advisory_xact_lock(_START_LOCK)))

    await db.execute(
        pg_insert(Agent)
        .values(owner_id=None, name=DEFAULT_AGENT_NAME, is_builtin=True)
        .on_conflict_do_nothing(index_elements=["name"], index_where=sql_text("is_builtin"))
    )
    agent = (
        await db.execute(
            select(Agent).where(Agent.is_builtin.is_(True), Agent.name == DEFAULT_AGENT_NAME)
        )
    ).scalar_one()

    inserted = await db.execute(
        pg_insert(AgentVersion)
        .values(
            agent_id=agent.id,
            version=shipped,
            text=parsed.text,
            fingerprint=parsed.fingerprint,
        )
        .on_conflict_do_nothing(index_elements=["agent_id", "version"])
        .returning(AgentVersion.version)
    )
    added = inserted.scalar_one_or_none() is not None
    text_differs = False
    if not added:
        stored = await db.get(AgentVersion, (agent.id, shipped))
        if stored is not None and stored.fingerprint != parsed.fingerprint:
            text_differs = True
            log.error(
                "The default agent's version %d is stored with fingerprint %s, but this "
                "release ships fingerprint %s for that version. The stored text is kept.",
                shipped,
                stored.fingerprint,
                parsed.fingerprint,
                extra={"event": "default_agent_version_mismatch", "version": shipped},
            )

    done: list[int] = []
    for number in sorted(withdrawn - {shipped}):
        row = (
            await db.execute(
                select(AgentVersion)
                .where(AgentVersion.agent_id == agent.id, AgentVersion.version == number)
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if row is None or row.state != "active":
            continue
        await move_chats(db, agent=agent, versions=[number], reason="version_withdrawn")
        row.state = "withdrawn"
        await db.flush()
        done.append(number)
    if shipped in withdrawn:
        log.error(
            "The default agent's version %d is listed as withdrawn but is the running "
            "release's own; it was not withdrawn.",
            shipped,
        )
    await db.flush()
    return DefaultAgentWrite(
        version=shipped, added=added, text_differs=text_differs, withdrawn=tuple(done)
    )
