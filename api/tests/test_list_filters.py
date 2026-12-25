"""List filters on GET /chats and GET /projects (interface redesign C42).

All chats filters by Updated and Skill; All matters by Access
(``share_scope``), Privileged and Updated. The contract under test:

* each filter narrows the set the caller already sees, and nothing else:
  no filter value, alone or combined with ``project_id``, reaches a row the
  caller could not list without it (another user's chats, a matter they
  have no grant on, a firm-wide matter they are screened off);
* an absent parameter means today's behaviour;
* an unknown value is a 422 through the normal validation path;
* "Updated" is a closed set of rolling windows, and for a chat it counts a
  new message as well as a change to the chat row.
"""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator, Callable, Iterator
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.api import list_filters
from app.api.list_filters import UPDATED_WITHIN_VALUES, updated_cutoff
from app.db.session import get_db
from app.main import app
from app.models.chat import Chat, Message
from app.models.project import Project
from app.models.project_member import ProjectMember
from app.models.user import User
from app.security import create_access_token, hash_password

SKILL = "nda-review"

# ---------------------------------------------------------------------------
# Unit: the shared vocabulary
# ---------------------------------------------------------------------------


def test_updated_windows_are_the_documented_closed_set() -> None:
    assert UPDATED_WITHIN_VALUES == ("1d", "7d", "30d", "90d", "365d")


@pytest.mark.parametrize(
    ("window", "days"), [("1d", 1), ("7d", 7), ("30d", 30), ("90d", 90), ("365d", 365)]
)
def test_updated_cutoff_counts_back_from_now(
    monkeypatch: pytest.MonkeyPatch, window: Any, days: int
) -> None:
    fixed = datetime(2026, 12, 4, 12, 0, tzinfo=UTC)
    monkeypatch.setattr(list_filters, "_utcnow", lambda: fixed)
    assert updated_cutoff(window) == fixed - timedelta(days=days)


# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------


def _override_get_db(db_session: AsyncSession) -> Callable[[], AsyncIterator[AsyncSession]]:
    async def _override() -> AsyncIterator[AsyncSession]:
        yield db_session

    return _override


def _bearer(user: User) -> dict[str, str]:
    token = create_access_token(user.id, user.email, is_admin=user.is_admin)
    return {"Authorization": f"Bearer {token}"}


async def _mk_user(db: AsyncSession) -> User:
    user = User(
        email=f"u-{uuid.uuid4().hex[:10]}@example.com",
        display_name="Test User",
        hashed_password=hash_password("s3cr3t-battery-staple"),
        is_admin=False,
        role="member",
        mfa_enabled=False,
        must_change_password=False,
    )
    db.add(user)
    await db.flush()
    return user


async def _mk_project(
    db: AsyncSession,
    owner: User,
    *,
    share_scope: str = "personal",
    privileged: bool = False,
) -> Project:
    project = Project(
        owner_id=owner.id,
        name=f"Matter {uuid.uuid4().hex[:6]}",
        slug=f"m-{uuid.uuid4().hex[:8]}",
        share_scope=share_scope,
        privileged=privileged,
        minimum_inference_tier=2 if privileged else None,
    )
    db.add(project)
    await db.flush()
    db.add(ProjectMember(project_id=project.id, user_id=owner.id, role="lead"))
    await db.flush()
    return project


async def _grant(db: AsyncSession, project: Project, user: User, role: str) -> None:
    db.add(ProjectMember(project_id=project.id, user_id=user.id, role=role))
    await db.flush()


async def _mk_chat(
    db: AsyncSession,
    owner: User,
    *,
    project: Project | None = None,
    applied: list[str] | None = None,
    message_at: datetime | None = None,
    sticky: list[str] | None = None,
) -> Chat:
    chat = Chat(
        owner_id=owner.id,
        project_id=project.id if project else None,
        title=f"Chat {uuid.uuid4().hex[:6]}",
        sticky_skills=sticky or [],
    )
    db.add(chat)
    await db.flush()
    if applied is not None or message_at is not None:
        message = Message(
            chat_id=chat.id, role="assistant", content="ok", applied_skills=applied or []
        )
        if message_at is not None:
            message.created_at = message_at
        db.add(message)
        await db.flush()
    return chat


