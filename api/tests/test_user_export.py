"""Integration tests for the D6 GDPR Article 20 export surface.

Covers:

* POST /users/me/export inserts a queued row + audit-logs the request.
* GET /users/me/export/{id} returns status; 404s on cross-user access.
* The worker's _build_zip produces a ZIP with the expected entries.
* A file that cannot be copied is named in the API response and the README.
* ``skills.json`` holds the requester's own skills only.
* A failed or screened export reports no missing files.
* Legacy exports have no copy result. Expiry hides the result before GC erases it.
"""

from __future__ import annotations

import io
import json
import logging
import uuid
import zipfile
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db
from app.main import app
from app.models import AuditLog, Chat, File, Project, User, UserExportJob
from app.models.project_member import ProjectMember
from app.models.team import Team, TeamMember
from app.models.user_skill import UserSkill
from app.security import create_access_token, hash_password
from app.workers.user_export import (
    build_export_zip_for_test,
    export_gc_job,
    export_user_data_job,
)


def _override_get_db(db_session: AsyncSession) -> Callable[[], AsyncIterator[AsyncSession]]:
    async def _override() -> AsyncIterator[AsyncSession]:
        yield db_session

    return _override


@pytest_asyncio.fixture
async def client(db_session: AsyncSession) -> AsyncIterator[AsyncClient]:
    app.dependency_overrides[get_db] = _override_get_db(db_session)
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        yield ac
    app.dependency_overrides.pop(get_db, None)


@pytest_asyncio.fixture
async def seed_user(db_session: AsyncSession) -> User:
    user = User(
        email=f"export-{uuid.uuid4().hex[:8]}@example.com",
        display_name="Export Test User",
        hashed_password=hash_password("correct-horse-battery-staple"),
        is_admin=False,
        mfa_enabled=False,
    )
    db_session.add(user)
    await db_session.flush()
    return user


def _bearer(user: User) -> dict[str, str]:
    token = create_access_token(user.id, user.email, is_admin=user.is_admin)
    return {"Authorization": f"Bearer {token}"}


# ---------------------------------------------------------------------------
# /users/me/export — POST
# ---------------------------------------------------------------------------


@pytest.mark.integration
async def test_export_post_inserts_queued_row(
    client: AsyncClient, db_session: AsyncSession, seed_user: User, monkeypatch: pytest.MonkeyPatch
) -> None:
    """POST returns 202 with job_id + status='queued'; row persisted; audit row written."""

    # Prevent the test from actually trying to enqueue against arq/Redis.
    async def _noop_enqueue(_job_id: uuid.UUID) -> bool:
        return True

    monkeypatch.setattr("app.api.users.enqueue_user_export_job", _noop_enqueue)

    resp = await client.post("/api/v1/users/me/export", headers=_bearer(seed_user))
    assert resp.status_code == 202, resp.text
    body = resp.json()
    assert body["status"] == "queued"
    assert body["download_url"] is None
    job_id = uuid.UUID(body["job_id"])

    job = await db_session.get(UserExportJob, job_id)
    assert job is not None
    assert job.user_id == seed_user.id
    assert job.status == "queued"
    assert job.storage_key is None

    # Audit-log row written for the request.
    rows = (
        (await db_session.execute(select(AuditLog).where(AuditLog.user_id == seed_user.id)))
        .scalars()
        .all()
    )
    actions = {r.action for r in rows}
    assert "user.export_requested" in actions


# ---------------------------------------------------------------------------
# /users/me/export/{job_id} — GET
# ---------------------------------------------------------------------------


