"""The matters, teams and knowledge base lists load each page's extras together.

A longer list uses the same number of SQL statements and bound parameters.
Every row still carries its own attachments or counts.
"""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator, Iterator, Sequence
from datetime import UTC, datetime, timedelta
from typing import Any, NamedTuple
from unittest.mock import AsyncMock

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from app.api import projects
from app.authz.matters import MatterAccess, matter_access, matter_access_map
from app.db.session import get_db
from app.main import app
from app.models.document import Document, DocumentChunk
from app.models.file import File
from app.models.knowledge import KnowledgeBase, KnowledgeBaseFile
from app.models.project import Project, ProjectFile, ProjectSkill
from app.models.project_knowledge_base import ProjectKnowledgeBase
from app.models.project_member import ProjectMember
from app.models.team import Team, TeamMember
from app.models.user import User
from app.security import create_access_token

pytestmark = pytest.mark.integration

T0 = datetime(2026, 1, 1, tzinfo=UTC)


@pytest_asyncio.fixture
async def client(db_session: AsyncSession) -> AsyncIterator[AsyncClient]:
    async def _override() -> AsyncIterator[AsyncSession]:
        yield db_session

    app.dependency_overrides[get_db] = _override
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        yield ac
    app.dependency_overrides.pop(get_db, None)


class _Statement(NamedTuple):
    sql: str
    parameter_count: int


@pytest.fixture
def statements(test_engine: AsyncEngine) -> Iterator[list[_Statement]]:
    """Capture SQL and parameter counts after SQLAlchemy expands any IN lists."""

    seen: list[_Statement] = []

    def _record(_conn: Any, _cursor: Any, statement: str, parameters: Any, *_rest: Any) -> None:
        seen.append(_Statement(statement, len(parameters)))

    event.listen(test_engine.sync_engine, "before_cursor_execute", _record)
    yield seen
    event.remove(test_engine.sync_engine, "before_cursor_execute", _record)


async def _user(db: AsyncSession, *, is_admin: bool = False) -> User:
    user = User(
        email=f"lists-{uuid.uuid4().hex[:10]}@example.com",
        hashed_password="x",
        is_admin=is_admin,
        mfa_enabled=False,
        must_change_password=False,
    )
    db.add(user)
    await db.flush()
    return user


async def _file(
    db: AsyncSession, owner: User, *, chunks: int | None = None, deleted: bool = False
) -> File:
    """A file; with ``chunks`` set, also its parsed document and that many chunks."""

    file = File(
        owner_id=owner.id,
        filename="doc.pdf",
        mime_type="application/pdf",
        size_bytes=1,
        hash_sha256=uuid.uuid4().hex * 2,
        storage_path=str(uuid.uuid4()),
        ingestion_status="ready",
        deleted_at=T0 if deleted else None,
    )
    db.add(file)
    await db.flush()
    if chunks is not None:
        document = Document(file_id=file.id, parser="plain-text")
        db.add(document)
        await db.flush()
        for index in range(chunks):
            db.add(
                DocumentChunk(
                    document_id=document.id,
                    chunk_index=index,
                    content="text",
                    char_offset_start=0,
                    char_offset_end=4,
                )
            )
        await db.flush()
    return file


async def _matter(db: AsyncSession, owner: User, **fields: Any) -> Project:
    project = Project(owner_id=owner.id, name="Matter", slug=f"m-{uuid.uuid4().hex[:8]}", **fields)
    db.add(project)
    await db.flush()
    return project


async def _kb(db: AsyncSession, owner: User, **fields: Any) -> KnowledgeBase:
    kb = KnowledgeBase(owner_id=owner.id, name="KB", **fields)
    db.add(kb)
    await db.flush()
    return kb


async def _team(db: AsyncSession, creator: User, members: dict[User, str]) -> Team:
    team = Team(slug=f"t-{uuid.uuid4().hex[:8]}", name="Team", created_by_user_id=creator.id)
    db.add(team)
    await db.flush()
    for user, role in members.items():
        db.add(TeamMember(team_id=team.id, user_id=user.id, role=role, added_by_user_id=creator.id))
    await db.flush()
    return team


