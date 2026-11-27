"""The agent endpoints: save from text, list, read one, download a version.

Each test runs against the real database in a rolled-back transaction.
Rows the endpoints never create (a built-in agent, retired and deleted
agents, a deleted version) are written directly, as later work will write
them.
"""

from __future__ import annotations

import hashlib
import json
import uuid
from collections.abc import AsyncIterator, Callable
from typing import Any

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.agents import fingerprint_agent_text
from app.agents.store import _HEAD_CHARS
from app.db.session import get_db
from app.main import app
from app.models import AuditLog, User
from app.models.agent import Agent, AgentVersion
from app.security import create_access_token, hash_password

pytestmark = pytest.mark.integration


def agent_file(name: str = "drafter", *, body: str = "Draft carefully.", extra: str = "") -> str:
    return (
        "---\n"
        "schema: 1\n"
        f"name: {name}\n"
        f"title: {name.title()} agent\n"
        f"description: Helps with {name}.\n"
        f"{extra}"
        "knowledge: none\n"
        "tools: chat\n"
        "---\n"
        f"{body}\n"
    )


BUILTIN_TEXT = (
    "---\nschema: 1\nversion: {n}\nname: lq-ai\ntitle: LQ.AI\n"
    "description: The main agent.\nknowledge: none\ntools: chat\n---\n"
)


def _override_get_db(db_session: AsyncSession) -> Callable[[], AsyncIterator[AsyncSession]]:
    async def _override() -> AsyncIterator[AsyncSession]:
        yield db_session

    return _override


async def _make_user(db_session: AsyncSession, label: str) -> User:
    user = User(
        email=f"agents-{label}-{uuid.uuid4().hex[:8]}@example.com",
        display_name=f"Agents {label}",
        hashed_password=hash_password("correct-horse-battery-staple"),
        is_admin=False,
        mfa_enabled=False,
        must_change_password=False,
    )
    db_session.add(user)
    await db_session.flush()
    return user


def _bearer(user: User) -> dict[str, str]:
    return {
        "Authorization": f"Bearer {create_access_token(user.id, user.email, is_admin=user.is_admin)}"
    }


@pytest_asyncio.fixture
async def user_a(db_session: AsyncSession) -> User:
    return await _make_user(db_session, "a")


@pytest_asyncio.fixture
async def user_b(db_session: AsyncSession) -> User:
    return await _make_user(db_session, "b")


@pytest_asyncio.fixture
async def client(db_session: AsyncSession) -> AsyncIterator[AsyncClient]:
    app.dependency_overrides[get_db] = _override_get_db(db_session)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        yield ac
    app.dependency_overrides.pop(get_db, None)


async def _builtin(db_session: AsyncSession, versions: int = 1) -> Agent:
    agent = Agent(owner_id=None, name="lq-ai", is_builtin=True)
    db_session.add(agent)
    await db_session.flush()
    for n in range(1, versions + 1):
        body = BUILTIN_TEXT.format(n=n)
        db_session.add(
            AgentVersion(
                agent_id=agent.id, version=n, text=body, fingerprint=fingerprint_agent_text(body)
            )
        )
    await db_session.flush()
    return agent


async def _save(client: AsyncClient, user: User, body: str) -> dict[str, Any]:
    response = await client.post("/api/v1/agents", json={"text": body}, headers=_bearer(user))
    assert response.status_code in (200, 201), response.text
    result: dict[str, Any] = response.json()
    return result


# --- Save ---------------------------------------------------------------------


async def test_save_makes_an_agent_with_version_one_and_an_audit_row(
    client: AsyncClient, db_session: AsyncSession, user_a: User
) -> None:
    body = agent_file()
    response = await client.post("/api/v1/agents", json={"text": body}, headers=_bearer(user_a))
    assert response.status_code == 201, response.text
    result = response.json()
    assert result["created"] is True
    assert result["notices"] == []
    assert result["agent"]["name"] == "drafter"
    assert result["agent"]["is_default"] is False
    assert result["agent"]["state"] == "active"
    version = result["version"]
    assert version["version"] == 1
    assert version["text"] == body
    assert version["fingerprint"] == fingerprint_agent_text(body)
    assert version["title"] == "Drafter agent"
    assert version["description"] == "Helps with drafter."

    row = await db_session.get(Agent, uuid.UUID(result["agent"]["id"]))
    assert row is not None and row.owner_id == user_a.id

    audit = (
        await db_session.execute(select(AuditLog).where(AuditLog.action == "agent.version_saved"))
    ).scalar_one()
    assert audit.user_id == user_a.id
    assert audit.resource_type == "agent"
    assert audit.resource_id == result["agent"]["id"]
    assert audit.details == {
        "name": "drafter",
        "version": 1,
        "fingerprint": fingerprint_agent_text(body),
        "new_agent": True,
    }


