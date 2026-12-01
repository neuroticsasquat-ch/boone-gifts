"""Gift position: `gifts.position`, backfilled per list by id (NEU-2670).

Runs the real Alembic revision against a throwaway SQLite file. The upgrade
must number each list's gifts 0..n-1 in id order — the "As added" order the
list showed before there was a column — and the downgrade must drop it.
"""

import shutil

import pytest
from sqlalchemy import create_engine, text

from tests.integration.migration_support import alembic as _alembic
from tests.integration.migration_support import build_template

PREVIOUS_REVISION = "c7a4e2f91d38"
REVISION = "e5b1d8a3c726"


def _seed(conn):
    conn.execute(
        text(
            "INSERT INTO users (id, email, name, password_hash, role, is_active) "
            "VALUES (1, 'a@t.com', 'A', 'x', 'member', 1), "
            "       (2, 'b@t.com', 'B', 'x', 'member', 1)"
        )
    )
    conn.execute(
        text(
            "INSERT INTO lists (id, name, owner_id, is_archived) "
            "VALUES (1, 'First', 1, 0), (2, 'Second', 1, 0)"
        )
    )
    # Interleaved across the two lists, so a backfill numbering the whole table
    # rather than each list would show.
    conn.execute(
        text(
            "INSERT INTO gifts (id, list_id, name) VALUES "
            "(5, 1, 'Kettle'), (7, 2, 'Lamp'), (9, 1, 'Book'), (12, 1, 'Scarf')"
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
    module: every test only reads the result or downgrades its own copy."""
    path = build_template(tmp_path_factory, PREVIOUS_REVISION, _seed)
    _alembic("upgrade", REVISION, path)
    return path


@pytest.fixture
def upgraded(tmp_path, _upgraded_template):
    """A private copy of the upgraded database, free to downgrade."""
    db_path = tmp_path / "upgraded.db"
    shutil.copy(_upgraded_template, db_path)
    engine = create_engine(f"sqlite:///{db_path}")
    yield engine, db_path
    engine.dispose()


def _positions(engine):
    with engine.connect() as conn:
        return conn.execute(text("SELECT id, list_id, position FROM gifts ORDER BY id")).all()


def test_upgrade_numbers_each_lists_gifts_in_id_order(upgraded):
    engine, _ = upgraded
    assert _positions(engine) == [(5, 1, 0), (7, 2, 0), (9, 1, 1), (12, 1, 2)]


def test_position_is_not_null(upgraded):
    engine, _ = upgraded
    with engine.connect() as conn:
        columns = {row[1]: row for row in conn.execute(text("PRAGMA table_info(gifts)"))}
    assert columns["position"][3] == 1  # notnull


def test_downgrade_drops_the_column_and_keeps_every_gift(upgraded):
    engine, db_path = upgraded
    _alembic("downgrade", PREVIOUS_REVISION, db_path)

    with engine.connect() as conn:
        columns = {row[1] for row in conn.execute(text("PRAGMA table_info(gifts)"))}
        gifts = conn.execute(text("SELECT id FROM gifts ORDER BY id")).scalars().all()
        claims = conn.execute(text("SELECT gift_id FROM claims")).scalars().all()
    assert "position" not in columns
    assert gifts == [5, 7, 9, 12]
    assert claims == [9]