async def _get(client: AsyncClient, user: User, path: str) -> Any:
    token = create_access_token(user.id, user.email, is_admin=user.is_admin)
    resp = await client.get(f"/api/v1/{path}", headers={"Authorization": f"Bearer {token}"})
    assert resp.status_code == 200, resp.text
    return resp.json()


@pytest.mark.parametrize("path", ["projects", "admin/teams", "teams", "knowledge-bases"])
async def test_a_longer_list_runs_no_more_statements(
    client: AsyncClient, db_session: AsyncSession, statements: list[_Statement], path: str
) -> None:
    me = await _user(db_session, is_admin=True)
    file = await _file(db_session, me, chunks=1)

    async def add_rows(count: int) -> None:
        """Add ``count`` rows to each list, every one with something attached."""
        for _ in range(count):
            matter = await _matter(db_session, me)
            kb = await _kb(db_session, me)
            await _team(db_session, me, {me: "admin"})
            db_session.add_all(
                [
                    ProjectFile(project_id=matter.id, file_id=file.id),
                    ProjectSkill(project_id=matter.id, skill_name="nda-review"),
                    ProjectKnowledgeBase(project_id=matter.id, knowledge_base_id=kb.id),
                    KnowledgeBaseFile(kb_id=kb.id, file_id=file.id),
                ]
            )
        await db_session.flush()

    async def measure() -> tuple[int, int, list[int]]:
        db_session.expunge_all()
        statements.clear()
        rows = await _get(client, me, path)
        return len(rows), len(statements), [s.parameter_count for s in statements]

    await add_rows(2)
    few_rows, few_statements, few_params = await measure()
    await add_rows(7)
    many_rows, many_statements, many_params = await measure()

    assert many_rows == few_rows + 7
    assert many_statements == few_statements
    # One bind per ID would hit asyncpg's limit on a large result, even
    # if the number of queries stayed constant.
    assert many_params == few_params


@pytest.mark.parametrize("path", ["projects?only_sandbox=true", "teams", "knowledge-bases"])
async def test_an_empty_list_looks_nothing_else_up(
    client: AsyncClient, db_session: AsyncSession, statements: list[_Statement], path: str
) -> None:
    me = await _user(db_session)
    db_session.expunge_all()
    statements.clear()

    assert await _get(client, me, path) == []
    # The caller's own row, then the list.
    assert len(statements) == 2, statements