@pytest_asyncio.fixture
async def client(db_session: AsyncSession) -> AsyncIterator[AsyncClient]:
    app.dependency_overrides[get_db] = _override_get_db(db_session)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        yield ac
    app.dependency_overrides.pop(get_db, None)


@pytest.fixture
def ten_days_on(monkeypatch: pytest.MonkeyPatch) -> Iterator[datetime]:
    """Move the filters' clock ten days ahead of the database's.

    Rows written in the test are then ten days old as far as the filter is
    concerned, without backdating ``updated_at`` (a trigger owns it).
    """

    later = datetime.now(UTC) + timedelta(days=10)
    monkeypatch.setattr(list_filters, "_utcnow", lambda: later)
    yield later


async def _chat_ids(client: AsyncClient, user: User, **params: str) -> set[str]:
    resp = await client.get("/api/v1/chats", params=params, headers=_bearer(user))
    assert resp.status_code == 200, resp.text
    return {item["id"] for item in resp.json()["items"]}


async def _project_ids(client: AsyncClient, user: User, **params: str) -> set[str]:
    resp = await client.get("/api/v1/projects", params=params, headers=_bearer(user))
    assert resp.status_code == 200, resp.text
    return {item["id"] for item in resp.json()}


# ---------------------------------------------------------------------------
# GET /chats — Skill
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_skill_filter_matches_skills_applied_on_messages(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    me = await _mk_user(db_session)
    used = await _mk_chat(db_session, me, applied=[SKILL, "msa-review-saas"])
    other_skill = await _mk_chat(db_session, me, applied=["msa-review-saas"])
    # Sticky on the chat but never applied by a message: not "used".
    sticky_only = await _mk_chat(db_session, me, sticky=[SKILL])
    no_messages = await _mk_chat(db_session, me)

    everything = await _chat_ids(client, me)
    assert everything == {str(c.id) for c in (used, other_skill, sticky_only, no_messages)}
    assert await _chat_ids(client, me, skill=SKILL) == {str(used.id)}
    assert await _chat_ids(client, me, skill="no-such-skill") == set()


# ---------------------------------------------------------------------------
# GET /chats — Updated
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_updated_filter_counts_chat_changes_and_new_messages(
    client: AsyncClient, db_session: AsyncSession, ten_days_on: datetime
) -> None:
    me = await _mk_user(db_session)
    quiet = await _mk_chat(db_session, me)  # last touched ten days "ago"
    # The chat row is ten days old, but a message landed an hour ago.
    messaged = await _mk_chat(db_session, me, message_at=ten_days_on - timedelta(hours=1))

    assert await _chat_ids(client, me, updated_within="1d") == {str(messaged.id)}
    assert await _chat_ids(client, me, updated_within="7d") == {str(messaged.id)}
    assert await _chat_ids(client, me, updated_within="30d") == {str(quiet.id), str(messaged.id)}


@pytest.mark.asyncio
async def test_chat_filters_combine_with_and(
    client: AsyncClient, db_session: AsyncSession, ten_days_on: datetime
) -> None:
    me = await _mk_user(db_session)
    recent_used = await _mk_chat(
        db_session, me, applied=[SKILL], message_at=ten_days_on - timedelta(hours=1)
    )
    await _mk_chat(db_session, me, applied=[SKILL])  # used, but ten days ago
    await _mk_chat(db_session, me, message_at=ten_days_on - timedelta(hours=1))  # recent, unused

    assert await _chat_ids(client, me, skill=SKILL, updated_within="7d") == {str(recent_used.id)}


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "params",
    [
        {"updated_within": "2d"},
        {"updated_within": "week"},
        {"updated_within": ""},
        {"skill": ""},
        {"skill": "x" * 201},
    ],
)
async def test_chat_filter_rejects_invalid_values_with_422(
    client: AsyncClient, db_session: AsyncSession, params: dict[str, str]
) -> None:
    me = await _mk_user(db_session)
    resp = await client.get("/api/v1/chats", params=params, headers=_bearer(me))
    assert resp.status_code == 422, resp.text


