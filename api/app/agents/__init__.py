"""Agents: the agent file format.

An agent is one readable Markdown file with YAML front matter: instructions,
a model, a list of skills the model may load, knowledge and tools. This
package holds the format itself (:mod:`app.agents.file_format`). The store's tables
are mapped in :mod:`app.models.agent`; :mod:`app.agents.store` saves a user's
agent file to them and reads agents back, for the endpoints in
:mod:`app.api.agents`; :mod:`app.agents.lifecycle` retires and deletes
them, and :mod:`app.agents.builtin` holds the write that stores the
built-in default agent, which nothing calls yet. No turn runs an agent yet.
"""

from __future__ import annotations

from app.agents.file_format import (
    AgentFile,
    AgentFileCheck,
    AgentFileInvalid,
    AgentFileMode,
    AgentFileNote,
    AgentLimits,
    ListedItem,
    fingerprint_agent_text,
    normalise_line_endings,
    parse_agent_file,
    validate_agent_file,
)

__all__ = [
    "AgentFile",
    "AgentFileCheck",
    "AgentFileInvalid",
    "AgentFileMode",
    "AgentFileNote",
    "AgentLimits",
    "ListedItem",
    "fingerprint_agent_text",
    "normalise_line_endings",
    "parse_agent_file",
    "validate_agent_file",
]
