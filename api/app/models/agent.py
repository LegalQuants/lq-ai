"""Agent + AgentVersion ORM models, per docs/db-schema.md and migration 0081.

An agent is one readable file (``app/agents/file_format.py``). The store
keeps every saved version of it: ``agents`` holds the agent, its owner and
its state; ``agent_versions`` holds each version's saved text and
fingerprint. A chat points at one version (``chats.agent_id`` +
``chats.agent_version``) and each reply records the version its turn ran on
(``messages.agent_id`` + ``messages.agent_version``).

Only the agent endpoints write these tables yet, through
``app/agents/store.py`` and ``app/agents/lifecycle.py``. The write of the
built-in agent in ``app/agents/builtin.py`` exists and nothing calls it
yet. Rules that read across tables (whose agent a chat or reply may name,
which versions a chat may point at, when an agent or version may be
deleted) are triggers in migrations 0081 and 0082, not declared here;
docs/db-schema.md gives them and the order writers must follow.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Final

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Integer,
    PrimaryKeyConstraint,
    Text,
    text as sql_text,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base

AGENT_STATES: Final = ("active", "retired", "deleted")
AGENT_VERSION_STATES: Final = ("active", "withdrawn", "deleted")


class Agent(Base):
    """One agent: a user's own, or the built-in default agent.

    A user's agent has ``owner_id`` set. The built-in agent has no owner and
    ``is_builtin`` true; ``chk_agents_builtin_has_no_owner`` holds the two
    together, and ``chk_agents_builtin_active`` keeps a built-in agent
    ``active``, so it can never be retired or deleted. That it cannot be
    edited is the API's rule: a saved version is never edited, for any agent.

    ``state``:

    * ``active``: listed and usable.
    * ``retired``: left out of the lists; no new chat may use it.
    * ``deleted``: the versions' text is gone; the row and ``name`` stay so
      old replies still say who answered.

    ``name`` is unique per owner among agents that are not deleted, and
    unique among built-in agents.
    """

    __tablename__ = "agents"
    __table_args__ = (
        CheckConstraint(
            "name ~ '^[a-z][a-z0-9-]*$' AND char_length(name) <= 64",
            name="chk_agents_name",
        ),
        CheckConstraint(
            "state IN ('active', 'retired', 'deleted')",
            name="chk_agents_state",
        ),
        CheckConstraint(
            "is_builtin = (owner_id IS NULL)",
            name="chk_agents_builtin_has_no_owner",
        ),
        CheckConstraint(
            "NOT is_builtin OR state = 'active'",
            name="chk_agents_builtin_active",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        primary_key=True,
        server_default=sql_text("gen_random_uuid()"),
    )
    owner_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE", name="fk_agents_owner_id"),
        nullable=True,
    )
    name: Mapped[str] = mapped_column(Text, nullable=False)
    is_builtin: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default=sql_text("false")
    )
    state: Mapped[str] = mapped_column(Text, nullable=False, server_default=sql_text("'active'"))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=sql_text("now()")
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=sql_text("now()")
    )

    def __repr__(self) -> str:
        return (
            f"<Agent id={self.id} name={self.name!r} "
            f"builtin={self.is_builtin} state={self.state!r}>"
        )


class AgentVersion(Base):
    """One saved version of an agent, keyed by ``(agent_id, version)``.

    ``text`` is the file as saved: from a pasted file, without its
    ``version`` line; for the built-in agent, the file as shipped, ``version``
    line included. ``fingerprint`` is
    :func:`app.agents.file_format.fingerprint_agent_text` of that text, as 64
    lowercase hex characters.

    ``state``:

    * ``active``: can be run.
    * ``withdrawn``: a release has taken it out of use; it can no longer be
      run, and its text stays readable.
    * ``deleted``: ``text`` is NULL; the row and ``fingerprint`` stay, so
      chats and replies that point here stay valid.
    """

    __tablename__ = "agent_versions"
    __table_args__ = (
        PrimaryKeyConstraint("agent_id", "version", name="pk_agent_versions"),
        CheckConstraint("version >= 1", name="chk_agent_versions_version_positive"),
        CheckConstraint(
            "fingerprint ~ '^[0-9a-f]{64}$'",
            name="chk_agent_versions_fingerprint",
        ),
        CheckConstraint(
            "state IN ('active', 'withdrawn', 'deleted')",
            name="chk_agent_versions_state",
        ),
        CheckConstraint(
            "(state = 'deleted') = (text IS NULL)",
            name="chk_agent_versions_text_kept",
        ),
    )

    agent_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("agents.id", ondelete="CASCADE", name="fk_agent_versions_agent_id"),
        nullable=False,
    )
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    text: Mapped[str | None] = mapped_column(Text, nullable=True)
    fingerprint: Mapped[str] = mapped_column(Text, nullable=False)
    state: Mapped[str] = mapped_column(Text, nullable=False, server_default=sql_text("'active'"))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=sql_text("now()")
    )

    def __repr__(self) -> str:
        return (
            f"<AgentVersion agent_id={self.agent_id} version={self.version} state={self.state!r}>"
        )