async def test_saving_changed_text_under_the_same_name_makes_the_next_version(
    client: AsyncClient, db_session: AsyncSession, user_a: User
) -> None:
    first = await _save(client, user_a, agent_file(body="One."))
    second = await _save(client, user_a, agent_file(body="Two."))
    assert second["created"] is True
    assert second["agent"]["id"] == first["agent"]["id"]
    assert second["version"]["version"] == 2
    count = await db_session.scalar(select(func.count()).select_from(AgentVersion))
    assert count == 2


async def test_saving_the_newest_text_again_saves_nothing(
    client: AsyncClient, db_session: AsyncSession, user_a: User
) -> None:
    await _save(client, user_a, agent_file(body="One."))
    response = await client.post(
        "/api/v1/agents", json={"text": agent_file(body="One.")}, headers=_bearer(user_a)
    )
    assert response.status_code == 200
    assert response.json()["created"] is False
    assert response.json()["version"]["version"] == 1
    assert await db_session.scalar(select(func.count()).select_from(AgentVersion)) == 1
    audits = await db_session.scalar(
        select(func.count()).select_from(AuditLog).where(AuditLog.action == "agent.version_saved")
    )
    assert audits == 1


async def test_going_back_to_an_earlier_text_is_a_new_version(
    client: AsyncClient, user_a: User
) -> None:
    await _save(client, user_a, agent_file(body="One."))
    await _save(client, user_a, agent_file(body="Two."))
    third = await _save(client, user_a, agent_file(body="One."))
    assert third["created"] is True
    assert third["version"]["version"] == 3


async def test_a_pasted_version_line_is_ignored_with_a_notice(
    client: AsyncClient, user_a: User
) -> None:
    result = await _save(client, user_a, agent_file(extra="version: 7\n"))
    assert result["version"]["version"] == 1
    assert "version: 7" not in result["version"]["text"]
    assert [n["field"] for n in result["notices"]] == ["version"]


async def test_a_refused_file_answers_400_with_every_problem_and_saves_nothing(
    client: AsyncClient, db_session: AsyncSession, user_a: User
) -> None:
    response = await client.post(
        "/api/v1/agents",
        json={"text": "---\nschema: 1\nname: Bad Name\n---\n"},
        headers=_bearer(user_a),
    )
    assert response.status_code == 400
    detail = response.json()["detail"]
    assert detail["code"] == "validation_error"
    fields = {p["field"] for p in detail["details"]["problems"]}
    assert {"name", "description", "tools"} <= fields
    assert await db_session.scalar(select(func.count()).select_from(Agent)) == 0


async def test_a_retired_agents_name_is_refused(
    client: AsyncClient, db_session: AsyncSession, user_a: User
) -> None:
    saved = await _save(client, user_a, agent_file())
    agent_id = uuid.UUID(saved["agent"]["id"])
    await db_session.execute(
        text("UPDATE agents SET state = 'retired' WHERE id = :a"), {"a": agent_id}
    )
    response = await client.post(
        "/api/v1/agents", json={"text": agent_file(body="New.")}, headers=_bearer(user_a)
    )
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "agent_retired"
    assert await db_session.scalar(select(func.count()).select_from(AgentVersion)) == 1


async def test_a_deleted_agents_name_makes_a_new_agent(
    client: AsyncClient, db_session: AsyncSession, user_a: User
) -> None:
    saved = await _save(client, user_a, agent_file())
    old_id = uuid.UUID(saved["agent"]["id"])
    await db_session.execute(
        text("UPDATE agent_versions SET state = 'deleted', text = NULL WHERE agent_id = :a"),
        {"a": old_id},
    )
    await db_session.execute(
        text("UPDATE agents SET state = 'deleted' WHERE id = :a"), {"a": old_id}
    )
    again = await _save(client, user_a, agent_file())
    assert again["created"] is True
    assert again["agent"]["id"] != str(old_id)
    assert again["version"]["version"] == 1


