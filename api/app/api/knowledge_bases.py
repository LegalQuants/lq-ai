"""Knowledge-base endpoints — Task C6 (Knowledge Service).

Surface (per ``docs/api/backend-openapi.yaml``):

* ``POST   /api/v1/knowledge-bases``                   — create.
* ``GET    /api/v1/knowledge-bases?archived=true|false`` — list.
* ``GET    /api/v1/knowledge-bases/{kb_id}``           — fetch single.
* ``PATCH  /api/v1/knowledge-bases/{kb_id}``           — partial update.
* ``DELETE /api/v1/knowledge-bases/{kb_id}``           — soft-delete.
* ``POST   /api/v1/knowledge-bases/{kb_id}/files``     — attach a file.
* ``GET    /api/v1/knowledge-bases/{kb_id}/files``     — list attached files.
* ``DELETE /api/v1/knowledge-bases/{kb_id}/files/{file_id}`` — detach.
* ``POST   /api/v1/knowledge-bases/{kb_id}/query``     — hybrid search.

All endpoints inherit auth + must-change-password gate from the router-
level ``Depends(get_active_user)`` in :mod:`app.api.__init__`. Per-user
isolation 404 (matches C4 / C7 / chats posture).

The query endpoint uses ADR 0008's hybrid score:

1. Embed the query string via the gateway's ``/v1/embeddings`` for vector search.
2. Run pgvector cosine search and Postgres FTS as enabled by ``hybrid_alpha``.
3. Min-max normalize; linear-combine with ``hybrid_alpha``.
4. Return top-k.

Ingest and KB attachment independently try to queue embedding work.
ADR 0008's query-time backfill remains unimplemented. The query handler
never writes chunk vectors, so only keyword search can find a chunk
whose embedding is still NULL.
"""

from __future__ import annotations

import logging
import uuid
from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request, Response, status
from sqlalchemy import and_, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import ActiveUser
from app.audit import audit_action
from app.authz.matters import (
    denied_file_ids,
    denied_kb_ids,
    matter_scope_filter,
    require_matter,
    require_resource_write,
)
from app.clients.gateway import GatewayClient, get_gateway_client
from app.db.predicates import uuid_in
from app.db.session import get_db
from app.errors import Conflict, LQAIError, NotFound, ValidationError
from app.knowledge import usage as kb_usage
from app.knowledge.embed import (
    DEFAULT_EMBEDDING_MODEL,
    request_embedding_vector,
)
from app.knowledge.retrieval import hybrid_search
from app.models.chat import Chat
from app.models.document import Document, DocumentChunk
from app.models.file import File as FileModel
from app.models.knowledge import KnowledgeBase, KnowledgeBaseFile, KnowledgeBaseUsage
from app.models.project import Project
from app.models.project_knowledge_base import ProjectKnowledgeBase
from app.models.user import User
from app.schemas.knowledge import (
    AttachFileRequest,
    KBFileAttachmentError,
    KBFileResponse,
    KBQueryRequest,
    KBQueryResponse,
    KnowledgeBaseCreateRequest,
    KnowledgeBaseMatterRef,
    KnowledgeBaseResponse,
    KnowledgeBaseUpdateRequest,
    SearchResult,
    SearchResultChunk,
    SearchResultScores,
)

router = APIRouter(prefix="/knowledge-bases", tags=["knowledge-bases"])
log = logging.getLogger(__name__)


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _validate_kb_id(kb_id: str) -> uuid.UUID:
    """Reject non-UUID kb ids per the OpenAPI sketch's ``{kb_id}: uuid``."""

    try:
        return uuid.UUID(kb_id)
    except ValueError as exc:
        raise ValidationError(
            "kb_id must be a UUID",
            details={"kb_id": kb_id},
        ) from exc


