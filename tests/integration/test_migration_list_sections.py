"""List sections: the `list_sections` table and `gifts.section_id` (NEU-2672).

Runs the real Alembic revision against a throwaway SQLite file. The upgrade
must leave every gift unsectioned, and the foreign key from `gifts.section_id`
must be enforced; the downgrade must drop both and keep every gift.
"""

import shutil

import pytest
from sqlalchemy import create_engine, event, text
from sqlalchemy.exc import IntegrityError

from tests.integration.migration_support import alembic as _alembic
from tests.integration.migration_support import build_template

PREVIOUS_REVISION = "e5b1d8a3c726"
REVISION = "a4c9e2d7b813"


def _seed(conn):
    conn.execute(
        text(
            "INSERT INTO users (id, email, name, password_hash, role, is_active) "
            "VALUES (1, 'a@t.com', 'A', 'x', 'member', 1), "
            "       (2, 'b@t.com', 'B', 'x', 'member', 1)"
        )
    )
    conn.execute(text("INSERT INTO lists (id, name, owner_id, is_archived) VALUES (1, 'L', 1, 0)"))
    conn.execute(
        text(
            "INSERT INTO gifts (id, list_id, name, position) VALUES "
            "(5, 1, 'Kettle', 0), (9, 1, 'Book', 1)"
        )
    )
    # A claim pointing into `gifts`, which is what forbids recreating the table.
    conn.execute(
        text(
            "INSERT INTO claims (gift_id, user_id, claimed_at, is_exclusive) "
            "VALUES (9, 2, '2026-01-02 03:04:05', 1)"
        )
    )


@pytest.fixture(scope="module")
def _upgraded_template(tmp_path_factory):
    """The seeded database after the upgrade under test, built once for the
    module: every test only reads the result or changes its own copy."""
    path = build_template(tmp_path_factory, PREVIOUS_REVISION, _seed)
    _alembic("upgrade", REVISION, path)
    return path


@pytest.fixture
def upgraded(tmp_path, _upgraded_template):
    """A private copy of the upgraded database, with foreign keys enforced."""
    db_path = tmp_path / "upgraded.db"
    shutil.copy(_upgraded_template, db_path)
    engine = create_engine(f"sqlite:///{db_path}")

    @event.listens_for(engine, "connect")
    def _fk_on(dbapi_connection, _record):
        dbapi_connection.execute("PRAGMA foreign_keys=ON")

    yield engine, db_path
    engine.dispose()


def test_upgrade_leaves_every_gift_unsectioned(upgraded):
    engine, _ = upgraded
    with engine.connect() as conn:
        rows = conn.execute(text("SELECT id, section_id, position FROM gifts ORDER BY id")).all()
    assert rows == [(5, None, 0), (9, None, 1)]


def test_a_gift_can_be_put_in_a_section_and_not_in_a_missing_one(upgraded):
    engine, _ = upgraded
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO list_sections (id, list_id, name, position) VALUES (3, 1, 'Books', 0)"
            )
        )
        conn.execute(text("UPDATE gifts SET section_id = 3 WHERE id = 9"))
    with pytest.raises(IntegrityError), engine.begin() as conn:
        conn.execute(text("UPDATE gifts SET section_id = 999 WHERE id = 5"))


def test_a_section_name_is_unique_within_its_list(upgraded):
    engine, _ = upgraded
    with pytest.raises(IntegrityError), engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO list_sections (list_id, name, position) "
                "VALUES (1, 'Books', 0), (1, 'Books', 1)"
            )
        )


def test_downgrade_drops_sections_and_keeps_every_gift(upgraded):
    engine, db_path = upgraded
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO list_sections (id, list_id, name, position) VALUES (3, 1, 'Books', 0)"
            )
        )
        conn.execute(text("UPDATE gifts SET section_id = 3 WHERE id = 9"))
    engine.dispose()

    _alembic("downgrade", PREVIOUS_REVISION, db_path)

    with engine.connect() as conn:
        columns = {row[1] for row in conn.execute(text("PRAGMA table_info(gifts)"))}
        tables = set(
            conn.execute(text("SELECT name FROM sqlite_master WHERE type = 'table'")).scalars()
        )
        gifts = conn.execute(text("SELECT id FROM gifts ORDER BY id")).scalars().all()
        claims = conn.execute(text("SELECT gift_id FROM claims")).scalars().all()
    assert "section_id" not in columns
    assert "list_sections" not in tables
    assert gifts == [5, 9]
    assert claims == [9]