async def test_each_matter_lists_its_own_attachments(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    me = await _user(db_session)
    colleague = await _user(db_session)
    first, second, third = [await _file(db_session, me) for _ in range(3)]
    deleted = await _file(db_session, me, deleted=True)
    theirs = await _file(db_session, colleague)
    screened_file = await _file(db_session, colleague)
    kb = await _kb(db_session, me)
    archived_kb = await _kb(db_session, me, archived_at=T0)

    mine = await _matter(db_session, me)
    bare = await _matter(db_session, me)
    shared = await _matter(db_session, colleague, share_scope="org")
    screened = await _matter(db_session, colleague, share_scope="org")
    archived = await _matter(db_session, me, archived_at=T0)
    db_session.add(ProjectMember(project_id=screened.id, user_id=me.id, role="blocked"))

    # Give earlier attachments larger keys so sorting by key alone always
    # fails. Write the rows last to first to rule out insertion order too.
    files_by_time = sorted([first, second, third, deleted], key=lambda f: f.id, reverse=True)
    kbs_by_time = sorted([kb, archived_kb], key=lambda base: base.id, reverse=True)
    attached: dict[Project, tuple[list[File], list[str], list[KnowledgeBase]]] = {
        mine: (files_by_time, ["zeta", "alpha"], kbs_by_time),
        shared: (sorted([theirs, first], key=lambda f: f.id, reverse=True), [], [kb]),
        screened: ([screened_file], ["screened-skill"], []),
        archived: ([third], ["alpha"], []),
    }
    for matter, (files, skills, kbs) in attached.items():
        for place, file in reversed(list(enumerate(files))):
            at = T0 + timedelta(minutes=place)
            db_session.add(ProjectFile(project_id=matter.id, file_id=file.id, attached_at=at))
            await db_session.flush()
        for place, skill in reversed(list(enumerate(skills))):
            at = T0 + timedelta(minutes=place)
            db_session.add(ProjectSkill(project_id=matter.id, skill_name=skill, attached_at=at))
            await db_session.flush()
        for place, base in reversed(list(enumerate(kbs))):
            at = T0 + timedelta(minutes=place)
            db_session.add(
                ProjectKnowledgeBase(
                    project_id=matter.id, knowledge_base_id=base.id, attached_at=at
                )
            )
            await db_session.flush()

    active = {row["id"]: row for row in await _get(client, me, "projects")}
    in_archive = {row["id"]: row for row in await _get(client, me, "projects?archived=true")}
    assert {str(mine.id), str(bare.id), str(shared.id)} <= active.keys()
    assert str(archived.id) in in_archive

    # The matter I am screened off stays out, and so does what it holds.
    listed = [*active.values(), *in_archive.values()]
    assert str(screened.id) not in {row["id"] for row in listed}
    assert not any(str(screened_file.id) in row["attached_file_ids"] for row in listed)
    assert not any("screened-skill" in row["attached_skill_names"] for row in listed)

    for matter, row in (
        (mine, active[str(mine.id)]),
        (bare, active[str(bare.id)]),
        (shared, active[str(shared.id)]),
        (archived, in_archive[str(archived.id)]),
    ):
        files, skills, kbs = attached.get(matter, ([], [], []))
        assert row["attached_file_ids"] == [str(file.id) for file in files]
        assert row["attached_skill_names"] == skills
        assert row["attached_knowledge_base_ids"] == [str(base.id) for base in kbs]
        assert row == await _get(client, me, f"projects/{matter.id}")


@pytest.mark.parametrize("change", ["blocked", "removed", "missing"])
async def test_list_checks_access_before_loading_attachments(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch, change: str
) -> None:
    me = await _user(db_session, is_admin=True)
    colleague = await _user(db_session)
    mine = await _matter(db_session, me, created_at=T0)
    shared = await _matter(db_session, colleague, created_at=T0 + timedelta(minutes=1))
    target = await _matter(
        db_session, colleague, share_scope="org" if change == "blocked" else "personal"
    )
    grant = ProjectMember(project_id=target.id, user_id=me.id, role="reader")
    db_session.add_all(
        [
            grant,
            ProjectMember(project_id=shared.id, user_id=me.id, role="contributor"),
            ProjectSkill(project_id=shared.id, skill_name="visible"),
            ProjectSkill(project_id=target.id, skill_name="restricted"),
        ]
    )
    await db_session.flush()
    expected = [await _get(client, me, f"projects/{row.id}") for row in (shared, mine)]

    async def recheck(
        db: AsyncSession, rows: Sequence[Project], user: User
    ) -> dict[uuid.UUID, tuple[MatterAccess, str]]:
        # Change the roster after the initial scope query, before the batch lookup.
        assert target.id in {row.id for row in rows}
        if change == "blocked":
            grant.role = "blocked"
        elif change == "removed":
            await db.delete(grant)
        await db.flush()
        decisions = await matter_access_map(db, rows, user)
        if change == "missing":
            # Simulate an incomplete map. A per-row fallback would grant access.
            assert decisions[target.id] == ("read", "member")
            del decisions[target.id]
        else:
            assert decisions[target.id][0] == "none"
        return decisions

    load = AsyncMock(wraps=projects._load_attachments)
    monkeypatch.setattr(projects, "matter_access_map", recheck)
    monkeypatch.setattr(projects, "_load_attachments", load)
    assert await _get(client, me, "projects") == expected
    load.assert_awaited_once_with(db_session, [shared.id, mine.id])


async def test_list_omits_a_disappearing_matter_but_keeps_one_without_attachments(
    client: AsyncClient,
    db_session: AsyncSession,
    monkeypatch: pytest.MonkeyPatch,
    statements: list[_Statement],
) -> None:
    me = await _user(db_session)
    bare = await _matter(db_session, me)
    gone = await _matter(db_session, me, context_md="Removed matter")
    expected = await _get(client, me, f"projects/{bare.id}")
    load = projects._load_attachments

    async def remove_then_load(
        db: AsyncSession, project_ids: list[uuid.UUID]
    ) -> dict[uuid.UUID, projects._Attachments]:
        assert gone.id in project_ids
        await db.delete(gone)
        await db.flush()
        return await load(db, project_ids)

    monkeypatch.setattr(projects, "_load_attachments", remove_then_load)
    statements.clear()
    rows = await _get(client, me, "projects")
    assert rows == [expected]
    # Caller, list, access map and attachment batch. No per-matter retries.
    assert sum(s.sql.startswith("SELECT") for s in statements) == 4, statements


async def test_detail_rejects_a_new_screen_before_loading_attachments(
    client: AsyncClient,
    db_session: AsyncSession,
    monkeypatch: pytest.MonkeyPatch,
    statements: list[_Statement],
) -> None:
    me = await _user(db_session)
    colleague = await _user(db_session)
    matter = await _matter(db_session, colleague, share_scope="org")

    async def recheck(db: AsyncSession, project: Project, user: User) -> tuple[MatterAccess, str]:
        # The initial require_matter check succeeded, but access has since changed.
        db.add(ProjectMember(project_id=project.id, user_id=user.id, role="blocked"))
        await db.flush()
        return await matter_access(db, project, user)

    monkeypatch.setattr(projects, "matter_access", recheck)
    token = create_access_token(me.id, me.email, is_admin=me.is_admin)
    statements.clear()
    response = await client.get(
        f"/api/v1/projects/{matter.id}", headers={"Authorization": f"Bearer {token}"}
    )
    assert response.status_code == 404
    for table in ("project_files", "project_skills", "project_knowledge_bases"):
        assert not any(table in s.sql for s in statements)


async def test_attachment_time_ties_have_the_same_order_in_list_and_detail(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    me = await _user(db_session)
    matter = await _matter(db_session, me)
    file_ids = sorted([(await _file(db_session, me)).id for _ in range(2)])
    kb_ids = sorted([(await _kb(db_session, me)).id for _ in range(2)])

    # A run can attach several items in one transaction. Write the larger
    # keys first so a scan in insertion order would give the wrong answer.
    for index, name in ((1, "zeta"), (0, "alpha")):
        db_session.add_all(
            [
                ProjectFile(project_id=matter.id, file_id=file_ids[index], attached_at=T0),
                ProjectSkill(project_id=matter.id, skill_name=name, attached_at=T0),
                ProjectKnowledgeBase(
                    project_id=matter.id, knowledge_base_id=kb_ids[index], attached_at=T0
                ),
            ]
        )
        await db_session.flush()

    listed = await _get(client, me, "projects")
    row = next(item for item in listed if item["id"] == str(matter.id))
    assert row["attached_file_ids"] == [str(fid) for fid in file_ids]
    assert row["attached_skill_names"] == ["alpha", "zeta"]
    assert row["attached_knowledge_base_ids"] == [str(kid) for kid in kb_ids]
    assert row == await _get(client, me, f"projects/{matter.id}")


async def test_each_team_lists_its_own_member_count(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    admin = await _user(db_session, is_admin=True)
    others = [await _user(db_session) for _ in range(3)]
    large = await _team(db_session, admin, {admin: "member"} | dict.fromkeys(others, "member"))
    small = await _team(db_session, admin, {admin: "admin"})
    not_mine = await _team(db_session, admin, dict.fromkeys(others[:2], "member"))
    memberless = await _team(db_session, admin, {})
    large.created_at = T0
    small.created_at = not_mine.created_at = memberless.created_at = T0 + timedelta(minutes=1)
    await db_session.flush()

    everyone = {row["id"]: row for row in await _get(client, admin, "admin/teams")}
    newest = sorted([str(t.id) for t in (small, not_mine, memberless)], reverse=True)
    expected = [*newest, str(large.id)]
    assert [key for key in everyone if key in expected] == expected
    for team, count in ((large, 4), (small, 1), (not_mine, 2), (memberless, 0)):
        assert everyone[str(team.id)]["member_count"] == count
        assert everyone[str(team.id)]["caller_role"] is None

    own = {row["id"]: row for row in await _get(client, admin, "teams")}
    assert list(own) == [str(small.id), str(large.id)]
    assert {key: (row["member_count"], row["caller_role"]) for key, row in own.items()} == {
        str(large.id): (4, "member"),
        str(small.id): (1, "admin"),
    }
    assert await _get(client, admin, "teams?role=member") == [own[str(large.id)]]
    assert await _get(client, admin, "teams?role=admin") == [own[str(small.id)]]


async def test_member_counts_can_exceed_the_asyncpg_argument_limit(
    db_session: AsyncSession, statements: list[_Statement]
) -> None:
    from app.api.teams import _member_counts

    admin = await _user(db_session, is_admin=True)
    colleague = await _user(db_session)
    first = await _team(db_session, admin, {admin: "admin"})
    last = await _team(db_session, admin, {admin: "admin", colleague: "member"})
    # Both team lists are unpaginated. Exercise 32,768 distinct IDs without
    # needing to persist that many teams. Check both ends for truncation.
    ids = [first.id, *(uuid.UUID(int=i) for i in range(32_766)), last.id]
    statements.clear()
    assert await _member_counts(db_session, ids) == {first.id: 1, last.id: 2}
    assert len(statements) == 1


async def test_each_knowledge_base_lists_its_own_counts(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    me = await _user(db_session)
    colleague = await _user(db_session)
    three_chunks = await _file(db_session, me, chunks=3)
    # Deleting a file keeps it attached, and both counts still include it.
    deleted = await _file(db_session, me, chunks=2, deleted=True)
    no_chunks = await _file(db_session, me, chunks=0)
    unparsed = await _file(db_session, me)

    both = await _kb(db_session, me)
    shares_a_file = await _kb(db_session, me)
    nothing_to_search = await _kb(db_session, me)
    empty = await _kb(db_session, me)
    archived = await _kb(db_session, me, archived_at=T0)
    for kb, files in (
        (both, [three_chunks, deleted]),
        (shares_a_file, [three_chunks, unparsed, no_chunks]),
        (nothing_to_search, [unparsed]),
        (archived, [deleted]),
    ):
        for file in files:
            db_session.add(KnowledgeBaseFile(kb_id=kb.id, file_id=file.id))
    # One of the page's knowledge bases is linked to a matter I cannot read.
    mine = await _matter(db_session, me)
    hidden = await _matter(db_session, colleague)
    for matter, kb in ((mine, both), (hidden, both), (hidden, empty)):
        db_session.add(ProjectKnowledgeBase(project_id=matter.id, knowledge_base_id=kb.id))
    await db_session.flush()

    rows = {
        row["id"]: row
        for path in ("knowledge-bases", "knowledge-bases?archived=true")
        for row in await _get(client, me, path)
    }
    assert {key: (row["file_count"], row["chunk_count"]) for key, row in rows.items()} == {
        str(both.id): (2, 5),
        str(shares_a_file.id): (3, 3),
        str(nothing_to_search.id): (1, 0),
        str(empty.id): (0, 0),
        str(archived.id): (1, 2),
    }
    assert [link["id"] for link in rows[str(both.id)]["used_in"]] == [str(mine.id)]
    assert rows[str(empty.id)]["used_in"] == []
    for kb_id, row in rows.items():
        assert row == await _get(client, me, f"knowledge-bases/{kb_id}")