async def _load_visible_kb(
    db: AsyncSession,
    kb_id: uuid.UUID,
    owner_id: uuid.UUID,
    *,
    include_archived: bool = False,
    need_write: bool = False,
) -> KnowledgeBase:
    """Load a KB scoped to the caller; 404 on miss / cross-user / archived."""

    stmt = select(KnowledgeBase).where(
        KnowledgeBase.id == kb_id,
        KnowledgeBase.owner_id == owner_id,
        KnowledgeBase.id.not_in(denied_kb_ids(owner_id)),
    )
    if not include_archived:
        stmt = stmt.where(KnowledgeBase.archived_at.is_(None))
    result = await db.execute(stmt)
    row = result.scalar_one_or_none()
    if row is None:
        raise NotFound(
            f"Knowledge base {kb_id} not found.",
            details={"kb_id": str(kb_id)},
        )
    if row.project_id is not None:
        user = await db.get(User, owner_id)
        if user is None:
            raise NotFound("Resource not found.")
        await require_matter(db, row.project_id, user, include_archived=True)
    if need_write:
        actor = await db.get(User, owner_id)
        if actor is None:
            raise NotFound("Resource not found.")
        await require_resource_write(
            db,
            actor,
            row.project_id,
            select(ProjectKnowledgeBase.project_id).where(
                ProjectKnowledgeBase.knowledge_base_id == row.id
            ),
        )
    return row


async def _load_visible_file_for_kb(
    db: AsyncSession,
    file_id: uuid.UUID,
    owner_id: uuid.UUID,
) -> FileModel:
    """Load a file scoped to the caller; 404 on miss / cross-user.

    ``ingestion_status='ready'`` is enforced by the attachment handler
    explicitly so the message can say "the file isn't ready yet" rather
    than the more generic 404.
    """

    stmt = select(FileModel).where(
        FileModel.id == file_id,
        FileModel.owner_id == owner_id,
        FileModel.id.not_in(denied_file_ids(owner_id)),
        FileModel.deleted_at.is_(None),
    )
    result = await db.execute(stmt)
    row = result.scalar_one_or_none()
    if row is None:
        raise NotFound(
            f"File {file_id} not found.",
            details={"file_id": str(file_id)},
        )
    return row


async def _load_visible_project_for_kb(
    db: AsyncSession,
    project_id: uuid.UUID,
    user: User,
) -> Project:
    """Validate the caller may contribute to ``project_id`` (active) before
    accepting it as the KB's matter association.

    ``write``, not ``read``: attaching a knowledge base decides what every
    chat in the matter retrieves from, so it is a change to the matter, not
    a use of it.
    """

    return await require_matter(db, project_id, user, need="write")


async def _kb_counts(
    db: AsyncSession, kb_ids: list[uuid.UUID]
) -> tuple[dict[uuid.UUID, int], dict[uuid.UUID, int]]:
    """Return ``(file_counts, chunk_counts)`` for a page of KBs, by KB id.

    Count attached files and the chunks stored for those files. Both
    counts include soft-deleted files while they remain attached, even
    though retrieval excludes them. A KB with nothing to count has no entry.
    """

    if not kb_ids:
        return {}, {}
    file_count_stmt = (
        select(KnowledgeBaseFile.kb_id, func.count())
        .where(uuid_in(KnowledgeBaseFile.kb_id, kb_ids))
        .group_by(KnowledgeBaseFile.kb_id)
    )
    chunk_count_stmt = (
        select(KnowledgeBaseFile.kb_id, func.count())
        .select_from(DocumentChunk)
        .join(Document, DocumentChunk.document_id == Document.id)
        .join(KnowledgeBaseFile, KnowledgeBaseFile.file_id == Document.file_id)
        .where(uuid_in(KnowledgeBaseFile.kb_id, kb_ids))
        .group_by(KnowledgeBaseFile.kb_id)
    )
    file_counts = {row[0]: row[1] for row in (await db.execute(file_count_stmt)).all()}
    chunk_counts = {row[0]: row[1] for row in (await db.execute(chunk_count_stmt)).all()}
    return file_counts, chunk_counts


