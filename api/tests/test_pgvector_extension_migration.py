"""0081 updates an existing pgvector extension to 0.8.7 (#770).

Each scenario runs on its own disposable database, never the shared test
database. The bundled image ships only pgvector 0.8.7's install script, so an
older installed extension is reproduced by rewriting ``pg_extension.extversion``
in the disposable database (superuser only). That is the catalog state an
existing database keeps after its server switches from the 0.8.6 image to the
0.8.7 image; the real ``vector--0.8.6--0.8.7.sql`` update script then runs.
"""

import asyncio
import os
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from pathlib import Path
from uuid import uuid4

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import Engine, create_engine, make_url, text
from sqlalchemy.exc import OperationalError

pytestmark = pytest.mark.integration

TARGET = "0.8.7"
API_DIR = Path(__file__).resolve().parents[1]
NEAREST = "SELECT id FROM pgv_probe ORDER BY embedding <-> '[1,1,1]' LIMIT 3"


def _config() -> Config:
    config = Config(str(API_DIR / "alembic.ini"))
    config.set_main_option("script_location", str(API_DIR / "alembic"))
    return config


@contextmanager
def _disposable(source_url: str) -> Iterator[tuple[Config, Engine, str]]:
    name = f"lq_ai_test_0081_{uuid4().hex[:10]}"
    base = source_url.replace("postgresql+asyncpg://", "postgresql://", 1).rsplit("/", 1)[0]
    admin = create_engine(f"{base}/postgres", isolation_level="AUTOCOMMIT")
    target = create_engine(f"{base}/{name}")
    old_url = os.environ.get("DATABASE_URL")
    try:
        with admin.connect() as db:
            db.execute(text(f'CREATE DATABASE "{name}"'))
        os.environ["DATABASE_URL"] = f"{base}/{name}"
        yield _config(), target, f"{base}/{name}"
    finally:
        if old_url is None:
            os.environ.pop("DATABASE_URL", None)
        else:
            os.environ["DATABASE_URL"] = old_url
        target.dispose()
        with admin.connect() as db:
            db.execute(text(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)'))
        admin.dispose()


def _extversion(engine: Engine) -> str | None:
    with engine.connect() as db:
        return db.scalar(text("SELECT extversion FROM pg_extension WHERE extname = 'vector'"))


def _revision(engine: Engine) -> str | None:
    with engine.connect() as db:
        return db.scalar(text("SELECT version_num FROM alembic_version"))


def _at_0080_with(engine: Engine, config: Config, version: str) -> None:
    """Migrate to 0080, then make the database report an installed ``version``."""
    command.upgrade(config, "0080")
    with engine.begin() as db:
        if not db.scalar(text("SELECT rolsuper FROM pg_roles WHERE rolname = current_user")):
            pytest.skip("simulating an older pgvector needs a superuser test role")
        db.execute(
            text("UPDATE pg_extension SET extversion = :v WHERE extname = 'vector'"),
            {"v": version},
        )
    assert _extversion(engine) == version


def _require_update_path(engine: Engine, source: str) -> None:
    with engine.connect() as db:
        path = db.scalar(
            text(
                "SELECT path FROM pg_extension_update_paths('vector') "
                "WHERE source = :s AND target = :t"
            ),
            {"s": source, "t": TARGET},
        )
    if path is None:
        pytest.skip(f"this pgvector build has no {source} -> {TARGET} update script")


def _seed_vectors(engine: Engine) -> list[int]:
    with engine.begin() as db:
        db.execute(text("CREATE TABLE pgv_probe (id int PRIMARY KEY, embedding vector(3))"))
        db.execute(
            text(
                "INSERT INTO pgv_probe VALUES "
                "(1,'[1,1,1]'),(2,'[1,1,2]'),(3,'[5,5,5]'),(4,'[0,0,1]'),(5,'[9,9,9]')"
            )
        )
        db.execute(
            text("CREATE INDEX pgv_probe_hnsw ON pgv_probe USING hnsw (embedding vector_l2_ops)")
        )
        return list(db.scalars(text(NEAREST)))


def _assert_vectors_intact(engine: Engine, nearest: list[int]) -> None:
    with engine.begin() as db:
        assert db.scalar(text("SELECT count(*) FROM pgv_probe")) == 5
        assert list(db.scalars(text(NEAREST))) == nearest
        assert db.scalar(
            text("SELECT indisvalid FROM pg_index WHERE indexrelid = 'pgv_probe_hnsw'::regclass")
        )
        db.execute(text("SET LOCAL enable_seqscan = off"))
        plan = "\n".join(db.scalars(text(f"EXPLAIN {NEAREST}")))
        assert "pgv_probe_hnsw" in plan
        assert list(db.scalars(text(NEAREST))) == nearest


def _upgrade_then_round_trip(source_url: str) -> None:
    with _disposable(source_url) as (config, engine, _):
        command.upgrade(config, "0080")
        _require_update_path(engine, "0.8.6")
        nearest = _seed_vectors(engine)
        _at_0080_with(engine, config, "0.8.6")

        command.upgrade(config, "head")
        assert _revision(engine) == "0081"
        assert _extversion(engine) == TARGET
        _assert_vectors_intact(engine, nearest)

        # Re-running the normal upgrade is a no-op.
        command.upgrade(config, "head")
        assert _revision(engine) == "0081"
        assert _extversion(engine) == TARGET

        # Downgrade leaves the extension, vectors and index as they are ...
        command.downgrade(config, "0080")
        assert _revision(engine) == "0080"
        assert _extversion(engine) == TARGET
        _assert_vectors_intact(engine, nearest)

        # ... and re-applying the revision changes nothing further.
        command.upgrade(config, "head")
        assert _revision(engine) == "0081"
        assert _extversion(engine) == TARGET
        _assert_vectors_intact(engine, nearest)


def _fresh(source_url: str) -> None:
    with _disposable(source_url) as (config, engine, _):
        command.upgrade(config, "head")
        assert _revision(engine) == "0081"
        with engine.connect() as db:
            default = db.scalar(
                text("SELECT default_version FROM pg_available_extensions WHERE name = 'vector'")
            )
        assert _extversion(engine) == default


def _newer_is_kept(source_url: str) -> None:
    with _disposable(source_url) as (config, engine, _):
        # Lexically "0.8.10" < "0.8.7"; numerically it is newer and must be kept.
        _at_0080_with(engine, config, "0.8.10")
        command.upgrade(config, "head")
        assert _revision(engine) == "0081"
        assert _extversion(engine) == "0.8.10"


def _no_update_path(source_url: str) -> None:
    with _disposable(source_url) as (config, engine, _):
        _at_0080_with(engine, config, "0.0.1")
        with pytest.raises(RuntimeError, match="no pgvector update path"):
            command.upgrade(config, "head")
        # Not stamped, nothing changed; the next deployment retries.
        assert _revision(engine) == "0080"
        assert _extversion(engine) == "0.0.1"


def _not_the_owner(source_url: str) -> None:
    role = f"lq_ai_test_0081_{uuid4().hex[:8]}"
    password = uuid4().hex
    base = source_url.replace("postgresql+asyncpg://", "postgresql://", 1).rsplit("/", 1)[0]
    admin = create_engine(f"{base}/postgres", isolation_level="AUTOCOMMIT")
    try:
        with admin.connect() as db:
            db.execute(text(f"CREATE ROLE \"{role}\" LOGIN PASSWORD '{password}'"))
        with _disposable(source_url) as (config, engine, url):
            command.upgrade(config, "0080")
            _require_update_path(engine, "0.8.6")
            _at_0080_with(engine, config, "0.8.6")
            with engine.begin() as db:
                db.execute(text(f'GRANT SELECT, UPDATE ON alembic_version TO "{role}"'))
            limited = make_url(url).set(username=role, password=password)
            probe = create_engine(limited)
            try:
                with probe.connect() as db:
                    db.execute(text("SELECT 1"))
            except OperationalError:
                pytest.skip("the test server does not accept password logins for a new role")
            finally:
                probe.dispose()

            os.environ["DATABASE_URL"] = limited.render_as_string(hide_password=False)
            with pytest.raises(RuntimeError, match="may not update the 'vector' extension"):
                command.upgrade(config, "head")
            assert _revision(engine) == "0080"
            assert _extversion(engine) == "0.8.6"
    finally:
        with admin.connect() as db:
            db.execute(text(f'DROP ROLE IF EXISTS "{role}"'))
        admin.dispose()


@pytest.mark.parametrize(
    "scenario",
    [_upgrade_then_round_trip, _fresh, _newer_is_kept, _no_update_path, _not_the_owner],
    ids=["upgrade-and-round-trip", "fresh", "newer-kept", "no-update-path", "not-owner"],
)
async def test_0081_pgvector_extension_update(
    test_db_url: str, scenario: Callable[[str], None]
) -> None:
    await asyncio.to_thread(scenario, test_db_url)