# ---------------------------------------------------------------------------
# GET /chats — no filter value reaches a row the caller cannot list
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_chat_filters_never_reach_another_users_rows(
    client: AsyncClient, db_session: AsyncSession, ten_days_on: datetime
) -> None:
    me = await _mk_user(db_session)
    stranger = await _mk_user(db_session)
    recent = ten_days_on - timedelta(hours=1)

    mine = await _mk_chat(db_session, me, applied=[SKILL], message_at=recent)
    # Every foreign row matches every filter value we try.
    loose = await _mk_chat(db_session, stranger, applied=[SKILL], message_at=recent)
    their_matter = await _mk_project(db_session, stranger)
    in_their_matter = await _mk_chat(
        db_session, stranger, project=their_matter, applied=[SKILL], message_at=recent
    )
    # A firm-wide matter I am screened off.
    screened = await _mk_project(db_session, stranger, share_scope="org")
    await _grant(db_session, screened, me, "blocked")
    in_screened = await _mk_chat(
        db_session, stranger, project=screened, applied=[SKILL], message_at=recent
    )
    # Archived twins of each, so the ``archived=true`` sweep has foreign rows
    # it could wrongly return, and an archived chat of mine it must return.
    archived_now = datetime.now(UTC)
    archived_foreign = []
    for project in (None, their_matter, screened):
        chat = await _mk_chat(
            db_session, stranger, project=project, applied=[SKILL], message_at=recent
        )
        chat.archived_at = archived_now
        archived_foreign.append(chat)
    my_archived = await _mk_chat(db_session, me, applied=[SKILL], message_at=recent)
    my_archived.archived_at = archived_now
    await db_session.flush()
    foreign = {str(c.id) for c in (loose, in_their_matter, in_screened, *archived_foreign)}

    cases: list[dict[str, str]] = [{}, {"skill": SKILL}]
    cases += [{"updated_within": w} for w in UPDATED_WITHIN_VALUES]
    cases += [{"skill": SKILL, "updated_within": w} for w in UPDATED_WITHIN_VALUES]
    for params in cases:
        for archived in ("true", "false"):
            seen = await _chat_ids(client, me, archived=archived, **params)
            assert not seen & foreign, (params, archived)
        assert str(mine.id) in await _chat_ids(client, me, **params), params
        assert str(my_archived.id) in await _chat_ids(client, me, archived="true", **params), params
        for project in (their_matter, screened):
            seen = await _chat_ids(
                client, me, project_id=str(project.id), archived="true", **params
            )
            assert seen == set(), (params, project.share_scope, "archived")
        # Asking for the foreign matters by id does not open them either.
        for project in (their_matter, screened):
            seen = await _chat_ids(client, me, project_id=str(project.id), **params)
            assert seen == set(), (params, project.share_scope)


async def _all_pages(client: AsyncClient, user: User, **params: str) -> list[str]:
    """Walk every page at ``limit=2``; return ids in the order served."""

    ids: list[str] = []
    cursor: str | None = None
    for _ in range(50):
        page_params = dict(params, limit="2")
        if cursor is not None:
            page_params["cursor"] = cursor
        resp = await client.get("/api/v1/chats", params=page_params, headers=_bearer(user))
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert len(body["items"]) <= 2
        ids += [item["id"] for item in body["items"]]
        cursor = body["next_cursor"]
        if cursor is None:
            return ids
    raise AssertionError("pagination did not end")


@pytest.mark.asyncio
async def test_filters_paginate_without_duplicates_or_gaps(
    client: AsyncClient, db_session: AsyncSession, ten_days_on: datetime
) -> None:
    me = await _mk_user(db_session)
    recent = ten_days_on - timedelta(hours=1)
    recent_used: set[str] = set()
    old_used: set[str] = set()
    for i in range(5):
        # Several messages per chat, more than one applying the skill, so a
        # join instead of EXISTS would repeat the chat.
        chat = await _mk_chat(db_session, me, applied=[SKILL], message_at=recent if i < 3 else None)
        db_session.add_all(
            [
                Message(chat_id=chat.id, role="user", content="again", applied_skills=[SKILL]),
                Message(chat_id=chat.id, role="assistant", content="plain"),
            ]
        )
        (recent_used if i < 3 else old_used).add(str(chat.id))
    for _ in range(3):  # recent but never used the skill
        await _mk_chat(db_session, me, applied=["other"], message_at=recent)
    await db_session.flush()
    # The extra messages above take the database's now(): ten days "ago".

    by_skill = await _all_pages(client, me, skill=SKILL)
    assert len(by_skill) == len(set(by_skill))
    assert set(by_skill) == recent_used | old_used

    both = await _all_pages(client, me, skill=SKILL, updated_within="7d")
    assert len(both) == len(set(both))
    assert set(both) == recent_used