async def _kb_use_for(
    db: AsyncSession,
    kb_ids: list[uuid.UUID],
    user: User,
) -> tuple[dict[uuid.UUID, list[KnowledgeBaseMatterRef]], dict[uuid.UUID, datetime]]:
    """ "Used in" and "Last used" for a page of knowledge bases (C49).

    Two queries for the whole page. "Used in" reads the
    ``project_knowledge_bases`` link table and keeps only active, non-sandbox
    matters the caller can read (:func:`matter_scope_filter`, which also
    subtracts screens), so a matter the caller has no grant on (for example,
    one they were removed from after attaching the knowledge base) never
    shows its id or name here.
    """

    if not kb_ids:
        return {}, {}
    used_in: dict[uuid.UUID, list[KnowledgeBaseMatterRef]] = {kb_id: [] for kb_id in kb_ids}
    links = await db.execute(
        select(ProjectKnowledgeBase.knowledge_base_id, Project.id, Project.name)
        .join(Project, Project.id == ProjectKnowledgeBase.project_id)
        .where(
            uuid_in(ProjectKnowledgeBase.knowledge_base_id, kb_ids),
            matter_scope_filter(user),
            Project.archived_at.is_(None),
            Project.is_sandbox.is_(False),
        )
        .order_by(Project.name, Project.id)
    )
    for kb_id, project_id, name in links.all():
        used_in[kb_id].append(KnowledgeBaseMatterRef(id=project_id, name=name))
    usage = await db.execute(
        select(KnowledgeBaseUsage.knowledge_base_id, KnowledgeBaseUsage.last_used_at).where(
            uuid_in(KnowledgeBaseUsage.knowledge_base_id, kb_ids)
        )
    )
    last_used: dict[uuid.UUID, datetime] = {row[0]: row[1] for row in usage.all()}
    return used_in, last_used


async def _serialize_kb(
    db: AsyncSession,
    kb: KnowledgeBase,
    user: User,
    *,
    use: tuple[dict[uuid.UUID, list[KnowledgeBaseMatterRef]], dict[uuid.UUID, datetime]]
    | None = None,
    counts: tuple[dict[uuid.UUID, int], dict[uuid.UUID, int]] | None = None,
) -> KnowledgeBaseResponse:
    """Build a :class:`KnowledgeBaseResponse` from a row + counts.

    ``use`` is :func:`_kb_use_for`'s result, and ``counts`` is
    :func:`_kb_counts`'s, when the caller already fetched it for a whole
    page; a single-row caller leaves both out.
    """

    file_counts, chunk_counts = counts if counts is not None else await _kb_counts(db, [kb.id])
    used_in, last_used = use if use is not None else await _kb_use_for(db, [kb.id], user)
    return KnowledgeBaseResponse(
        id=kb.id,
        owner_id=kb.owner_id,
        project_id=kb.project_id,
        name=kb.name,
        description=kb.description,
        hybrid_alpha=float(kb.hybrid_alpha),
        file_count=file_counts.get(kb.id, 0),
        chunk_count=chunk_counts.get(kb.id, 0),
        used_in=used_in.get(kb.id, []),
        last_used_at=last_used.get(kb.id),
        archived_at=kb.archived_at,
        created_at=kb.created_at,
        updated_at=kb.updated_at,
    )


async def _file_has_null_embedding_chunks(db: AsyncSession, file_id: uuid.UUID) -> bool:
    """Quick check: does this file have any chunks with NULL embeddings?

    Used after attach to decide whether to enqueue an embed-job. The
    query is a single-row EXISTS so it doesn't scan the whole table.
    """

    stmt = (
        select(DocumentChunk.id)
        .join(Document, DocumentChunk.document_id == Document.id)
        .where(Document.file_id == file_id)
        .where(DocumentChunk.tokens.is_(None))  # NULL tokens implies NULL embedding (we set both)
        .limit(1)
    )
    result = await db.execute(stmt)
    return result.scalar_one_or_none() is not None


# ---------------------------------------------------------------------------
# CRUD
# ---------------------------------------------------------------------------


