"""Agent endpoints: save an agent file, list agents, read one, download a
version, retire an agent, delete an agent or one version.

An agent is one readable file (``app/agents/file_format.py``); the store
keeps every saved version of it (``app/agents/store.py``). These endpoints
save and read that store, and retire and delete through
``app/agents/lifecycle.py``. They do not set any chat's agent and do not run
an agent; a delete moves the chats already on the deleted versions to the
default agent.

Mounted behind the agents setting (``app.agents.setting.require_agents``):
with agents not in effect each route here answers 404 to its own method,
before authentication; other methods and the OpenAPI document are unchanged. Then under ``ActiveUser``. A user's agent is its owner's alone: another
user's agent answers 404, as an id that does not exist does. The built-in
default agent is readable by every user and written by none here.

Saving writes an ``agent.version_saved`` audit row in the same transaction
as the version, with the agent's id, name, version and fingerprint and no
file text. A save of the same text as the newest version writes nothing.
Retiring writes ``agent.retired``; deleting writes ``agent.deleted`` or
``agent.version_deleted``, and one ``chat.agent_reassigned`` row, with no
user as actor, for each chat it moves.
"""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import datetime
from typing import Annotated, Literal, cast

from fastapi import APIRouter, Depends, Path, Request, Response, status
from pydantic import BaseModel, Field
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncSession

from app.agents.file_format import MAX_FILE_BYTES
from app.agents.lifecycle import delete_agent, delete_agent_version, retire_agent
from app.agents.store import (
    VersionHead,
    agent_version,
    agent_version_heads,
    describe_text,
    listed_agents,
    readable_agent,
    save_agent_text,
)
from app.api.dependencies import ActiveUser
from app.audit import audit_action
from app.db.session import get_db
from app.errors import AgentChangeConflict, NotFound, PayloadTooLarge
from app.models.agent import Agent, AgentVersion

router = APIRouter(prefix="/agents", tags=["agents"])

AgentState = Literal["active", "retired", "deleted"]
VersionState = Literal["active", "withdrawn", "deleted"]


class AgentNotice(BaseModel):
    """A notice about a file that saved, such as an ignored ``version`` line."""

    field: str
    message: str


class AgentVersionSummary(BaseModel):
    """One version, without its text. ``title`` and ``description`` are read
    from the saved text; both are null for a deleted version."""

    version: int
    state: VersionState
    fingerprint: str
    title: str | None
    description: str | None
    created_at: datetime


class AgentVersionDetail(AgentVersionSummary):
    """One version with its saved text, null once the version is deleted."""

    agent_id: uuid.UUID
    name: str
    text: str | None


class AgentSummary(BaseModel):
    id: uuid.UUID
    name: str
    is_builtin: bool
    is_default: bool = Field(description="True for the built-in default agent.")
    state: AgentState
    created_at: datetime
    updated_at: datetime


class AgentListEntry(AgentSummary):
    newest_version: AgentVersionSummary | None = Field(
        description="The agent's newest active version; null if it has none."
    )


class AgentDetail(AgentSummary):
    versions: list[AgentVersionSummary] = Field(description="Every version, newest first.")


class AgentSaveRequest(BaseModel):
    # The cap is documented here and enforced in save_agent, before the
    # file is read, so that every text reaches this route's own refusals.
    text: str = Field(
        description="The agent file, as pasted or read from an uploaded file.",
        json_schema_extra={"maxLength": MAX_FILE_BYTES},
    )


class AgentSaveResult(BaseModel):
    agent: AgentSummary
    version: AgentVersionDetail
    created: bool = Field(
        description=(
            "False when the text was the same as the agent's newest version: "
            "that version is returned and nothing is saved."
        )
    )
    notices: list[AgentNotice]


def _summary(agent: Agent) -> AgentSummary:
    return AgentSummary(
        id=agent.id,
        name=agent.name,
        is_builtin=agent.is_builtin,
        is_default=agent.is_builtin,
        state=cast(AgentState, agent.state),
        created_at=agent.created_at,
        updated_at=agent.updated_at,
    )


def _version_summary(agent: Agent, version: AgentVersion | VersionHead) -> AgentVersionSummary:
    text = version.head if isinstance(version, VersionHead) else version.text
    described = describe_text(agent.name, text)
    return AgentVersionSummary(
        version=version.version,
        state=cast(VersionState, version.state),
        fingerprint=version.fingerprint,
        title=described.title,
        description=described.description,
        created_at=version.created_at,
    )


