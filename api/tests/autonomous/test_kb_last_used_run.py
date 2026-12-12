"""Governed-run retrieval marks the knowledge bases it searched as used (C49).

The real write is replaced by the ``kb_use_calls`` recorder from the root
``conftest.py``; ``tests/test_kb_last_used.py`` covers the write itself.
"""

from __future__ import annotations

import uuid

from sqlalchemy.ext.asyncio import AsyncSession

from app.autonomous.guard import _handle_retrieve_chunks, _handle_search_knowledge_bases
from app.models.project import Project
from app.models.project_knowledge_base import ProjectKnowledgeBase
from app.models.project_member import ProjectMember
from tests.autonomous.conftest import KbOneFile


async def test_query_mode_marks_the_knowledge_base_used_once(
    db_session: AsyncSession,
    kb_with_one_indexed_file: KbOneFile,
    kb_use_calls: list[list[uuid.UUID]],
) -> None:
    await _handle_retrieve_chunks(
        {
            "kb_id": str(kb_with_one_indexed_file.kb_id),
            "query": "confidential",
            "query_embedding": None,
            "alpha": 1.0,
            "top_k": 4,
        },
        db=db_session,
        owner_id=kb_with_one_indexed_file.owner_id,
    )
    assert kb_use_calls == [[kb_with_one_indexed_file.kb_id]]


async def test_file_mode_is_not_a_search_and_records_nothing(
    db_session: AsyncSession,
    kb_with_one_indexed_file: KbOneFile,
    kb_use_calls: list[list[uuid.UUID]],
) -> None:
    await _handle_retrieve_chunks(
        {
            "kb_id": str(kb_with_one_indexed_file.kb_id),
            "file_id": str(kb_with_one_indexed_file.file_id),
        },
        db=db_session,
        owner_id=kb_with_one_indexed_file.owner_id,
    )
    assert kb_use_calls == []


async def test_run_knowledge_search_marks_searched_bases_in_one_call(
    db_session: AsyncSession,
    kb_with_one_indexed_file: KbOneFile,
    kb_use_calls: list[list[uuid.UUID]],
) -> None:
    owner_id = kb_with_one_indexed_file.owner_id
    matter = Project(owner_id=owner_id, name="Run matter", slug=f"run-{uuid.uuid4().hex[:8]}")
    db_session.add(matter)
    await db_session.flush()
    db_session.add(ProjectMember(project_id=matter.id, user_id=owner_id, role="lead"))
    db_session.add(
        ProjectKnowledgeBase(project_id=matter.id, knowledge_base_id=kb_with_one_indexed_file.kb_id)
    )
    await db_session.flush()
    # Listed but not attached to the run's matter: not searched, not marked.
    stray = uuid.uuid4()

    await _handle_search_knowledge_bases(
        {
            "kb_ids": [str(kb_with_one_indexed_file.kb_id), str(stray)],
            "project_id": str(matter.id),
            "query": "confidential",
            "top_k": 4,
            "max_chars": 2000,
        },
        db=db_session,
        owner_id=owner_id,
    )
    assert kb_use_calls == [[kb_with_one_indexed_file.kb_id]]