@pytest.mark.integration
async def test_export_get_returns_job_status(
    client: AsyncClient, db_session: AsyncSession, seed_user: User
) -> None:
    job = UserExportJob(user_id=seed_user.id, status="queued")
    db_session.add(job)
    await db_session.flush()

    resp = await client.get(
        f"/api/v1/users/me/export/{job.id}",
        headers=_bearer(seed_user),
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["status"] == "queued"
    assert resp.json()["download_url"] is None


@pytest.mark.integration
async def test_legacy_export_has_a_download_but_unknown_copy_result(
    client: AsyncClient,
    db_session: AsyncSession,
    seed_user: User,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Older workers left only ZIP markers when a copy failed."""
    job = UserExportJob(
        user_id=seed_user.id,
        status="completed",
        storage_key=f"exports/{seed_user.id}/{uuid.uuid4()}.zip",
        expires_at=datetime.now(tz=UTC) + timedelta(days=7),
    )
    db_session.add(job)
    await db_session.flush()

    async def _fake_presign(*, storage_path: str, expires_in_seconds: int) -> str:
        assert expires_in_seconds == 24 * 3600
        return f"https://presigned.example/{storage_path}?Expires={expires_in_seconds}"

    monkeypatch.setattr("app.api.users.presigned_get_url", _fake_presign)

    resp = await client.get(
        f"/api/v1/users/me/export/{job.id}",
        headers=_bearer(seed_user),
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["status"] == "completed"
    assert body["download_url"]
    assert "presigned.example" in body["download_url"]
    assert body["missing_files"] is None


@pytest.mark.integration
async def test_export_get_for_other_user_returns_404(
    client: AsyncClient, db_session: AsyncSession, seed_user: User
) -> None:
    """Accessing another user's job is a 404, not a 403 — don't leak existence."""
    other = User(
        email=f"other-{uuid.uuid4().hex[:8]}@example.com",
        hashed_password=hash_password("other-password"),
        is_admin=False,
    )
    db_session.add(other)
    await db_session.flush()

    other_job = UserExportJob(user_id=other.id, status="completed")
    db_session.add(other_job)
    await db_session.flush()

    resp = await client.get(
        f"/api/v1/users/me/export/{other_job.id}",
        headers=_bearer(seed_user),
    )
    assert resp.status_code == 404


@pytest.mark.integration
async def test_export_get_with_garbage_id_returns_404(client: AsyncClient, seed_user: User) -> None:
    resp = await client.get(
        "/api/v1/users/me/export/not-a-uuid",
        headers=_bearer(seed_user),
    )
    assert resp.status_code == 404


# ---------------------------------------------------------------------------
# Worker — _build_zip
# ---------------------------------------------------------------------------


@pytest.mark.integration
async def test_build_export_zip_includes_expected_entries(
    db_session: AsyncSession, seed_user: User
) -> None:
    """The worker's _build_zip produces an archive with the documented layout."""
    project = Project(
        owner_id=seed_user.id,
        name="A Matter",
        slug="a-matter",
        description="Test project",
    )
    db_session.add(project)
    chat = Chat(owner_id=seed_user.id, title="Some chat")
    db_session.add(chat)
    await db_session.flush()

    zip_bytes = await build_export_zip_for_test(db_session, seed_user)
    archive = zipfile.ZipFile(io.BytesIO(zip_bytes))
    names = set(archive.namelist())

    for entry in (
        "README.md",
        "user.json",
        "chats.json",
        "messages.json",
        "projects.json",
        "files.json",
        "knowledge_bases.json",
        "audit_log.json",
        "skills.json",
    ):
        assert entry in names, f"missing entry: {entry}"

    user_json = json.loads(archive.read("user.json"))
    assert user_json["email"] == seed_user.email
    # Sanitized — no credential material in the export.
    for forbidden in ("hashed_password", "totp_secret", "recovery_codes"):
        assert forbidden not in user_json

    chats_json = json.loads(archive.read("chats.json"))
    assert any(c["id"] == str(chat.id) for c in chats_json)

    projects_json = json.loads(archive.read("projects.json"))
    assert any(p["slug"] == "a-matter" for p in projects_json)


# ---------------------------------------------------------------------------
# What the export says about files it could not copy
# ---------------------------------------------------------------------------

_RAW_ERROR = "storage-backend-detail-7f3a"


def _patch_worker(
    monkeypatch: pytest.MonkeyPatch,
    db_session: AsyncSession,
    *,
    broken: tuple[str, ...] = (),
    upload_fails: bool = False,
) -> list[bytes]:
    """Run the worker against the test session and a fake object store."""

    uploaded: list[bytes] = []

    @asynccontextmanager
    async def _session() -> AsyncIterator[AsyncSession]:
        yield db_session

    @asynccontextmanager
    async def _stream(*, storage_path: str) -> AsyncIterator[AsyncIterator[bytes]]:
        if storage_path in broken:
            raise OSError(_RAW_ERROR)

        async def _chunks() -> AsyncIterator[bytes]:
            yield b"file bytes"

        yield _chunks()

    async def _upload(*, storage_path: str, body: bytes, content_type: str) -> None:
        if upload_fails:
            raise OSError(_RAW_ERROR)
        uploaded.append(body)

    async def _presign(*, storage_path: str, expires_in_seconds: int) -> str:
        return f"https://presigned.example/{storage_path}"

    monkeypatch.setattr("app.workers.user_export.get_session_factory", lambda: _session)
    monkeypatch.setattr("app.workers.user_export.stream_download", _stream)
    monkeypatch.setattr("app.workers.user_export.upload_bytes", _upload)
    monkeypatch.setattr("app.api.users.presigned_get_url", _presign)
    return uploaded


async def _add_file(db_session: AsyncSession, owner: User, filename: str) -> None:
    db_session.add(
        File(
            owner_id=owner.id,
            filename=filename,
            mime_type="text/plain",
            size_bytes=10,
            hash_sha256="0" * 64,
            storage_path=f"files/{filename}",
        )
    )
    await db_session.flush()


async def _run_export(db_session: AsyncSession, user: User) -> UserExportJob:
    job = UserExportJob(user_id=user.id, status="queued")
    db_session.add(job)
    await db_session.flush()
    result = await export_user_data_job({}, str(job.id))
    assert _RAW_ERROR not in repr(result)
    return job


@pytest.mark.integration
async def test_export_names_a_file_it_could_not_copy(
    client: AsyncClient,
    db_session: AsyncSession,
    seed_user: User,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    await _add_file(db_session, seed_user, "kept.txt")
    await _add_file(db_session, seed_user, "lost {draft}.txt")
    uploaded = _patch_worker(monkeypatch, db_session, broken=("files/lost {draft}.txt",))

    with caplog.at_level(logging.WARNING, logger="app.workers.user_export"):
        job = await _run_export(db_session, seed_user)

    resp = await client.get(f"/api/v1/users/me/export/{job.id}", headers=_bearer(seed_user))
    assert resp.status_code == 200, resp.text
    assert resp.json()["status"] == "completed"
    assert resp.json()["missing_files"] == ["lost {draft}.txt"]
    assert _RAW_ERROR not in resp.text

    archive = zipfile.ZipFile(io.BytesIO(uploaded[0]))
    readme = archive.read("README.md").decode()
    assert "could not be copied" in readme
    assert "lost {draft}.txt" in readme
    assert "kept.txt" not in readme
    assert "every piece of data" not in readme
    (marker,) = [name for name in archive.namelist() if name.endswith("__MISSING.txt")]
    assert marker.startswith("files/")
    assert b"lost {draft}.txt" in archive.read(marker)
    for entry in archive.namelist():
        assert _RAW_ERROR.encode() not in archive.read(entry), entry
    assert _RAW_ERROR in caplog.text


@pytest.mark.integration
async def test_export_with_every_file_copied_has_no_warning(
    client: AsyncClient,
    db_session: AsyncSession,
    seed_user: User,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    await _add_file(db_session, seed_user, "kept.txt")
    uploaded = _patch_worker(monkeypatch, db_session)

    job = await _run_export(db_session, seed_user)

    resp = await client.get(f"/api/v1/users/me/export/{job.id}", headers=_bearer(seed_user))
    assert resp.json()["status"] == "completed"
    assert resp.json()["missing_files"] == []
    await db_session.refresh(job)
    assert job.error_message == "[]"
    readme = zipfile.ZipFile(io.BytesIO(uploaded[0])).read("README.md").decode()
    assert "could not be copied" not in readme


@pytest.mark.integration
async def test_failed_export_reports_no_missing_files_and_keeps_the_error_in_the_log(
    client: AsyncClient,
    db_session: AsyncSession,
    seed_user: User,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    await _add_file(db_session, seed_user, "lost.txt")
    _patch_worker(monkeypatch, db_session, broken=("files/lost.txt",), upload_fails=True)

    with caplog.at_level(logging.WARNING, logger="app.workers.user_export"):
        job = await _run_export(db_session, seed_user)

    resp = await client.get(f"/api/v1/users/me/export/{job.id}", headers=_bearer(seed_user))
    assert resp.json()["status"] == "failed"
    assert resp.json()["missing_files"] == []
    assert _RAW_ERROR not in resp.text
    await db_session.refresh(job)
    assert job.error_message is None
    # The earlier copy warning contains the same text as the fatal upload error.
    assert any(
        record.name == "app.workers.user_export"
        and record.levelno == logging.ERROR
        and record.exc_info is not None
        and _RAW_ERROR in str(record.exc_info[1])
        for record in caplog.records
    )


@pytest.mark.integration
async def test_old_failed_row_answers_without_its_error_text(
    client: AsyncClient, db_session: AsyncSession, seed_user: User
) -> None:
    """A failed row written before ``missing_files`` holds raw error text."""
    job = UserExportJob(
        user_id=seed_user.id, status="failed", error_message=f"OSError('{_RAW_ERROR}')"
    )
    db_session.add(job)
    await db_session.flush()

    resp = await client.get(f"/api/v1/users/me/export/{job.id}", headers=_bearer(seed_user))

    assert resp.status_code == 200, resp.text
    assert resp.json()["missing_files"] == []
    assert _RAW_ERROR not in resp.text


@pytest.mark.integration
async def test_readme_keeps_a_missing_file_name_inside_one_code_span(
    client: AsyncClient,
    db_session: AsyncSession,
    seed_user: User,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    name = "a\n## Heading [x](http://example.test) ``b`"
    await _add_file(db_session, seed_user, name)
    uploaded = _patch_worker(monkeypatch, db_session, broken=(f"files/{name}",))

    job = await _run_export(db_session, seed_user)

    resp = await client.get(f"/api/v1/users/me/export/{job.id}", headers=_bearer(seed_user))
    assert resp.json()["missing_files"] == [name]
    readme = zipfile.ZipFile(io.BytesIO(uploaded[0])).read("README.md").decode()
    assert "- ``` a ## Heading [x](http://example.test) ``b` ```" in readme.splitlines()
    assert not any(line.startswith("## Heading") for line in readme.splitlines())


@pytest.mark.integration
async def test_screened_user_is_still_refused(
    client: AsyncClient,
    db_session: AsyncSession,
    seed_user: User,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    owner = User(email=f"o-{uuid.uuid4().hex[:8]}@example.com", hashed_password="x")
    db_session.add(owner)
    await db_session.flush()
    matter = Project(owner_id=owner.id, name="Walled", slug=f"walled-{uuid.uuid4().hex[:8]}")
    db_session.add(matter)
    await db_session.flush()
    db_session.add(ProjectMember(project_id=matter.id, user_id=seed_user.id, role="blocked"))
    uploaded = _patch_worker(monkeypatch, db_session)

    job = await _run_export(db_session, seed_user)

    await db_session.refresh(job)
    assert job.status == "failed"
    assert job.storage_key is None
    assert uploaded == []
    resp = await client.get(f"/api/v1/users/me/export/{job.id}", headers=_bearer(seed_user))
    assert resp.status_code == 403, resp.text
    assert resp.json()["detail"] == "Export requires reconciliation of screened matter content."


@pytest.mark.integration
async def test_skills_json_holds_only_the_requesters_own_skills(
    db_session: AsyncSession, seed_user: User
) -> None:
    other = User(email=f"s-{uuid.uuid4().hex[:8]}@example.com", hashed_password="x")
    db_session.add(other)
    await db_session.flush()
    team = Team(name="Legal", slug=f"legal-{uuid.uuid4().hex[:8]}", created_by_user_id=other.id)
    db_session.add(team)
    await db_session.flush()
    db_session.add(
        TeamMember(team_id=team.id, user_id=seed_user.id, role="admin", added_by_user_id=other.id)
    )

    def _skill(slug: str, **owner: object) -> UserSkill:
        return UserSkill(
            slug=slug, display_name=slug, description="d", body=f"body {slug}", **owner
        )

    archived_at = datetime(2026, 1, 2, tzinfo=UTC)
    mine = {"scope": "user", "owner_user_id": seed_user.id}
    db_session.add_all(
        [
            _skill("mine", **mine),
            _skill("mine-archived", archived_at=archived_at, **mine),
            _skill("theirs", scope="user", owner_user_id=other.id),
            _skill("teams", scope="team", owner_team_id=team.id),
        ]
    )
    await db_session.flush()

    archive = zipfile.ZipFile(io.BytesIO(await build_export_zip_for_test(db_session, seed_user)))
    skills = {s["slug"]: s for s in json.loads(archive.read("skills.json"))}

    assert set(skills) == {"mine", "mine-archived"}
    assert skills["mine"]["body"] == "body mine"
    assert skills["mine"]["archived_at"] is None
    assert skills["mine-archived"]["archived_at"] == archived_at.isoformat()


# ---------------------------------------------------------------------------
# GC cron
# ---------------------------------------------------------------------------


@pytest.mark.integration
@pytest.mark.parametrize("delete_fails", [False, True])
async def test_export_gc_clears_expired_rows(
    client: AsyncClient,
    db_session: AsyncSession,
    seed_user: User,
    monkeypatch: pytest.MonkeyPatch,
    delete_fails: bool,
) -> None:
    """Hide names at expiry, erase them on successful deletion and leave fresh jobs alone."""
    now = datetime.now(tz=UTC)
    monkeypatch.setattr("app.api.users._utcnow", lambda: now)
    monkeypatch.setattr("app.workers.user_export._utcnow", lambda: now)
    _patch_worker(monkeypatch, db_session)

    expired = UserExportJob(
        user_id=seed_user.id,
        status="completed",
        storage_key=f"exports/{seed_user.id}/{uuid.uuid4()}.zip",
        error_message=json.dumps(["expired.txt"]),
        expires_at=now,
    )
    fresh = UserExportJob(
        user_id=seed_user.id,
        status="completed",
        storage_key=f"exports/{seed_user.id}/{uuid.uuid4()}.zip",
        error_message=json.dumps(["fresh.txt"]),
        expires_at=now + timedelta(hours=1),
    )
    db_session.add_all([expired, fresh])
    await db_session.flush()
    expired_key = expired.storage_key
    deleted: list[str] = []

    async def _presign(*, storage_path: str, expires_in_seconds: int) -> str:
        assert storage_path == fresh.storage_key
        assert expires_in_seconds == 3600
        return "https://presigned.example/fresh"

    async def _fake_delete(*, storage_path: str) -> None:
        deleted.append(storage_path)
        if delete_fails:
            raise OSError(_RAW_ERROR)

    monkeypatch.setattr("app.api.users.presigned_get_url", _presign)
    monkeypatch.setattr("app.workers.user_export.delete_object", _fake_delete)

    async def _assert_expired() -> None:
        resp = await client.get(f"/api/v1/users/me/export/{expired.id}", headers=_bearer(seed_user))
        assert resp.status_code == 200, resp.text
        assert resp.json()["status"] == "completed"
        assert resp.json()["download_url"] is None
        assert resp.json()["missing_files"] == []
        assert "expired.txt" not in resp.text

    await _assert_expired()
    result = await export_gc_job({})
    assert deleted == [expired_key]
    await db_session.refresh(expired)
    if delete_fails:
        assert result["failed"] == 1
        assert expired.storage_key == expired_key
        assert expired.error_message == json.dumps(["expired.txt"])
    else:
        assert result["reaped"] == 1
        assert expired.storage_key is None
        assert expired.error_message is None
    await _assert_expired()

    await db_session.refresh(fresh)
    assert fresh.storage_key is not None
    assert fresh.error_message == json.dumps(["fresh.txt"])
    resp = await client.get(f"/api/v1/users/me/export/{fresh.id}", headers=_bearer(seed_user))
    assert resp.status_code == 200, resp.text
    assert resp.json()["download_url"] == "https://presigned.example/fresh"
    assert resp.json()["missing_files"] == ["fresh.txt"]