def _version_detail(agent: Agent, version: AgentVersion) -> AgentVersionDetail:
    return AgentVersionDetail(
        **_version_summary(agent, version).model_dump(),
        agent_id=agent.id,
        name=agent.name,
        text=version.text,
    )


Db = Annotated[AsyncSession, Depends(get_db)]
# Version numbers are a PostgreSQL integer; a larger number is a 422.
VersionNumber = Annotated[int, Path(ge=1, le=2_147_483_647)]


@router.post(
    "",
    response_model=AgentSaveResult,
    status_code=status.HTTP_201_CREATED,
    summary="Save an agent file as a new agent or a new version of one",
    responses={
        200: {"model": AgentSaveResult, "description": "Same text as the newest version"},
        400: {"description": "The agent file was refused; details.problems lists each"},
        409: {
            "description": (
                "agent_retired: the name is one of the caller's retired agents; "
                "agent_name_reserved: the name is a built-in agent's; "
                "agent_save_conflict: the agent changed while it was saved"
            )
        },
        413: {"description": "The text is longer than an agent file may be"},
    },
)
async def save_agent(
    payload: AgentSaveRequest,
    request: Request,
    response: Response,
    user: ActiveUser,
    db: Db,
) -> AgentSaveResult:
    # A character is at least one byte, so no file the format accepts is
    # longer than its byte limit counted in characters.
    if len(payload.text) > MAX_FILE_BYTES:
        raise PayloadTooLarge(
            f"The text is {len(payload.text)} characters; "
            f"an agent file may be at most {MAX_FILE_BYTES}.",
            details={"limit_characters": MAX_FILE_BYTES, "received_characters": len(payload.text)},
        )
    saved = await save_agent_text(db, owner_id=user.id, text=payload.text)
    if saved.created:
        await audit_action(
            db,
            user_id=user.id,
            action="agent.version_saved",
            resource_type="agent",
            resource_id=str(saved.agent.id),
            request=request,
            details={
                "name": saved.agent.name,
                "version": saved.version.version,
                "fingerprint": saved.version.fingerprint,
                "new_agent": saved.new_agent,
            },
        )
        await db.commit()
    else:
        response.status_code = status.HTTP_200_OK
    return AgentSaveResult(
        agent=_summary(saved.agent),
        version=_version_detail(saved.agent, saved.version),
        created=saved.created,
        notices=[AgentNotice(**n.as_dict()) for n in saved.notices],
    )


@router.get(
    "",
    response_model=list[AgentListEntry],
    summary="List the default agent, then the caller's own active agents",
)
async def list_agents(user: ActiveUser, db: Db) -> list[AgentListEntry]:
    return [
        AgentListEntry(
            **_summary(agent).model_dump(),
            newest_version=None if newest is None else _version_summary(agent, newest),
        )
        for agent, newest in await listed_agents(db, user_id=user.id)
    ]


@router.get(
    "/{agent_id}",
    response_model=AgentDetail,
    summary="Read one agent and its versions",
    responses={404: {"description": "No such agent, or another user's"}},
)
async def get_agent(agent_id: uuid.UUID, user: ActiveUser, db: Db) -> AgentDetail:
    agent = await readable_agent(db, agent_id=agent_id, user_id=user.id)
    versions = await agent_version_heads(db, agent)
    return AgentDetail(
        **_summary(agent).model_dump(),
        versions=[_version_summary(agent, v) for v in versions],
    )


# SQLSTATEs for a deadlock and a serialization failure: the database stopped
# this transaction because another changed the same rows at the same moment.
_TRY_AGAIN_STATES = frozenset({"40P01", "40001"})
_CHANGE_CONFLICT = "agent_change_conflict: changed at the same moment; try again"


def _sqlstate(exc: DBAPIError) -> str | None:
    for err in (exc.orig, getattr(exc.orig, "__cause__", None)):
        state = getattr(err, "sqlstate", None) or getattr(err, "pgcode", None)
        if isinstance(state, str):
            return state
    return None


@asynccontextmanager
async def _try_again_on_conflict(db: AsyncSession) -> AsyncIterator[None]:
    """Answer a deadlock or a serialization failure in a retire or a delete
    with 409 ``agent_change_conflict``, after rolling back. There is no
    retry here: the caller sends the request again."""
    try:
        yield
    except DBAPIError as exc:
        if _sqlstate(exc) not in _TRY_AGAIN_STATES:
            raise
        await db.rollback()
        raise AgentChangeConflict(
            "The agent changed at the same moment; nothing was changed. Try again."
        ) from exc


