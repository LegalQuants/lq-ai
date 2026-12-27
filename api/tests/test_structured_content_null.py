"""``documents.structured_content``: no value is SQL NULL, not the JSON ``null`` literal.

A JSON ``null`` satisfies ``structured_content IS NOT NULL``, so a reader that
looks for documents with a structured sidecar would match every row (ADR 0026).
"""

from __future__ import annotations

import asyncio
import os
import uuid
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Document, File, User

_API_ROOT = Path(__file__).resolve().parents[1]


async def _file_id(db: AsyncSession) -> uuid.UUID:
    user = User(email=f"sidecar-{uuid.uuid4().hex[:8]}@example.com", hashed_password="hash")
    db.add(user)
    await db.flush()
    row = File(
        owner_id=user.id,
        filename="x.pdf",
        mime_type="application/pdf",
        size_bytes=10,
        hash_sha256="0" * 64,
        storage_path=str(uuid.uuid4()),
    )
    db.add(row)
    await db.flush()
    return row.id


@pytest.mark.integration
async def test_none_is_stored_as_sql_null(db_session: AsyncSession) -> None:
    # Assign None explicitly, as the ingest pipeline does. An attribute left
    # unset is omitted from the INSERT and would hide the defect.
    doc = Document(
        file_id=await _file_id(db_session), parser="pymupdf", structured_content={"a": 1}
    )
    fresh = Document(file_id=await _file_id(db_session), parser="pymupdf", structured_content=None)
    db_session.add_all([doc, fresh])
    await db_session.flush()
    doc.structured_content = None
    await db_session.flush()

    stored = await db_session.scalar(
        text("SELECT count(*) FROM documents WHERE id = ANY(:ids) AND structured_content IS NULL"),
        {"ids": [doc.id, fresh.id]},
    )
    assert stored == 2


def _exercise_migration(source_url: str) -> None:
    name = f"lq_ai_test_sidecar_{uuid.uuid4().hex[:10]}"
    base = source_url.replace("postgresql+asyncpg://", "postgresql://", 1).rsplit("/", 1)[0]
    admin = create_engine(f"{base}/postgres", isolation_level="AUTOCOMMIT")
    target = create_engine(f"{base}/{name}")
    config = Config(str(_API_ROOT / "alembic.ini"))
    config.set_main_option("script_location", str(_API_ROOT / "alembic"))
    old_url = os.environ.get("DATABASE_URL")
    owner = uuid.uuid4()
    values = {"json_null": "null", "sql_null": None, "object": '{"blocks": [null]}'}
    files = {key: uuid.uuid4() for key in values}
    query = text("SELECT file_id, structured_content::text FROM documents")
    expected = {
        files["json_null"]: None,
        files["sql_null"]: None,
        files["object"]: '{"blocks": [null]}',
    }
    try:
        with admin.connect() as db:
            db.execute(text(f'CREATE DATABASE "{name}"'))
        os.environ["DATABASE_URL"] = f"{base}/{name}"
        command.upgrade(config, "0083")
        with target.begin() as db:
            db.execute(
                text(
                    "INSERT INTO users(id, email, hashed_password) "
                    "VALUES (:id, 'sidecar@example.com', 'unused')"
                ),
                {"id": owner},
            )
            for key, value in values.items():
                db.execute(
                    text(
                        "INSERT INTO files(id, owner_id, filename, mime_type, size_bytes, "
                        "hash_sha256, storage_path) VALUES "
                        "(:id, :owner, 'x.pdf', 'application/pdf', 1, :sha, :path)"
                    ),
                    {"id": files[key], "owner": owner, "sha": "0" * 64, "path": key},
                )
                db.execute(
                    text(
                        "INSERT INTO documents(file_id, parser, structured_content) "
                        "VALUES (:id, 'pymupdf', CAST(:value AS jsonb))"
                    ),
                    {"id": files[key], "value": value},
                )
            before = {row[0]: row[1] for row in db.execute(query)}
            assert before[files["json_null"]] == "null"

        command.upgrade(config, "0084")
        with target.connect() as db:
            assert {row[0]: row[1] for row in db.execute(query)} == expected

        command.downgrade(config, "0083")
        with target.connect() as db:
            assert {row[0]: row[1] for row in db.execute(query)} == expected
    finally:
        if old_url is None:
            os.environ.pop("DATABASE_URL", None)
        else:
            os.environ["DATABASE_URL"] = old_url
        target.dispose()
        with admin.connect() as db:
            db.execute(text(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)'))
        admin.dispose()


@pytest.mark.integration
async def test_migration_0084_converts_only_json_null(test_db_url: str) -> None:
    await asyncio.to_thread(_exercise_migration, test_db_url)