async def test_two_users_may_each_have_an_agent_of_the_same_name(
    client: AsyncClient, user_a: User, user_b: User
) -> None:
    a = await _save(client, user_a, agent_file())
    b = await _save(client, user_b, agent_file())
    assert a["agent"]["id"] != b["agent"]["id"]
    assert b["version"]["version"] == 1


async def test_a_second_user_cannot_add_a_version_to_the_first_users_agent(
    client: AsyncClient, db_session: AsyncSession, user_a: User, user_b: User
) -> None:
    a = await _save(client, user_a, agent_file(body="Mine."))
    await _save(client, user_b, agent_file(body="Theirs."))
    versions = (
        await db_session.execute(
            select(AgentVersion.version).where(AgentVersion.agent_id == uuid.UUID(a["agent"]["id"]))
        )
    ).scalars()
    assert list(versions) == [1]


async def _refused_as_reserved(client: AsyncClient, user: User, body: str) -> None:
    response = await client.post("/api/v1/agents", json={"text": body}, headers=_bearer(user))
    assert response.status_code == 409, response.text
    assert response.json()["detail"]["code"] == "agent_name_reserved"


async def test_the_default_agents_name_is_refused_with_a_built_in_row(
    client: AsyncClient, db_session: AsyncSession, user_a: User
) -> None:
    builtin = await _builtin(db_session)
    await _refused_as_reserved(client, user_a, BUILTIN_TEXT.format(n=1) + "Mine now.\n")
    versions = (
        await db_session.execute(
            select(AgentVersion.version).where(AgentVersion.agent_id == builtin.id)
        )
    ).scalars()
    assert list(versions) == [1]
    assert await db_session.scalar(select(func.count()).select_from(Agent)) == 1


async def test_the_default_agents_name_is_refused_before_any_built_in_row_exists(
    client: AsyncClient, db_session: AsyncSession, user_a: User
) -> None:
    await _refused_as_reserved(client, user_a, agent_file("lq-ai"))
    assert await db_session.scalar(select(func.count()).select_from(Agent)) == 0


async def test_any_stored_built_in_agents_name_is_refused(
    client: AsyncClient, db_session: AsyncSession, user_a: User
) -> None:
    db_session.add(Agent(owner_id=None, name="house-reviewer", is_builtin=True))
    await db_session.flush()
    await _refused_as_reserved(client, user_a, agent_file("house-reviewer"))


async def test_resaving_a_deleted_newest_versions_text_saves_a_new_version(
    client: AsyncClient, db_session: AsyncSession, user_a: User
) -> None:
    saved = await _save(client, user_a, agent_file(body="One."))
    await _save(client, user_a, agent_file(body="Two."))
    agent_id = uuid.UUID(saved["agent"]["id"])
    await db_session.execute(
        text(
            "UPDATE agent_versions SET state = 'deleted', text = NULL "
            "WHERE agent_id = :a AND version = 2"
        ),
        {"a": agent_id},
    )
    again = await client.post(
        "/api/v1/agents", json={"text": agent_file(body="Two.")}, headers=_bearer(user_a)
    )
    assert again.status_code == 201
    assert again.json()["created"] is True
    assert again.json()["version"]["version"] == 3
    assert again.json()["version"]["text"] == agent_file(body="Two.")


async def test_a_save_moves_the_agents_updated_at(
    client: AsyncClient, db_session: AsyncSession, user_a: User
) -> None:
    # Written with an old time; an INSERT does not run the updated_at trigger.
    agent_id = await db_session.scalar(
        text(
            "INSERT INTO agents (owner_id, name, created_at, updated_at) "
            "VALUES (:o, 'drafter', now() - interval '1 day', now() - interval '1 day') "
            "RETURNING id"
        ),
        {"o": user_a.id},
    )
    result = await _save(client, user_a, agent_file())
    assert result["agent"]["id"] == str(agent_id)
    moved = await db_session.scalar(
        text("SELECT updated_at > now() - interval '1 hour' FROM agents WHERE id = :a"),
        {"a": agent_id},
    )
    assert moved is True