@router.post(
    "/{agent_id}/retire",
    response_model=AgentSummary,
    summary="Retire one of the caller's agents",
    responses={
        403: {"description": "agent_builtin: a built-in agent cannot be retired"},
        404: {"description": "No such agent, another user's, or a deleted one"},
        409: {"description": _CHANGE_CONFLICT},
    },
)
async def retire_agent_route(
    agent_id: uuid.UUID, request: Request, user: ActiveUser, db: Db
) -> AgentSummary:
    async with _try_again_on_conflict(db):
        agent, retired = await retire_agent(db, agent_id=agent_id, user_id=user.id)
        if retired:
            await audit_action(
                db,
                user_id=user.id,
                action="agent.retired",
                resource_type="agent",
                resource_id=str(agent.id),
                request=request,
                details={"name": agent.name},
            )
            await db.commit()
    return _summary(agent)


@router.delete(
    "/{agent_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
    summary="Delete one of the caller's agents; its name is kept",
    responses={
        403: {"description": "agent_builtin: a built-in agent cannot be deleted"},
        404: {"description": "No such agent, another user's, or one already deleted"},
        409: {
            "description": (
                "agent_in_open_matter: a version answered in an open matter; " + _CHANGE_CONFLICT
            )
        },
    },
)
async def delete_agent_route(
    agent_id: uuid.UUID, request: Request, user: ActiveUser, db: Db
) -> Response:
    async with _try_again_on_conflict(db):
        agent, removed, versions = await delete_agent(db, agent_id=agent_id, user_id=user.id)
        await audit_action(
            db,
            user_id=user.id,
            action="agent.deleted",
            resource_type="agent",
            resource_id=str(agent.id),
            request=request,
            details={
                "name": agent.name,
                "versions": versions,
                "try_chats_deleted": removed.try_chats_deleted,
                "chats_moved": removed.chats_moved,
            },
        )
        await db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete(
    "/{agent_id}/versions/{version}",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
    summary="Delete one version of the caller's agent; its number is kept",
    responses={
        403: {"description": "agent_builtin: a built-in agent's version cannot be deleted"},
        404: {
            "description": (
                "No such agent or version, another user's agent, a deleted agent, "
                "or a version already deleted"
            )
        },
        409: {
            "description": (
                "agent_in_open_matter: the version answered in an open matter; " + _CHANGE_CONFLICT
            )
        },
    },
)
async def delete_agent_version_route(
    agent_id: uuid.UUID, version: VersionNumber, request: Request, user: ActiveUser, db: Db
) -> Response:
    async with _try_again_on_conflict(db):
        agent, removed = await delete_agent_version(
            db, agent_id=agent_id, version=version, user_id=user.id
        )
        await audit_action(
            db,
            user_id=user.id,
            action="agent.version_deleted",
            resource_type="agent",
            resource_id=str(agent.id),
            request=request,
            details={
                "name": agent.name,
                "version": version,
                "try_chats_deleted": removed.try_chats_deleted,
                "chats_moved": removed.chats_moved,
            },
        )
        await db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get(
    "/{agent_id}/versions/{version}",
    response_model=AgentVersionDetail,
    summary="Read one version of an agent, with its saved text",
    responses={404: {"description": "No such agent or version, or another user's agent"}},
)
async def get_agent_version(
    agent_id: uuid.UUID, version: VersionNumber, user: ActiveUser, db: Db
) -> AgentVersionDetail:
    agent = await readable_agent(db, agent_id=agent_id, user_id=user.id)
    return _version_detail(agent, await agent_version(db, agent, version))


@router.get(
    "/{agent_id}/versions/{version}/content",
    summary="Download one version's saved file text",
    response_class=Response,
    responses={
        200: {
            "description": "The saved text, exactly as stored",
            "content": {"text/markdown": {"schema": {"type": "string"}}},
        },
        404: {
            "description": "No such agent or version, another user's agent, or a deleted version"
        },
    },
)
async def download_agent_version(
    agent_id: uuid.UUID, version: VersionNumber, user: ActiveUser, db: Db
) -> Response:
    agent = await readable_agent(db, agent_id=agent_id, user_id=user.id)
    row = await agent_version(db, agent, version)
    if row.text is None:
        raise NotFound("This agent version was deleted; its text is no longer kept.")
    return Response(
        content=row.text.encode("utf-8"),
        media_type="text/markdown; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{agent.name}.md"'},
    )