@pytest.mark.asyncio
async def test_filters_on_a_shared_matter_narrow_its_threads(
    client: AsyncClient, db_session: AsyncSession, ten_days_on: datetime
) -> None:
    """``project_id`` of a matter I can read but do not own lists every
    author's threads; each filter narrows that set and nothing more."""

    me = await _mk_user(db_session)
    colleague = await _mk_user(db_session)
    shared = await _mk_project(db_session, colleague, share_scope="members")
    await _grant(db_session, shared, me, "reader")
    recent = ten_days_on - timedelta(hours=1)
    used_recent = await _mk_chat(
        db_session, colleague, project=shared, applied=[SKILL], message_at=recent
    )
    used_old = await _mk_chat(db_session, colleague, project=shared, applied=[SKILL])
    unused_recent = await _mk_chat(db_session, colleague, project=shared, message_at=recent)
    # The colleague's chat outside the matter never shows.
    await _mk_chat(db_session, colleague, applied=[SKILL], message_at=recent)
    pid = str(shared.id)

    assert await _chat_ids(client, me, project_id=pid) == {
        str(used_recent.id),
        str(used_old.id),
        str(unused_recent.id),
    }
    assert await _chat_ids(client, me, project_id=pid, skill=SKILL) == {
        str(used_recent.id),
        str(used_old.id),
    }
    for window in UPDATED_WITHIN_VALUES:
        expected = {str(used_recent.id), str(unused_recent.id)}
        if window in ("30d", "90d", "365d"):
            expected.add(str(used_old.id))
        assert await _chat_ids(client, me, project_id=pid, updated_within=window) == expected
    assert await _chat_ids(client, me, project_id=pid, skill=SKILL, updated_within="7d") == {
        str(used_recent.id)
    }


@pytest.mark.asyncio
async def test_admin_off_the_roster_sees_nothing_through_any_filter(
    client: AsyncClient, db_session: AsyncSession, ten_days_on: datetime
) -> None:
    admin = User(
        email=f"admin-{uuid.uuid4().hex[:10]}@example.com",
        display_name="Admin",
        hashed_password=hash_password("s3cr3t-battery-staple"),
        is_admin=True,
        role="admin",
        mfa_enabled=False,
        must_change_password=False,
    )
    db_session.add(admin)
    stranger = await _mk_user(db_session)
    await db_session.flush()
    recent = ten_days_on - timedelta(hours=1)
    matter = await _mk_project(db_session, stranger, share_scope="members", privileged=True)
    chat = await _mk_chat(db_session, stranger, project=matter, applied=[SKILL], message_at=recent)

    chat_cases: list[dict[str, str]] = [{}, {"skill": SKILL}]
    chat_cases += [{"updated_within": w} for w in UPDATED_WITHIN_VALUES]
    for params in chat_cases:
        for archived in ("true", "false"):
            assert str(chat.id) not in await _chat_ids(client, admin, archived=archived, **params)
            assert (
                await _chat_ids(
                    client, admin, project_id=str(matter.id), archived=archived, **params
                )
                == set()
            )
    matter_cases: list[dict[str, str]] = [
        {},
        {"share_scope": "members"},
        {"privileged": "true"},
        {"updated_within": "30d"},
        {"share_scope": "members", "privileged": "true", "updated_within": "365d"},
    ]
    for params in matter_cases:
        assert str(matter.id) not in await _project_ids(client, admin, **params)