async def test_a_text_longer_than_any_agent_file_is_refused_before_it_is_read(
    client: AsyncClient,
    db_session: AsyncSession,
    user_a: User,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.agents import store
    from app.agents.file_format import MAX_FILE_BYTES

    def not_read(*args: object, **kwargs: object) -> None:
        raise AssertionError("the file was read")

    monkeypatch.setattr(store, "validate_agent_file", not_read)
    too_long = agent_file(body="x" * MAX_FILE_BYTES)
    response = await client.post("/api/v1/agents", json={"text": too_long}, headers=_bearer(user_a))
    assert response.status_code == 413
    detail = response.json()["detail"]
    assert detail["code"] == "payload_too_large"
    assert detail["details"]["limit_characters"] == MAX_FILE_BYTES
    assert await db_session.scalar(select(func.count()).select_from(Agent)) == 0


async def test_the_cap_refuses_one_character_past_the_limit_and_no_fewer(
    client: AsyncClient, user_a: User
) -> None:
    from app.agents.file_format import MAX_FILE_BYTES

    start = agent_file(body="")
    at_limit = start + "x" * (MAX_FILE_BYTES - len(start))
    assert len(at_limit) == MAX_FILE_BYTES
    response = await client.post("/api/v1/agents", json={"text": at_limit}, headers=_bearer(user_a))
    assert response.status_code != 413  # the format then rules on it
    over = await client.post(
        "/api/v1/agents", json={"text": at_limit + "x"}, headers=_bearer(user_a)
    )
    assert over.status_code == 413


async def test_a_lone_surrogate_in_the_text_is_a_clean_refusal(
    client: AsyncClient, db_session: AsyncSession, user_a: User
) -> None:
    body = json.dumps({"text": agent_file()}).replace(
        "Draft carefully.", "Draft \\ud800 carefully."
    )
    response = await client.post(
        "/api/v1/agents",
        content=body.encode("ascii"),
        headers={**_bearer(user_a), "Content-Type": "application/json"},
    )
    assert response.status_code == 400, response.text
    detail = response.json()["detail"]
    assert detail["code"] == "validation_error"
    assert [p["field"] for p in detail["details"]["problems"]] == ["file"]
    assert await db_session.scalar(select(func.count()).select_from(Agent)) == 0


def _padded_delimiter_file() -> str:
    """A file the format accepts whose opening line is "---" and 200 spaces,
    with a front matter near the 16 KiB limit: its closing line falls past
    the start of the text that the agent read takes."""
    comments = "".join(f"# note {i:04d} " + "x" * 60 + "\n" for i in range(222))
    return (
        "---" + " " * 200 + "\n"
        "schema: 1\nname: padded\n" + comments + "title: Padded agent\n"
        "description: Has a long front matter.\nknowledge: none\ntools: chat\n---\nBody.\n"
    )


async def test_a_padded_delimiter_line_still_gives_the_files_title(
    client: AsyncClient, user_a: User
) -> None:
    body = _padded_delimiter_file()
    # The closing line lies past the start of the text the agent read takes.
    assert body.index("\n---\n") > _HEAD_CHARS
    saved = await _save(client, user_a, body)
    agent_id = saved["agent"]["id"]
    detail = (await client.get(f"/api/v1/agents/{agent_id}", headers=_bearer(user_a))).json()
    assert detail["versions"][0]["title"] == "Padded agent"
    assert detail["versions"][0]["description"] == "Has a long front matter."


async def test_the_agent_read_and_the_version_read_agree_on_every_version(
    client: AsyncClient, db_session: AsyncSession, user_a: User
) -> None:
    saved = await _save(client, user_a, agent_file("padded", body="One."))
    await _save(client, user_a, _padded_delimiter_file())
    await _save(
        client, user_a, agent_file("padded", body="Three.").replace("title: Padded agent\n", "")
    )
    agent_id = saved["agent"]["id"]
    # A text written directly, with CRLF line endings, as a later writer might.
    crlf = agent_file("padded", body="Four.").replace("\n", "\r\n")
    await db_session.execute(
        text(
            "INSERT INTO agent_versions (agent_id, version, text, fingerprint) "
            "VALUES (:a, 4, :t, :f)"
        ),
        {"a": uuid.UUID(agent_id), "t": crlf, "f": fingerprint_agent_text(crlf)},
    )
    detail = (await client.get(f"/api/v1/agents/{agent_id}", headers=_bearer(user_a))).json()
    assert [v["version"] for v in detail["versions"]] == [4, 3, 2, 1]
    for summary in detail["versions"]:
        one = (
            await client.get(
                f"/api/v1/agents/{agent_id}/versions/{summary['version']}", headers=_bearer(user_a)
            )
        ).json()
        assert (summary["title"], summary["description"]) == (one["title"], one["description"])
    assert detail["versions"][0]["title"] == "Padded agent"
    assert detail["versions"][0]["description"] == "Helps with padded."


def _cut_file(head_fields: str, tail: str, *, dashes_at: int) -> str:
    """A file whose first "---" in ``tail`` starts at index ``dashes_at``.

    The opening line is padded, then ``head_fields``, then comment filler,
    then ``tail``, which carries the rest of the front matter and the body.
    """
    opening = "---" + " " * 200 + "\n" + "schema: 1\nname: cut\n" + head_fields
    lead = tail[: tail.index("---")]
    room = dashes_at - len(opening) - len(lead)
    filler = []
    while room > 0:
        n = min(room, 70)
        if room - n == 1:  # leave no remainder shorter than "#\n"
            n -= 1
        filler.append("#" + "x" * (n - 2) + "\n")
        room -= n
    text = opening + "".join(filler) + tail
    assert text.index("---", 10) == dashes_at
    return text


_QUOTED_TAIL = 'description: "first\n---x second"\ntitle: Real title\n'
_FIELDS_TAIL = "knowledge: none\ntools: chat\n---\nBody.\n"

# (case, file, where the head ends, the description the file holds)
_CUT_CASES = [
    (
        "double-quoted, cut after ---",
        _cut_file("", _QUOTED_TAIL + _FIELDS_TAIL, dashes_at=_HEAD_CHARS - 3),
        "\n---",
        "first ---x second",
    ),
    (
        "single-quoted, cut after ---",
        _cut_file("", _QUOTED_TAIL.replace('"', "'") + _FIELDS_TAIL, dashes_at=_HEAD_CHARS - 3),
        "\n---",
        "first ---x second",
    ),
    (
        "cut after -",
        _cut_file("", _QUOTED_TAIL + _FIELDS_TAIL, dashes_at=_HEAD_CHARS - 1),
        "\n-",
        "first ---x second",
    ),
    (
        "cut after --",
        _cut_file("", _QUOTED_TAIL + _FIELDS_TAIL, dashes_at=_HEAD_CHARS - 2),
        "\n--",
        "first ---x second",
    ),
    (
        "cut after ---x",
        _cut_file("", _QUOTED_TAIL + _FIELDS_TAIL, dashes_at=_HEAD_CHARS - 4),
        "\n---x",
        "first ---x second",
    ),
    (
        "cut at the end of the real closing line",
        _cut_file(
            "title: Real title\ndescription: Closed here.\nknowledge: none\ntools: chat\n",
            "---\nBody.\n",
            dashes_at=_HEAD_CHARS - 3,
        ),
        "\n---",
        "Closed here.",
    ),
]


@pytest.mark.parametrize(
    ("case", "body", "head_ends", "description"), _CUT_CASES, ids=[c[0] for c in _CUT_CASES]
)
async def test_a_cut_through_a_line_of_dashes_still_gives_the_files_title(
    client: AsyncClient, user_a: User, case: str, body: str, head_ends: str, description: str
) -> None:
    saved = await _save(client, user_a, body)
    assert saved["version"]["text"][:_HEAD_CHARS].endswith(head_ends), case
    agent_id = saved["agent"]["id"]
    detail = (await client.get(f"/api/v1/agents/{agent_id}", headers=_bearer(user_a))).json()
    one = (
        await client.get(f"/api/v1/agents/{agent_id}/versions/1", headers=_bearer(user_a))
    ).json()
    assert (one["title"], one["description"]) == ("Real title", description)
    assert (detail["versions"][0]["title"], detail["versions"][0]["description"]) == (
        "Real title",
        description,
    )


async def test_a_version_number_past_the_column_is_422(client: AsyncClient, user_a: User) -> None:
    saved = await _save(client, user_a, agent_file())
    agent_id = saved["agent"]["id"]
    for path in ("/versions/2147483648", "/versions/2147483648/content"):
        response = await client.get(f"/api/v1/agents/{agent_id}{path}", headers=_bearer(user_a))
        assert response.status_code == 422, path
    for path in ("/versions/2147483647", "/versions/2147483647/content"):
        response = await client.get(f"/api/v1/agents/{agent_id}{path}", headers=_bearer(user_a))
        assert response.status_code == 404, path


# --- List ---------------------------------------------------------------------


async def test_the_list_puts_the_default_agent_first_with_its_newest_active_version(
    client: AsyncClient, db_session: AsyncSession, user_a: User
) -> None:
    builtin = await _builtin(db_session, versions=3)
    await db_session.execute(
        text("UPDATE agent_versions SET state = 'withdrawn' WHERE agent_id = :a AND version = 3"),
        {"a": builtin.id},
    )
    # One test transaction gives every save the same now(), so these two are
    # written with their own times; the built-in is the oldest of all.
    for name, hours_ago in (("older", 2), ("newer", 1)):
        await db_session.execute(
            text(
                "INSERT INTO agents (owner_id, name, created_at, updated_at) "
                "VALUES (:o, :n, now() - make_interval(hours => :h), "
                "now() - make_interval(hours => :h))"
            ),
            {"o": user_a.id, "n": name, "h": hours_ago},
        )
    await db_session.execute(
        text("UPDATE agents SET name = name WHERE is_builtin")  # touch: now()
    )

    response = await client.get("/api/v1/agents", headers=_bearer(user_a))
    assert response.status_code == 200
    entries = response.json()
    assert [e["name"] for e in entries] == ["lq-ai", "newer", "older"]
    default = entries[0]
    assert default["is_default"] is True and default["is_builtin"] is True
    assert default["newest_version"]["version"] == 2
    assert default["newest_version"]["title"] == "LQ.AI"
    assert default["newest_version"]["description"] == "The main agent."
    assert "text" not in default["newest_version"]
    assert [e["is_default"] for e in entries[1:]] == [False, False]


async def test_the_list_with_no_built_in_row_holds_only_the_users_agents(
    client: AsyncClient, user_a: User
) -> None:
    assert (await client.get("/api/v1/agents", headers=_bearer(user_a))).json() == []
    await _save(client, user_a, agent_file())
    entries = (await client.get("/api/v1/agents", headers=_bearer(user_a))).json()
    assert [e["name"] for e in entries] == ["drafter"]


async def test_the_list_leaves_out_retired_and_deleted_agents(
    client: AsyncClient, db_session: AsyncSession, user_a: User
) -> None:
    for name in ("kept", "retired-one", "deleted-one"):
        await _save(client, user_a, agent_file(name))
    await db_session.execute(text("UPDATE agents SET state = 'retired' WHERE name = 'retired-one'"))
    await db_session.execute(
        text(
            "UPDATE agent_versions SET state = 'deleted', text = NULL WHERE agent_id = "
            "(SELECT id FROM agents WHERE name = 'deleted-one')"
        )
    )
    await db_session.execute(text("UPDATE agents SET state = 'deleted' WHERE name = 'deleted-one'"))
    entries = (await client.get("/api/v1/agents", headers=_bearer(user_a))).json()
    assert [e["name"] for e in entries] == ["kept"]


async def test_a_second_user_does_not_see_the_first_users_agents_in_the_list(
    client: AsyncClient, db_session: AsyncSession, user_a: User, user_b: User
) -> None:
    await _builtin(db_session)
    await _save(client, user_a, agent_file("private"))
    entries = (await client.get("/api/v1/agents", headers=_bearer(user_b))).json()
    assert [e["name"] for e in entries] == ["lq-ai"]


# --- Read and download ----------------------------------------------------------


async def test_the_owner_reads_an_agent_with_every_version_newest_first(
    client: AsyncClient, user_a: User
) -> None:
    saved = await _save(client, user_a, agent_file(body="One."))
    await _save(client, user_a, agent_file(body="Two."))
    agent_id = saved["agent"]["id"]
    response = await client.get(f"/api/v1/agents/{agent_id}", headers=_bearer(user_a))
    assert response.status_code == 200
    detail = response.json()
    assert [v["version"] for v in detail["versions"]] == [2, 1]
    assert all("text" not in v for v in detail["versions"])

    one = await client.get(f"/api/v1/agents/{agent_id}/versions/1", headers=_bearer(user_a))
    assert one.status_code == 200
    assert one.json()["text"] == agent_file(body="One.")
    assert one.json()["name"] == "drafter"


async def test_download_returns_the_saved_text_exactly(client: AsyncClient, user_a: User) -> None:
    body = agent_file(body="Line one.\r\nLine two.")
    saved = await _save(client, user_a, body)
    agent_id = saved["agent"]["id"]
    response = await client.get(
        f"/api/v1/agents/{agent_id}/versions/1/content", headers=_bearer(user_a)
    )
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/markdown")
    assert response.headers["content-disposition"] == 'attachment; filename="drafter.md"'
    assert hashlib.sha256(response.content).hexdigest() == saved["version"]["fingerprint"]
    assert b"\r" not in response.content


async def test_every_user_reads_and_downloads_the_default_agent(
    client: AsyncClient, db_session: AsyncSession, user_b: User
) -> None:
    builtin = await _builtin(db_session)
    read = await client.get(f"/api/v1/agents/{builtin.id}", headers=_bearer(user_b))
    assert read.status_code == 200
    assert read.json()["is_default"] is True
    download = await client.get(
        f"/api/v1/agents/{builtin.id}/versions/1/content", headers=_bearer(user_b)
    )
    assert download.status_code == 200
    assert download.text == BUILTIN_TEXT.format(n=1)


async def test_a_second_user_cannot_read_or_download_the_first_users_agent(
    client: AsyncClient, user_a: User, user_b: User
) -> None:
    saved = await _save(client, user_a, agent_file())
    agent_id = saved["agent"]["id"]
    missing = uuid.uuid4()
    for path in (
        f"/api/v1/agents/{agent_id}",
        f"/api/v1/agents/{agent_id}/versions/1",
        f"/api/v1/agents/{agent_id}/versions/1/content",
    ):
        theirs = await client.get(path, headers=_bearer(user_b))
        nobody = await client.get(path.replace(agent_id, str(missing)), headers=_bearer(user_b))
        assert theirs.status_code == 404, path
        assert theirs.json() == nobody.json(), path


async def test_a_missing_version_is_404(client: AsyncClient, user_a: User) -> None:
    saved = await _save(client, user_a, agent_file())
    agent_id = saved["agent"]["id"]
    for path in ("/versions/2", "/versions/2/content"):
        response = await client.get(f"/api/v1/agents/{agent_id}{path}", headers=_bearer(user_a))
        assert response.status_code == 404
    zero = await client.get(f"/api/v1/agents/{agent_id}/versions/0", headers=_bearer(user_a))
    assert zero.status_code == 422


async def test_a_deleted_version_reads_without_text_and_cannot_be_downloaded(
    client: AsyncClient, db_session: AsyncSession, user_a: User
) -> None:
    saved = await _save(client, user_a, agent_file(body="One."))
    await _save(client, user_a, agent_file(body="Two."))
    agent_id = saved["agent"]["id"]
    await db_session.execute(
        text(
            "UPDATE agent_versions SET state = 'deleted', text = NULL "
            "WHERE agent_id = :a AND version = 1"
        ),
        {"a": uuid.UUID(agent_id)},
    )
    read = await client.get(f"/api/v1/agents/{agent_id}/versions/1", headers=_bearer(user_a))
    assert read.status_code == 200
    assert read.json()["state"] == "deleted"
    assert read.json()["text"] is None and read.json()["title"] is None
    download = await client.get(
        f"/api/v1/agents/{agent_id}/versions/1/content", headers=_bearer(user_a)
    )
    assert download.status_code == 404


async def test_the_owner_still_reads_a_retired_agent(
    client: AsyncClient, db_session: AsyncSession, user_a: User
) -> None:
    saved = await _save(client, user_a, agent_file())
    agent_id = saved["agent"]["id"]
    await db_session.execute(
        text("UPDATE agents SET state = 'retired' WHERE id = :a"), {"a": uuid.UUID(agent_id)}
    )
    response = await client.get(f"/api/v1/agents/{agent_id}", headers=_bearer(user_a))
    assert response.status_code == 200
    assert response.json()["state"] == "retired"


async def test_the_endpoints_need_a_signed_in_user(client: AsyncClient) -> None:
    assert (await client.get("/api/v1/agents")).status_code == 401
    assert (await client.post("/api/v1/agents", json={"text": agent_file()})).status_code == 401