@router.post(
    "",
    response_model=KnowledgeBaseResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a knowledge base",
)
async def create_kb(
    payload: KnowledgeBaseCreateRequest,
    user: ActiveUser,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> KnowledgeBaseResponse:
    if payload.project_id is not None:
        await _load_visible_project_for_kb(db, payload.project_id, user)

    kb = KnowledgeBase(
        owner_id=user.id,
        project_id=payload.project_id,
        name=payload.name,
        description=payload.description,
        hybrid_alpha=float(payload.hybrid_alpha),
    )
    db.add(kb)
    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise Conflict(
            "Knowledge base creation failed due to a constraint violation.",
            details={"name": payload.name},
        ) from exc

    await audit_action(
        db,
        user_id=user.id,
        action="kb.created",
        resource_type="knowledge_base",
        resource_id=str(kb.id),
        project_id=kb.project_id,
        request=request,
        details={"name": kb.name, "hybrid_alpha": kb.hybrid_alpha},
    )
    await db.commit()
    await db.refresh(kb)

    log.info(
        "kb created",
        extra={
            "event": "kb_created",
            "user_id": str(user.id),
            "kb_id": str(kb.id),
            "project_id": str(kb.project_id) if kb.project_id else None,
        },
    )
    return await _serialize_kb(db, kb, user)


@router.get(
    "",
    response_model=list[KnowledgeBaseResponse],
    summary="List the caller's knowledge bases",
)
async def list_kbs(
    user: ActiveUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    archived: Annotated[
        bool | None,
        Query(description="When true, return only archived KBs."),
    ] = None,
    project_id: Annotated[
        uuid.UUID | None,
        Query(
            description="Filter by project association. Matches only matters the caller can read."
        ),
    ] = None,
) -> list[KnowledgeBaseResponse]:
    stmt = select(KnowledgeBase).where(
        KnowledgeBase.owner_id == user.id, KnowledgeBase.id.not_in(denied_kb_ids(user.id))
    )
    if archived is True:
        stmt = stmt.where(KnowledgeBase.archived_at.is_not(None))
    else:
        stmt = stmt.where(KnowledgeBase.archived_at.is_(None))
    if project_id is not None:
        # A KB is "in project X" iff a ``project_knowledge_bases`` join row
        # links them. Attach/detach (POST/DELETE /projects/{id}/knowledge-bases)
        # and chat retrieval both key off this junction table; filtering here
        # on the legacy ``knowledge_bases.project_id`` column instead made every
        # KB linked via the current endpoints invisible on the matter page even
        # though retrieval used it. The legacy column is intentionally left in
        # place (dropping it is a separate migration) but is no longer read by
        # this filter.
        # The matter must also be readable by the caller, so an unreadable
        # one answers like an unlinked id and reveals no link.
        stmt = stmt.where(
            select(ProjectKnowledgeBase.knowledge_base_id)
            .join(Project, Project.id == ProjectKnowledgeBase.project_id)
            .where(
                ProjectKnowledgeBase.project_id == project_id,
                ProjectKnowledgeBase.knowledge_base_id == KnowledgeBase.id,
                matter_scope_filter(user),
            )
            .exists()
        )
    stmt = stmt.order_by(KnowledgeBase.created_at.desc())

    result = await db.execute(stmt)
    rows = list(result.scalars().all())
    kb_ids = [row.id for row in rows]
    use = await _kb_use_for(db, kb_ids, user)
    counts = await _kb_counts(db, kb_ids)
    return [await _serialize_kb(db, row, user, use=use, counts=counts) for row in rows]


@router.get(
    "/{kb_id}",
    response_model=KnowledgeBaseResponse,
    summary="Fetch a single knowledge base",
)
async def get_kb(
    kb_id: str,
    user: ActiveUser,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> KnowledgeBaseResponse:
    kid = _validate_kb_id(kb_id)
    kb = await _load_visible_kb(db, kid, user.id, include_archived=True)
    return await _serialize_kb(db, kb, user)


@router.patch(
    "/{kb_id}",
    response_model=KnowledgeBaseResponse,
    summary="Partial update of a knowledge base",
)
async def update_kb(
    kb_id: str,
    payload: KnowledgeBaseUpdateRequest,
    user: ActiveUser,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> KnowledgeBaseResponse:
    kid = _validate_kb_id(kb_id)
    kb = await _load_visible_kb(db, kid, user.id, include_archived=True, need_write=True)
    update_fields = payload.model_dump(exclude_unset=True)

    if "name" in update_fields:
        kb.name = update_fields["name"]
    if "description" in update_fields:
        kb.description = update_fields["description"]
    if "hybrid_alpha" in update_fields:
        kb.hybrid_alpha = float(update_fields["hybrid_alpha"])
    if "project_id" in update_fields:
        new_project_id = update_fields["project_id"]
        if new_project_id is not None:
            await _load_visible_project_for_kb(db, new_project_id, user)
        kb.project_id = new_project_id

    if "archived" in update_fields:
        archived_flag = update_fields["archived"]
        if archived_flag is True and kb.archived_at is None:
            kb.archived_at = datetime.now(tz=UTC)
        elif archived_flag is False and kb.archived_at is not None:
            kb.archived_at = None

    try:
        await db.flush()
        await audit_action(
            db,
            user_id=user.id,
            action="kb.updated",
            resource_type="knowledge_base",
            resource_id=str(kb.id),
            project_id=kb.project_id,
            request=request,
            details={"fields": sorted(update_fields.keys())},
        )
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        raise Conflict(
            "Knowledge base update conflicted with current state.",
            details={"kb_id": str(kb.id)},
        ) from exc

    await db.refresh(kb)
    log.info(
        "kb updated",
        extra={
            "event": "kb_updated",
            "user_id": str(user.id),
            "kb_id": str(kb.id),
            "fields": sorted(update_fields.keys()),
        },
    )
    return await _serialize_kb(db, kb, user)


@router.delete(
    "/{kb_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Soft-delete a knowledge base",
    response_class=Response,
)
async def delete_kb(
    kb_id: str,
    user: ActiveUser,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> Response:
    kid = _validate_kb_id(kb_id)
    kb = await _load_visible_kb(db, kid, user.id, include_archived=False, need_write=True)
    kb.archived_at = datetime.now(tz=UTC)
    await audit_action(
        db,
        user_id=user.id,
        action="kb.deleted",
        resource_type="knowledge_base",
        resource_id=str(kb.id),
        project_id=kb.project_id,
        request=request,
        details={"name": kb.name},
    )
    await db.commit()
    log.info(
        "kb archived",
        extra={"event": "kb_archived", "user_id": str(user.id), "kb_id": str(kid)},
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ---------------------------------------------------------------------------
# File attachment
# ---------------------------------------------------------------------------


@router.post(
    "/{kb_id}/files",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Attach a file to a knowledge base",
    description=(
        "The caller must own the KB and file and have write access to every matter "
        "linked to the KB. If `ingestion_status` is not `ready`, "
        "the API returns 400. After attachment, the API tries to queue an "
        "embedding job for chunks without vectors. Until a worker embeds them, "
        "only keyword search can find those chunks. Running a search does not "
        "write the missing vectors.\n\n"
        "If queuing fails, the attachment still succeeds (204). There is no "
        "automatic retry. Repeating the same POST returns 409.\n\n"
        "Each successful attachment can start a new autonomous session per enabled watch "
        "on the destination knowledge base, even if queuing the embedding job fails again.\n\n"
        "Reattachment sets a new `attached_at` timestamp. After its first run sets a baseline, "
        "a schedule that scans new attachments can process an ordinary upload again even with "
        "watches disabled. This scan excludes files referenced by autonomous artifacts.\n\n"
        "Before retrying, check the destination's schedules and disable any watches that should "
        "not run. Once the queue is available, detach and reattach the file or attach it to "
        "another knowledge base where it belongs."
    ),
    response_class=Response,
    responses={
        400: {
            "description": "kb_id is malformed or the file is not ready",
            "model": KBFileAttachmentError,
        },
        403: {
            "description": (
                "The caller has read-only access to a matter linked to the KB (`forbidden`). "
                "The account may also require a password change or MFA enrollment."
            ),
            "model": KBFileAttachmentError,
        },
        404: {"description": "KB or file not found / cross-user", "model": KBFileAttachmentError},
        409: {
            "description": "File already attached to this KB (idempotency-violating POST)",
            "model": KBFileAttachmentError,
        },
    },
)
async def attach_file(
    kb_id: str,
    payload: AttachFileRequest,
    user: ActiveUser,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> Response:
    kid = _validate_kb_id(kb_id)
    kb = await _load_visible_kb(db, kid, user.id, need_write=True)
    file_row = await _load_visible_file_for_kb(db, payload.file_id, user.id)

    if file_row.ingestion_status != "ready":
        raise ValidationError(
            f"File {payload.file_id} is not ready for KB attachment "
            f"(ingestion_status={file_row.ingestion_status!r}).",
            details={
                "file_id": str(payload.file_id),
                "ingestion_status": file_row.ingestion_status,
            },
        )

    kb_uuid = kb.id
    file_uuid = file_row.id

    join = KnowledgeBaseFile(kb_id=kb_uuid, file_id=file_uuid)
    db.add(join)
    try:
        await db.flush()
        await audit_action(
            db,
            user_id=user.id,
            action="kb.file_attached",
            resource_type="knowledge_base",
            resource_id=str(kb_uuid),
            project_id=kb.project_id,
            request=request,
            details={"file_id": str(file_uuid), "filename": file_row.filename},
        )
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        raise Conflict(
            "File is already attached to this knowledge base.",
            details={"kb_id": str(kb_uuid), "file_id": str(file_uuid)},
        ) from exc

    log.info(
        "kb file attached",
        extra={
            "event": "kb_file_attached",
            "user_id": str(user.id),
            "kb_id": str(kb_uuid),
            "file_id": str(file_uuid),
        },
    )

    # This attempt is independent of the ingest worker's enqueue.
    # Failure leaves the attachment intact and does not suppress watches.
    if await _file_has_null_embedding_chunks(db, file_uuid):
        try:
            from app.workers.queue import enqueue_embed_job

            await enqueue_embed_job(file_uuid)
        except Exception as exc:
            log.warning(
                "kb attach: embed-job enqueue failed; chunks without vectors stay keyword-only",
                extra={
                    "event": "kb_attach_embed_enqueue_failed",
                    "kb_id": str(kb_uuid),
                    "file_id": str(file_uuid),
                    "error": str(exc),
                },
            )

    # Fire any autonomous watches on this KB (M4-B4). Best-effort and
    # non-blocking — a watch-trigger failure MUST NOT fail or roll back the
    # attach (the join is already committed above). Mirrors the embed-enqueue
    # best-effort idiom.
    try:
        from app.autonomous.watch_trigger import fire_watches_for_kb

        await fire_watches_for_kb(db, kb_id=kb_uuid, file_id=file_uuid)
    except Exception as exc:
        log.warning(
            "kb attach: watch trigger failed (non-fatal; attach already committed)",
            extra={
                "event": "kb_attach_watch_trigger_failed",
                "kb_id": str(kb_uuid),
                "file_id": str(file_uuid),
                "error": str(exc),
            },
        )

    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get(
    "/{kb_id}/files",
    response_model=list[KBFileResponse],
    summary="List the files attached to a knowledge base",
    description=(
        "Returns the files currently attached to the KB (the ``File`` "
        "shape from ``GET /files/{id}`` plus the ``attached_at`` "
        "timestamp from the join). Owner-scoped — cross-user / unknown "
        "KB id returns 404. Soft-deleted files are excluded; an "
        "attachment that points at a deleted file is filtered out at "
        "the join. Sorted by ``attached_at DESC`` so the most recent "
        "uploads surface first."
    ),
)
async def list_kb_files(
    kb_id: str,
    user: ActiveUser,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> list[KBFileResponse]:
    """Enumerate the files attached to ``kb_id``.

    The detail page (Wave C) needs per-doc rows with ingestion status
    so the UI can render the ``✓`` / ``⏳`` / ``⚠`` indicator next to
    each filename. Backed by the ``knowledge_base_files`` join joined
    to ``files`` — both ends scoped to the caller (the KB by
    ``owner_id``; the file by ``deleted_at IS NULL`` to drop tombstones
    that may still carry a join row mid-cascade).
    """

    from sqlalchemy.orm import aliased

    kid = _validate_kb_id(kb_id)
    # Owner-scope check — cross-user / unknown / archived → 404. We
    # allow archived KBs here so the detail page can render a
    # post-archive view (matches the ``get_kb`` posture).
    await _load_visible_kb(db, kid, user.id, include_archived=True)

    # Left-join to ``documents`` so ``page_count`` / ``character_count``
    # come from the C5-pipeline row when present. A file in
    # ``ingestion_status='pending' | 'processing'`` has no document row
    # yet — those columns serialize as null until the pipeline finishes.
    doc = aliased(Document)
    stmt = (
        select(
            FileModel,
            KnowledgeBaseFile.attached_at,
            doc.id,
            doc.page_count,
            doc.character_count,
            doc.ingest_status,
            doc.ingest_failure_reason,
        )
        .join(KnowledgeBaseFile, KnowledgeBaseFile.file_id == FileModel.id)
        .outerjoin(doc, doc.file_id == FileModel.id)
        .where(
            KnowledgeBaseFile.kb_id == kid,
            FileModel.deleted_at.is_(None),
        )
        .order_by(KnowledgeBaseFile.attached_at.desc())
    )
    result = await db.execute(stmt)
    rows = result.all()

    out: list[KBFileResponse] = []
    for (
        file_row,
        attached_at,
        document_id,
        page_count,
        character_count,
        ingest_status,
        ingest_failure_reason,
    ) in rows:
        out.append(
            KBFileResponse(
                id=file_row.id,
                owner_id=file_row.owner_id,
                project_id=file_row.project_id,
                filename=file_row.filename,
                mime_type=file_row.mime_type,
                size_bytes=file_row.size_bytes,
                hash_sha256=file_row.hash_sha256,
                ingestion_status=file_row.ingestion_status,
                ingestion_error=file_row.ingestion_error,
                ingest_status=ingest_status,
                ingest_failure_reason=ingest_failure_reason,
                page_count=page_count,
                character_count=character_count,
                document_id=document_id,
                created_at=file_row.created_at,
                attached_at=attached_at,
            )
        )
    return out


@router.delete(
    "/{kb_id}/files/{file_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Detach a file from a knowledge base",
    response_class=Response,
)
async def detach_file(
    kb_id: str,
    file_id: str,
    user: ActiveUser,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> Response:
    kid = _validate_kb_id(kb_id)
    try:
        fid = uuid.UUID(file_id)
    except ValueError as exc:
        raise ValidationError(
            "file_id must be a UUID",
            details={"file_id": file_id},
        ) from exc

    kb = await _load_visible_kb(db, kid, user.id, need_write=True)

    stmt = select(KnowledgeBaseFile).where(
        and_(
            KnowledgeBaseFile.kb_id == kid,
            KnowledgeBaseFile.file_id == fid,
        )
    )
    result = await db.execute(stmt)
    join = result.scalar_one_or_none()
    if join is None:
        raise NotFound(
            "File is not attached to this knowledge base.",
            details={"kb_id": str(kid), "file_id": str(fid)},
        )

    await db.delete(join)
    await audit_action(
        db,
        user_id=user.id,
        action="kb.file_detached",
        resource_type="knowledge_base",
        resource_id=str(kid),
        project_id=kb.project_id,
        request=request,
        details={"file_id": str(fid)},
    )
    await db.commit()
    log.info(
        "kb file detached",
        extra={
            "event": "kb_file_detached",
            "user_id": str(user.id),
            "kb_id": str(kid),
            "file_id": str(fid),
        },
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ---------------------------------------------------------------------------
# Query
# ---------------------------------------------------------------------------


@router.post(
    "/{kb_id}/query",
    response_model=KBQueryResponse,
    summary="Hybrid (vector + FTS) search over the knowledge base",
)
async def query_kb(
    kb_id: str,
    payload: KBQueryRequest,
    user: ActiveUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    request: Request,
) -> KBQueryResponse:
    kid = _validate_kb_id(kb_id)
    kb = await _load_visible_kb(db, kid, user.id)

    alpha = payload.hybrid_alpha if payload.hybrid_alpha is not None else float(kb.hybrid_alpha)

    # Skip embedding for FTS-only queries. If the gateway is unavailable,
    # FTS can still match when alpha > 0. Vector-only queries return none.
    # Vector dimension checks happen later, inside hybrid_search.
    query_embedding: list[float] | None = None
    if alpha < 1.0:
        try:
            gateway: GatewayClient = get_gateway_client()
            query_embedding = await request_embedding_vector(
                payload.query,
                model=DEFAULT_EMBEDDING_MODEL,
                gateway=gateway,
                request_id=request.headers.get("x-request-id"),
            )
        except LQAIError as exc:
            log.warning(
                "kb query: query embedding failed. Only queries with hybrid_alpha > 0 can match.",
                extra={
                    "event": "kb_query_embed_fetch_failed",
                    "kb_id": str(kid),
                    "error_code": exc.effective_code,
                },
            )
            query_embedding = None

    raw_results = await hybrid_search(
        db,
        kb_id=kid,
        user_id=user.id,
        query=payload.query,
        query_embedding=query_embedding,
        top_k=payload.top_k,
        alpha=alpha,
    )
    # "Last used" (C49): a background write; returns at once, never raises.
    kb_usage.record_kb_use([kid])

    # Wave D.1 T7: write a `inference.kb_chunks_retrieved` audit row when
    # the query is chat-initiated and returned at least one chunk. The
    # row is scoped to the chat (resource_type='chat') so the Receipts
    # endpoint (T5/T6) can render it as a "📎 KB retrieval" event.
    # We require the chat to be owner-visible — same posture as the
    # chat surface itself (404 leaks no existence info).
    if payload.chat_id is not None and raw_results:
        chat_stmt = select(Chat).where(
            and_(
                Chat.id == payload.chat_id,
                Chat.owner_id == user.id,
                Chat.archived_at.is_(None),
            )
        )
        chat_row = (await db.execute(chat_stmt)).scalar_one_or_none()
        if chat_row is not None:
            await audit_action(
                db,
                user_id=user.id,
                action="inference.kb_chunks_retrieved",
                resource_type="chat",
                resource_id=str(payload.chat_id),
                project_id=chat_row.project_id,
                request=request,
                details={
                    "kb_ids": [str(kid)],
                    "chunk_count": len(raw_results),
                    "chunk_ids": [str(r.chunk_id) for r in raw_results],
                    "query_token_estimate": len(payload.query.split()),
                },
            )
            await db.commit()

    return KBQueryResponse(
        results=[
            SearchResult(
                chunk=SearchResultChunk(
                    id=r.chunk_id,
                    document_id=r.document_id,
                    file_id=r.file_id,
                    file_name=r.file_name,
                    content=r.content,
                    page_start=r.page_start,
                    page_end=r.page_end,
                    char_offset_start=r.char_offset_start,
                    char_offset_end=r.char_offset_end,
                ),
                score=r.hybrid_score,
                score_components=SearchResultScores(
                    vector=r.vector_score,
                    fts=r.fts_score,
                ),
            )
            for r in raw_results
        ],
        hybrid_alpha=alpha,
    )


__all__ = [
    "attach_file",
    "create_kb",
    "delete_kb",
    "detach_file",
    "get_kb",
    "list_kb_files",
    "list_kbs",
    "query_kb",
    "router",
    "update_kb",
]