# ---------------------------------------------------------------------------
# GET /projects — Access, Privileged, Updated
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_share_scope_and_privileged_filters_narrow_the_matter_list(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    me = await _mk_user(db_session)
    colleague = await _mk_user(db_session)
    personal = await _mk_project(db_session, me)
    members = await _mk_project(db_session, me, share_scope="members", privileged=True)
    firm_wide = await _mk_project(db_session, colleague, share_scope="org")
    shared_with_me = await _mk_project(db_session, colleague, share_scope="members")
    await _grant(db_session, shared_with_me, me, "reader")

    assert await _project_ids(client, me) == {
        str(p.id) for p in (personal, members, firm_wide, shared_with_me)
    }
    assert await _project_ids(client, me, share_scope="personal") == {str(personal.id)}
    assert await _project_ids(client, me, share_scope="members") == {
        str(members.id),
        str(shared_with_me.id),
    }
    assert await _project_ids(client, me, share_scope="org") == {str(firm_wide.id)}
    assert await _project_ids(client, me, privileged="true") == {str(members.id)}
    assert await _project_ids(client, me, privileged="false") == {
        str(p.id) for p in (personal, firm_wide, shared_with_me)
    }
    assert await _project_ids(client, me, share_scope="members", privileged="true") == {
        str(members.id)
    }


@pytest.mark.asyncio
async def test_updated_filter_on_matters(
    client: AsyncClient, db_session: AsyncSession, ten_days_on: datetime
) -> None:
    me = await _mk_user(db_session)
    matter = await _mk_project(db_session, me)

    assert await _project_ids(client, me, updated_within="7d") == set()
    assert await _project_ids(client, me, updated_within="30d") == {str(matter.id)}


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "params",
    [
        {"share_scope": "public"},
        {"share_scope": "ORG"},
        {"privileged": "maybe"},
        {"updated_within": "1w"},
        {"updated_within": "2026-12-01"},
    ],
)
async def test_matter_filter_rejects_invalid_values_with_422(
    client: AsyncClient, db_session: AsyncSession, params: dict[str, str]
) -> None:
    me = await _mk_user(db_session)
    resp = await client.get("/api/v1/projects", params=params, headers=_bearer(me))
    assert resp.status_code == 422, resp.text


@pytest.mark.asyncio
async def test_matter_filters_never_reach_matters_the_caller_cannot_read(
    client: AsyncClient, db_session: AsyncSession, ten_days_on: datetime
) -> None:
    me = await _mk_user(db_session)
    stranger = await _mk_user(db_session)
    # Give each archive branch positive and negative controls with identical
    # filter values. An empty response must not pass the visibility sweep.
    visible: dict[tuple[str, str, str], str] = {}
    hidden: set[str] = set()
    for archived in ("true", "false"):
        for scope in ("personal", "members", "org"):
            for priv in (False, True):
                mine = await _mk_project(db_session, me, share_scope=scope, privileged=priv)
                other = await _mk_project(db_session, stranger, share_scope=scope, privileged=priv)
                if scope == "org":
                    await _grant(db_session, other, me, "blocked")
                if archived == "true":
                    mine.archived_at = other.archived_at = datetime.now(UTC)
                visible[archived, scope, str(priv).lower()] = str(mine.id)
                hidden.add(str(other.id))
    await db_session.flush()

    cases: list[dict[str, str]] = [{}]
    cases += [{"share_scope": s} for s in ("personal", "members", "org")]
    cases += [{"privileged": p} for p in ("true", "false")]
    cases += [{"updated_within": w} for w in UPDATED_WITHIN_VALUES]
    cases += [
        {"share_scope": s, "privileged": p, "updated_within": "30d"}
        for s in ("personal", "members", "org")
        for p in ("true", "false")
    ]
    for params in cases:
        for archived in ("true", "false"):
            seen = await _project_ids(client, me, archived=archived, **params)
            assert not seen & hidden, (params, archived)
            # The fixture clock is ten days ahead of every row.
            expected = {
                project_id
                for (state, scope, priv), project_id in visible.items()
                if state == archived
                and params.get("share_scope", scope) == scope
                and params.get("privileged", priv) == priv
                and params.get("updated_within") not in {"1d", "7d"}
            }
            assert seen == expected, (params, archived)
