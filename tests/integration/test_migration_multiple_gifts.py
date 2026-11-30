"""Multiple gifts: `gifts.is_multiple` and `claims.is_exclusive` (NEU-2662).

Runs the real Alembic revision against a throwaway SQLite file. The upgrade
must keep every claim and leave every gift behaving as it did; the downgrade
must restore `unique (gift_id)` without ever deleting a claim to make it fit
(ADR 0018).
"""

import shutil

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.exc import IntegrityError

from tests.integration.migration_support import alembic as _alembic
from tests.integration.migration_support import build_template

PREVIOUS_REVISION = "b3e8d1c7a925"
REVISION = "c7a4e2f91d38"


def _seed(conn):
    conn.execute(
        text(
            "INSERT INTO users (id, email, name, password_hash, role, is_active) "
            "VALUES (1, 'a@t.com', 'A', 'x', 'member', 1), "
            "       (2, 'b@t.com', 'B', 'x', 'member', 1), "
            "       (3, 'c@t.com', 'C', 'x', 'member', 1)"
        )
    )
    conn.execute(
        text("INSERT INTO lists (id, name, owner_id, is_archived) VALUES (1, 'A list', 1, 0)")
    )
    conn.execute(
        text(
            "INSERT INTO gifts (id, list_id, name) VALUES "
            "(1, 1, 'A Book'), (2, 1, 'A Kettle'), (3, 1, 'Unclaimed')"
        )
    )
    conn.execute(
        text(
            "INSERT INTO claims (id, gift_id, user_id, claimed_at, purchased_at, amount_paid) "
            "VALUES (1, 1, 2, '2026-01-02 03:04:05', NULL, NULL), "
            "       (2, 2, 3, '2026-02-03 04:05:06', '2026-03-04 05:06:07', 31.50)"
        )
    )


@pytest.fixture(scope="module")
def _template(tmp_path_factory):
    """The schema one revision back, seeded once for the module."""
    return build_template(tmp_path_factory, PREVIOUS_REVISION, _seed)


@pytest.fixture(scope="module")
def _upgraded_template(tmp_path_factory, _template):
    """The seeded database after the upgrade under test, run once for the
    module: most tests here only read its result or roll back a refused write."""
    path = tmp_path_factory.mktemp("upgraded") / "upgraded.db"
    shutil.copy(_template, path)
    _alembic("upgrade", REVISION, path)
    return path


@pytest.fixture
def upgraded(tmp_path, _upgraded_template):
    """A private copy of the upgraded database, free to mutate or downgrade."""
    db_path = tmp_path / "upgraded.db"
    shutil.copy(_upgraded_template, db_path)
    engine = create_engine(f"sqlite:///{db_path}")
    yield engine, db_path
    engine.dispose()


def _columns(engine, table):
    with engine.connect() as conn:
        return {row[1] for row in conn.execute(text(f"PRAGMA table_info({table})"))}


def _insert_claim(engine, gift_id, user_id, is_exclusive):
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO claims (gift_id, user_id, is_exclusive, claimed_at) "
                "VALUES (:g, :u, :e, '2026-04-05 06:07:08')"
            ),
            {"g": gift_id, "u": user_id, "e": is_exclusive},
        )


def test_upgrade_keeps_every_claim_as_exclusive(upgraded):
    engine, _ = upgraded
    with engine.connect() as conn:
        rows = conn.execute(
            text(
                "SELECT gift_id, user_id, is_exclusive, purchased_at, amount_paid "
                "FROM claims ORDER BY id"
            )
        ).all()
    assert rows == [
        (1, 2, 1, None, None),
        (2, 3, 1, "2026-03-04 05:06:07", 31.5),
    ]


def test_upgrade_leaves_every_gift_ordinary(upgraded):
    engine, _ = upgraded
    with engine.connect() as conn:
        flags = conn.execute(text("SELECT is_multiple FROM gifts ORDER BY id")).scalars().all()
    assert flags == [0, 0, 0]


def test_a_second_exclusive_claim_is_still_refused(upgraded):
    engine, _ = upgraded
    with pytest.raises(IntegrityError):
        _insert_claim(engine, gift_id=1, user_id=3, is_exclusive=True)


def test_shared_claims_stand_but_not_twice_from_one_account(upgraded):
    engine, _ = upgraded
    _insert_claim(engine, gift_id=3, user_id=2, is_exclusive=False)
    _insert_claim(engine, gift_id=3, user_id=3, is_exclusive=False)
    with pytest.raises(IntegrityError):
        _insert_claim(engine, gift_id=3, user_id=3, is_exclusive=False)


def test_downgrade_restores_one_claim_per_gift(upgraded):
    engine, db_path = upgraded
    _alembic("downgrade", PREVIOUS_REVISION, db_path)

    assert "is_multiple" not in _columns(engine, "gifts")
    assert "is_exclusive" not in _columns(engine, "claims")
    with engine.connect() as conn:
        rows = conn.execute(text("SELECT gift_id, user_id FROM claims ORDER BY id")).all()
    assert rows == [(1, 2), (2, 3)]
    with pytest.raises(IntegrityError), engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO claims (gift_id, user_id, claimed_at) "
                "VALUES (1, 3, '2026-04-05 06:07:08')"
            )
        )


def test_downgrade_refuses_and_changes_nothing_when_a_gift_holds_two_claims(upgraded):
    engine, db_path = upgraded
    _insert_claim(engine, gift_id=3, user_id=2, is_exclusive=False)
    _insert_claim(engine, gift_id=3, user_id=3, is_exclusive=False)

    with pytest.raises(RuntimeError, match="1 gift"):
        _alembic("downgrade", PREVIOUS_REVISION, db_path)

    assert "is_multiple" in _columns(engine, "gifts")
    assert "is_exclusive" in _columns(engine, "claims")
    with engine.connect() as conn:
        assert conn.execute(text("SELECT version_num FROM alembic_version")).scalar() == REVISION
        assert conn.execute(text("SELECT COUNT(*) FROM claims")).scalar() == 4
