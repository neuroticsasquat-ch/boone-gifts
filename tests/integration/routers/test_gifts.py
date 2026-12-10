import threading
from datetime import UTC, datetime
from decimal import Decimal
from types import SimpleNamespace

import pytest

from app.models.claim import Claim
from app.models.gift import Gift


def _claimed_gift(db, gift_list, name, claimer, purchased_at=None, amount_paid=None):
    """A gift with a claim standing on it. Claim state is its own row now
    (ADR 0003), so seeding it means adding two."""
    gift = Gift(list_id=gift_list.id, name=name)
    db.add(gift)
    db.flush()
    db.add(
        Claim(
            is_exclusive=True,
            gift_id=gift.id,
            user_id=claimer.id,
            claimed_at=datetime.now(UTC),
            purchased_at=purchased_at,
            amount_paid=amount_paid,
        )
    )
    db.flush()
    db.refresh(gift)
    return gift


def test_create_gift(client, member_headers, sample_list):
    response = client.post(
        f"/lists/{sample_list.id}/gifts",
        headers=member_headers,
        json={
            "name": "Book",
            "description": "A great read",
            "url": "https://example.com/book",
            "price": "19.99",
        },
    )
    assert response.status_code == 201
    data = response.json()
    assert data["name"] == "Book"
    assert data["description"] == "A great read"
    assert data["url"] == "https://example.com/book"
    assert data["price"] == "19.99"


def test_create_gift_accepts_a_price_typed_with_a_dollar_sign(client, member_headers, sample_list):
    # A phone user typed "$120" and got a bare "Failed to add gift." (a 422).
    response = client.post(
        f"/lists/{sample_list.id}/gifts",
        headers=member_headers,
        json={"name": "perfume", "price": "$1,200"},
    )
    assert response.status_code == 201
    assert Decimal(response.json()["price"]) == Decimal("1200")


def test_create_gift_minimal(client, member_headers, sample_list):
    response = client.post(
        f"/lists/{sample_list.id}/gifts",
        headers=member_headers,
        json={"name": "Surprise"},
    )
    assert response.status_code == 201
    data = response.json()
    assert data["description"] is None
    assert data["url"] is None
    assert data["price"] is None


def test_create_gift_not_owner(client, admin_headers, shared_list):
    response = client.post(
        f"/lists/{shared_list.id}/gifts",
        headers=admin_headers,
        json={"name": "Nope"},
    )
    assert response.status_code == 403


def test_update_gift(client, member_headers, sample_list, db):
    gift = Gift(list_id=sample_list.id, name="Old Name")
    db.add(gift)
    db.flush()

    response = client.put(
        f"/lists/{sample_list.id}/gifts/{gift.id}",
        headers=member_headers,
        json={"name": "New Name"},
    )
    assert response.status_code == 200
    assert response.json()["name"] == "New Name"


def test_update_gift_not_owner(client, admin_headers, shared_list, db):
    gift = Gift(list_id=shared_list.id, name="Protected")
    db.add(gift)
    db.flush()

    response = client.put(
        f"/lists/{shared_list.id}/gifts/{gift.id}",
        headers=admin_headers,
        json={"name": "Hacked"},
    )
    assert response.status_code == 403


def test_update_gift_not_found(client, member_headers, sample_list):
    response = client.put(
        f"/lists/{sample_list.id}/gifts/99999",
        headers=member_headers,
        json={"name": "Ghost"},
    )
    assert response.status_code == 404


def test_delete_gift(client, member_headers, sample_list, db):
    gift = Gift(list_id=sample_list.id, name="Delete Me")
    db.add(gift)
    db.flush()

    response = client.delete(
        f"/lists/{sample_list.id}/gifts/{gift.id}",
        headers=member_headers,
    )
    assert response.status_code == 204


def test_delete_gift_claimed(client, member_headers, admin_user, shared_list, db):
    gift = _claimed_gift(db, shared_list, "Claimed Gift", admin_user)

    response = client.delete(
        f"/lists/{shared_list.id}/gifts/{gift.id}",
        headers=member_headers,
    )
    assert response.status_code == 409


def test_delete_gift_not_owner(client, admin_headers, shared_list, db):
    gift = Gift(list_id=shared_list.id, name="Protected")
    db.add(gift)
    db.flush()

    response = client.delete(
        f"/lists/{shared_list.id}/gifts/{gift.id}",
        headers=admin_headers,
    )
    assert response.status_code == 403


def test_claim_gift(client, admin_user, admin_headers, shared_list, db):
    gift = Gift(list_id=shared_list.id, name="Claimable")
    db.add(gift)
    db.flush()

    response = client.post(
        f"/lists/{shared_list.id}/gifts/{gift.id}/claim",
        headers=admin_headers,
    )
    # 201: the claim is a row now, and the response states the occasion it was
    # filed under, so a client is never left guessing (NEU-1269 §3.1).
    assert response.status_code == 201
    data = response.json()
    assert data["claimed_by_me"] is True
    assert data["claim_count"] == 1
    assert data["claimed_at"] is not None
    # A directly shared list is shared to no occasion, so there is nothing to
    # file under.
    assert data["occasion_id"] is None


def test_claim_gift_already_claimed(client, admin_user, admin_headers, shared_list, db):
    gift = _claimed_gift(db, shared_list, "Taken", admin_user)

    response = client.post(
        f"/lists/{shared_list.id}/gifts/{gift.id}/claim",
        headers=admin_headers,
    )
    assert response.status_code == 409


def test_claim_gift_as_owner(client, member_headers, sample_list, db):
    gift = Gift(list_id=sample_list.id, name="Own Gift")
    db.add(gift)
    db.flush()

    response = client.post(
        f"/lists/{sample_list.id}/gifts/{gift.id}/claim",
        headers=member_headers,
    )
    assert response.status_code == 403


def test_unclaim_gift(client, admin_user, admin_headers, shared_list, db):
    gift = _claimed_gift(db, shared_list, "Unclaim Me", admin_user)

    response = client.delete(
        f"/lists/{shared_list.id}/gifts/{gift.id}/claim",
        headers=admin_headers,
    )
    assert response.status_code == 200
    data = response.json()
    assert data["claimed_by_me"] is False
    assert data["claim_count"] == 0
    assert data["claimed_at"] is None


def test_unclaim_gift_by_other_user(
    client, member_user, admin_user, member_headers, shared_list, db
):
    gift = _claimed_gift(db, shared_list, "Not Yours", admin_user)

    response = client.delete(
        f"/lists/{shared_list.id}/gifts/{gift.id}/claim",
        headers=member_headers,
    )
    assert response.status_code == 403


def test_get_list_hides_claims_from_owner(client, member_headers, admin_user, shared_list, db):
    _claimed_gift(db, shared_list, "Secret Claim", admin_user)

    response = client.get(f"/lists/{shared_list.id}", headers=member_headers)
    assert response.status_code == 200
    gift_data = response.json()["gifts"][0]
    assert "claimed_by_me" not in gift_data
    assert "claim_count" not in gift_data
    assert "claimed_at" not in gift_data


def test_get_list_shows_claims_to_shared_user(client, admin_user, admin_headers, shared_list, db):
    _claimed_gift(db, shared_list, "Visible Claim", admin_user)

    response = client.get(f"/lists/{shared_list.id}", headers=admin_headers)
    assert response.status_code == 200
    gift_data = response.json()["gifts"][0]
    assert gift_data["claimed_by_me"] is True
    assert gift_data["claim_count"] == 1


# --- a list kept for a recipient (NEU-1230) ---
#
# Regression guards, not new behaviour: claim privacy has never consulted the
# recipient columns — the owner is the owner, whoever the list is kept for. What
# these pin is that narrowing `kept_for_absent_person` to `recipient_name is not
# None` left that alone, so the list a keeper holds for an absent person is
# still one they cannot see claims on or claim from.


def test_get_list_with_a_recipient_hides_claims_from_the_owner(
    client, member_headers, admin_user, shared_list, db
):
    shared_list.recipient_name = "Beth"
    _claimed_gift(db, shared_list, "For Beth", admin_user)
    assert shared_list.kept_for_absent_person is True

    response = client.get(f"/lists/{shared_list.id}", headers=member_headers)
    assert response.status_code == 200
    data = response.json()
    assert data["recipient_name"] == "Beth"
    assert "claim_count" not in data["gifts"][0]
    assert "claimed_at" not in data["gifts"][0]


def test_owner_cannot_claim_on_a_list_kept_for_a_recipient(client, member_headers, sample_list, db):
    sample_list.recipient_name = "Beth"
    gift = Gift(list_id=sample_list.id, name="For Beth")
    db.add(gift)
    db.flush()
    assert sample_list.kept_for_absent_person is True

    response = client.post(
        f"/lists/{sample_list.id}/gifts/{gift.id}/claim",
        headers=member_headers,
    )
    assert response.status_code == 403


def test_concurrent_claims_exactly_one_wins():
    """
    Verify that the atomic UPDATE WHERE claim prevents double-claiming.
    Standalone test (no fixtures) to avoid SQLite locking conflicts from
    the transactional db fixture. Uses test_engine/TestSession directly.
    """
    from fastapi.testclient import TestClient
    from sqlalchemy import text

    from app.dependencies import create_access_token, get_db
    from app.main import app
    from app.models.connection import Connection
    from app.models.gift_list import GiftList
    from app.models.list_share import ListShare
    from app.models.user import User
    from tests.integration.conftest import TestSession, test_engine

    def _cleanup(conn):
        conn.execute(
            text(
                "DELETE FROM claims WHERE gift_id IN "
                "(SELECT id FROM gifts WHERE list_id IN "
                "(SELECT id FROM lists WHERE owner_id IN "
                "(SELECT id FROM users WHERE email LIKE 'race_%@test.com')))"
            )
        )
        conn.execute(
            text(
                "DELETE FROM gifts WHERE list_id IN "
                "(SELECT id FROM lists WHERE owner_id IN "
                "(SELECT id FROM users WHERE email LIKE 'race_%@test.com'))"
            )
        )
        conn.execute(
            text(
                "DELETE FROM list_shares WHERE list_id IN "
                "(SELECT id FROM lists WHERE owner_id IN "
                "(SELECT id FROM users WHERE email LIKE 'race_%@test.com'))"
            )
        )
        conn.execute(
            text(
                "DELETE FROM lists WHERE owner_id IN "
                "(SELECT id FROM users WHERE email LIKE 'race_%@test.com')"
            )
        )
        conn.execute(
            text(
                "DELETE FROM connections WHERE "
                "requester_id IN (SELECT id FROM users WHERE email LIKE 'race_%@test.com') "
                "OR addressee_id IN (SELECT id FROM users WHERE email LIKE 'race_%@test.com')"
            )
        )
        conn.execute(text("DELETE FROM users WHERE email LIKE 'race_%@test.com'"))
        conn.commit()

    with test_engine.connect() as pre_conn:
        _cleanup(pre_conn)

    setup_db = TestSession()
    try:
        owner = User(
            email="race_owner@test.com", name="Race Owner", role="member", password_hash="x"
        )
        owner.set_password("pass")
        claimer1 = User(
            email="race_claimer1@test.com", name="Claimer One", role="member", password_hash="x"
        )
        claimer1.set_password("pass")
        claimer2 = User(
            email="race_claimer2@test.com", name="Claimer Two", role="member", password_hash="x"
        )
        claimer2.set_password("pass")
        setup_db.add_all([owner, claimer1, claimer2])
        setup_db.flush()

        conn1 = Connection(requester_id=owner.id, addressee_id=claimer1.id, status="accepted")
        conn2 = Connection(requester_id=owner.id, addressee_id=claimer2.id, status="accepted")
        setup_db.add_all([conn1, conn2])
        setup_db.flush()

        race_list = GiftList(name="Race List", owner_id=owner.id)
        setup_db.add(race_list)
        setup_db.flush()

        share1 = ListShare(list_id=race_list.id, user_id=claimer1.id)
        share2 = ListShare(list_id=race_list.id, user_id=claimer2.id)
        setup_db.add_all([share1, share2])
        setup_db.flush()

        gift = Gift(list_id=race_list.id, name="Race Condition Gift")
        setup_db.add(gift)
        setup_db.flush()

        list_id = race_list.id
        gift_id = gift.id
        token1 = create_access_token(claimer1)
        token2 = create_access_token(claimer2)
        setup_db.commit()
    except Exception:
        setup_db.rollback()
        raise
    finally:
        setup_db.close()

    headers1 = {"Authorization": f"Bearer {token1}"}
    headers2 = {"Authorization": f"Bearer {token2}"}

    results = {}

    def claim_as(name, headers):
        def override_get_db():
            session = TestSession()
            try:
                yield session
                session.commit()
            except Exception:
                session.rollback()
                raise
            finally:
                session.close()

        app.dependency_overrides[get_db] = override_get_db
        with TestClient(app) as c:
            resp = c.post(f"/lists/{list_id}/gifts/{gift_id}/claim", headers=headers)
            results[name] = resp.status_code

    t1 = threading.Thread(target=claim_as, args=("claimer1", headers1))
    t2 = threading.Thread(target=claim_as, args=("claimer2", headers2))
    t1.start()
    t2.start()
    t1.join()
    t2.join()

    app.dependency_overrides.clear()

    codes = sorted(results.values())

    with test_engine.connect() as post_conn:
        _cleanup(post_conn)

    assert codes == [201, 409], f"Expected [201, 409] but got {codes}"


def test_claim_gift_on_archived_list(client, admin_user, admin_headers, shared_list, db):
    gift = Gift(list_id=shared_list.id, name="Archived Gift")
    db.add(gift)
    db.flush()

    shared_list.is_archived = True
    db.flush()

    response = client.post(
        f"/lists/{shared_list.id}/gifts/{gift.id}/claim",
        headers=admin_headers,
    )
    assert response.status_code == 400


def test_unclaim_gift_on_archived_list(client, admin_user, admin_headers, shared_list, db):
    gift = _claimed_gift(db, shared_list, "Claimed Archived Gift", admin_user)

    shared_list.is_archived = True
    db.flush()

    response = client.delete(
        f"/lists/{shared_list.id}/gifts/{gift.id}/claim",
        headers=admin_headers,
    )
    assert response.status_code == 400


# Purchase endpoint tests


def test_purchase_gift(client, admin_user, admin_headers, shared_list, db):
    gift = _claimed_gift(db, shared_list, "Purchased Gift", admin_user)

    response = client.post(
        f"/lists/{shared_list.id}/gifts/{gift.id}/purchase",
        headers=admin_headers,
    )
    assert response.status_code == 200
    data = response.json()
    assert data["purchased_at"] is not None
    assert data["claimed_by_me"] is True


def test_unpurchase_gift(client, admin_user, admin_headers, shared_list, db):
    gift = _claimed_gift(
        db, shared_list, "Was Purchased", admin_user, purchased_at=datetime.now(UTC)
    )

    response = client.delete(
        f"/lists/{shared_list.id}/gifts/{gift.id}/purchase",
        headers=admin_headers,
    )
    assert response.status_code == 200
    data = response.json()
    assert data["purchased_at"] is None


def test_purchase_gift_non_claimer_403(client, admin_user, member_headers, shared_list, db):
    gift = _claimed_gift(db, shared_list, "Not Your Claim", admin_user)

    response = client.post(
        f"/lists/{shared_list.id}/gifts/{gift.id}/purchase",
        headers=member_headers,
    )
    assert response.status_code == 403


def test_unpurchase_gift_non_claimer_403(client, admin_user, member_headers, shared_list, db):
    gift = _claimed_gift(
        db, shared_list, "Not Your Purchase", admin_user, purchased_at=datetime.now(UTC)
    )

    response = client.delete(
        f"/lists/{shared_list.id}/gifts/{gift.id}/purchase",
        headers=member_headers,
    )
    assert response.status_code == 403


def test_unclaim_clears_purchased_at(client, admin_user, admin_headers, shared_list, db):
    gift = _claimed_gift(
        db,
        shared_list,
        "Purchase Then Unclaim",
        admin_user,
        purchased_at=datetime.now(UTC),
    )

    response = client.delete(
        f"/lists/{shared_list.id}/gifts/{gift.id}/claim",
        headers=admin_headers,
    )
    assert response.status_code == 200
    data = response.json()
    assert data["claimed_by_me"] is False
    assert data["purchased_at"] is None


def test_purchase_gift_not_found(client, admin_headers, shared_list):
    response = client.post(
        f"/lists/{shared_list.id}/gifts/99999/purchase",
        headers=admin_headers,
    )
    assert response.status_code == 404


# --- what the claim cost (NEU-1268) ---


def test_purchase_records_what_it_cost(client, admin_user, admin_headers, shared_list, db):
    gift = _claimed_gift(db, shared_list, "Skillet", admin_user)

    response = client.post(
        f"/lists/{shared_list.id}/gifts/{gift.id}/purchase",
        headers=admin_headers,
        json={"amount_paid": "31.50"},
    )
    assert response.status_code == 200
    data = response.json()
    assert data["amount_paid"] == "31.50"
    assert data["purchased_at"] is not None


def test_purchase_without_an_amount_is_a_legitimate_skip(
    client, admin_user, admin_headers, shared_list, db
):
    """Skipping the amount is one click and leaves it null — a budget that is
    honest about being incomplete beats one padded with the owner's price."""
    gift = _claimed_gift(db, shared_list, "Skipped", admin_user)

    response = client.post(
        f"/lists/{shared_list.id}/gifts/{gift.id}/purchase",
        headers=admin_headers,
        json={},
    )
    assert response.status_code == 200
    assert response.json()["amount_paid"] is None


def test_unpurchase_leaves_the_amount_for_re_ticking(
    client, admin_user, admin_headers, shared_list, db
):
    gift = _claimed_gift(
        db,
        shared_list,
        "Bought Then Unticked",
        admin_user,
        purchased_at=datetime.now(UTC),
        amount_paid=Decimal("31.50"),
    )

    response = client.delete(
        f"/lists/{shared_list.id}/gifts/{gift.id}/purchase",
        headers=admin_headers,
    )
    assert response.status_code == 200
    data = response.json()
    assert data["purchased_at"] is None
    assert data["amount_paid"] == "31.50"


def test_unclaiming_takes_the_amount_with_it(client, admin_user, admin_headers, shared_list, db):
    """Unclaim deletes the row, so there is no explicit purchase reset to
    forget — and no orphaned spend left behind either (ADR 0003)."""
    gift = _claimed_gift(
        db,
        shared_list,
        "Handed Back",
        admin_user,
        purchased_at=datetime.now(UTC),
        amount_paid=Decimal("31.50"),
    )

    response = client.delete(
        f"/lists/{shared_list.id}/gifts/{gift.id}/claim",
        headers=admin_headers,
    )
    assert response.status_code == 200
    data = response.json()
    assert data["claimed_by_me"] is False
    assert data["purchased_at"] is None
    assert data["amount_paid"] is None

    db.expire_all()
    assert db.query(Claim).filter_by(gift_id=gift.id).one_or_none() is None


# --- multiple gifts (NEU-2662) ---
#
# The member owns `shared_list`. Three accounts can see it: the admin (A, via
# the conftest share) and B and C, added here. Built per test because nearly
# every test below claims, so none of it is read-only.


def _viewer(db, owner, gift_list, email, name):
    from app.dependencies import create_access_token
    from app.models.connection import Connection
    from app.models.list_share import ListShare
    from app.models.user import User

    user = User(email=email, name=name, role="member", password_hash="x")
    db.add(user)
    db.flush()
    db.add_all(
        [
            Connection(requester_id=user.id, addressee_id=owner.id, status="accepted"),
            ListShare(list_id=gift_list.id, user_id=user.id),
        ]
    )
    db.flush()
    return SimpleNamespace(
        user=user, headers={"Authorization": f"Bearer {create_access_token(user)}"}
    )


@pytest.fixture
def multi(db, member_user, admin_user, admin_headers, shared_list):
    card = Gift(list_id=shared_list.id, name="Gift card", is_multiple=True)
    db.add(card)
    db.flush()
    return SimpleNamespace(
        list=shared_list,
        gift=card,
        a=SimpleNamespace(user=admin_user, headers=admin_headers),
        b=_viewer(db, member_user, shared_list, "b@test.com", "B"),
        c=_viewer(db, member_user, shared_list, "c@test.com", "C"),
    )


def _url(world, suffix=""):
    return f"/lists/{world.list.id}/gifts/{world.gift.id}{suffix}"


def _as_seen_by(client, world, viewer):
    detail = client.get(f"/lists/{world.list.id}", headers=viewer.headers).json()
    return next(g for g in detail["gifts"] if g["id"] == world.gift.id)


def test_an_owner_can_mark_a_gift_multiple_and_unmark_it(client, member_headers, sample_list, db):
    created = client.post(
        f"/lists/{sample_list.id}/gifts",
        headers=member_headers,
        json={"name": "Gift card", "is_multiple": True},
    )
    assert created.status_code == 201
    assert created.json()["is_multiple"] is True

    detail = client.get(f"/lists/{sample_list.id}", headers=member_headers).json()
    assert detail["gifts"][0]["is_multiple"] is True

    gift_id = created.json()["id"]
    unticked = client.put(
        f"/lists/{sample_list.id}/gifts/{gift_id}",
        headers=member_headers,
        json={"is_multiple": False},
    )
    assert unticked.status_code == 200
    assert unticked.json()["is_multiple"] is False
    detail = client.get(f"/lists/{sample_list.id}", headers=member_headers).json()
    assert detail["gifts"][0]["is_multiple"] is False


def test_a_gift_is_ordinary_unless_marked(client, member_headers, sample_list):
    created = client.post(
        f"/lists/{sample_list.id}/gifts", headers=member_headers, json={"name": "Kettle"}
    )
    assert created.json()["is_multiple"] is False


def test_a_multiple_gift_stays_open_and_shows_only_a_count(client, multi):
    """Criterion 2: B learns that A claimed, and nothing about A's claim."""
    assert client.post(_url(multi, "/claim"), headers=multi.a.headers).status_code == 201
    bought = client.post(
        _url(multi, "/purchase"), headers=multi.a.headers, json={"amount_paid": "25.00"}
    )
    assert bought.status_code == 200

    seen_by_b = _as_seen_by(client, multi, multi.b)
    assert seen_by_b["is_multiple"] is True
    assert seen_by_b["claim_count"] == 1
    assert seen_by_b["claimed_by_me"] is False
    assert seen_by_b["claimed_at"] is None
    assert seen_by_b["purchased_at"] is None
    assert seen_by_b["amount_paid"] is None
    assert "claimed_by_id" not in seen_by_b

    claimed_by_b = client.post(_url(multi, "/claim"), headers=multi.b.headers)
    assert claimed_by_b.status_code == 201
    assert claimed_by_b.json()["claim_count"] == 2
    assert claimed_by_b.json()["claimed_by_me"] is True
    assert _as_seen_by(client, multi, multi.a)["claim_count"] == 2
    assert _as_seen_by(client, multi, multi.b)["claim_count"] == 2


def test_a_second_account_cannot_claim_an_ordinary_gift(client, multi, db):
    multi.gift.is_multiple = False
    db.flush()
    assert client.post(_url(multi, "/claim"), headers=multi.a.headers).status_code == 201

    response = client.post(_url(multi, "/claim"), headers=multi.b.headers)
    assert response.status_code == 409
    assert response.json()["detail"] == "Gift already claimed."


def test_an_account_cannot_claim_a_multiple_gift_twice(client, multi):
    assert client.post(_url(multi, "/claim"), headers=multi.a.headers).status_code == 201

    response = client.post(_url(multi, "/claim"), headers=multi.a.headers)
    assert response.status_code == 409
    assert response.json()["detail"] == "You have already claimed this gift."


def test_unclaiming_a_multiple_gift_leaves_the_other_claim_alone(client, multi, db):
    """Criterion 6: every claim action acts on the caller's own claim."""
    client.post(_url(multi, "/claim"), headers=multi.a.headers)
    client.post(_url(multi, "/claim"), headers=multi.b.headers)
    client.post(_url(multi, "/purchase"), headers=multi.b.headers, json={"amount_paid": "40.00"})

    # A ticking and unticking bought never touches B's claim.
    client.post(_url(multi, "/purchase"), headers=multi.a.headers, json={"amount_paid": "10.00"})
    client.delete(_url(multi, "/purchase"), headers=multi.a.headers)

    released = client.delete(_url(multi, "/claim"), headers=multi.a.headers)
    assert released.status_code == 200
    assert released.json()["claim_count"] == 1
    assert released.json()["claimed_by_me"] is False

    seen_by_b = _as_seen_by(client, multi, multi.b)
    assert seen_by_b["claim_count"] == 1
    assert seen_by_b["claimed_by_me"] is True
    assert seen_by_b["purchased_at"] is not None
    assert seen_by_b["amount_paid"] == "40.00"

    db.expire_all()
    claims = db.query(Claim).filter_by(gift_id=multi.gift.id).all()
    assert [c.user_id for c in claims] == [multi.b.user.id]


def test_unmarking_a_claimed_multiple_gift_keeps_its_claims_and_closes_it(
    client, member_headers, multi, db
):
    """Criterion 7: the owner's answer never depends on the claims, the claims
    stand, and nobody new can claim."""
    client.post(_url(multi, "/claim"), headers=multi.a.headers)
    client.post(_url(multi, "/claim"), headers=multi.b.headers)
    unclaimed = Gift(list_id=multi.list.id, name="Plain")
    db.add(unclaimed)
    db.flush()

    unmarked = client.put(_url(multi), headers=member_headers, json={"is_multiple": False})
    untouched = client.put(
        f"/lists/{multi.list.id}/gifts/{unclaimed.id}",
        headers=member_headers,
        json={"is_multiple": False},
    )
    assert unmarked.status_code == 200
    assert set(unmarked.json()) == set(untouched.json())

    db.expire_all()
    assert db.query(Claim).filter_by(gift_id=multi.gift.id).count() == 2

    refused = client.post(_url(multi, "/claim"), headers=multi.c.headers)
    assert refused.status_code == 409
    seen_by_c = _as_seen_by(client, multi, multi.c)
    assert seen_by_c["claim_count"] == 2
    assert seen_by_c["claimed_by_me"] is False
    assert seen_by_c["is_multiple"] is False


def test_marking_a_claimed_ordinary_gift_multiple_opens_it(client, member_headers, multi, db):
    """Criterion 8."""
    multi.gift.is_multiple = False
    db.flush()
    client.post(_url(multi, "/claim"), headers=multi.a.headers)

    assert (
        client.put(_url(multi), headers=member_headers, json={"is_multiple": True}).status_code
        == 200
    )

    assert client.post(_url(multi, "/claim"), headers=multi.b.headers).status_code == 201


def test_claimed_count_counts_claimed_gifts_not_claims(client, multi, db):
    """Criterion 10: one multiple gift claimed three times, nine unclaimed."""
    db.add_all([Gift(list_id=multi.list.id, name=f"Unclaimed {i}") for i in range(9)])
    db.flush()
    for viewer in (multi.a, multi.b, multi.c):
        assert client.post(_url(multi, "/claim"), headers=viewer.headers).status_code == 201

    rows = client.get("/lists?filter=shared", headers=multi.c.headers).json()
    row = next(r for r in rows if r["id"] == multi.list.id)
    assert row["gift_count"] == 10
    assert row["claimed_count"] == 1
    assert row["my_unpurchased_claim_count"] == 1


def test_each_claimers_folder_tab_shows_and_counts_only_their_own_claim(client, multi, db):
    """Criterion 11, the folder half; the occasion half is in test_claims.py."""
    from app.models.folder import Folder
    from app.models.folder_item import FolderItem

    folders = {}
    for viewer, amount in ((multi.a, "25.00"), (multi.b, "40.00")):
        folder = Folder(name="Shopping", owner_id=viewer.user.id)
        db.add(folder)
        db.flush()
        db.add(FolderItem(folder_id=folder.id, list_id=multi.list.id))
        db.flush()
        folders[viewer.user.id] = folder
        client.post(_url(multi, "/claim"), headers=viewer.headers)
        client.post(_url(multi, "/purchase"), headers=viewer.headers, json={"amount_paid": amount})

    for viewer, amount in ((multi.a, "25.00"), (multi.b, "40.00")):
        tab = client.get(
            f"/folders/{folders[viewer.user.id].id}/shopping", headers=viewer.headers
        ).json()
        assert [(item["gift_id"], item["amount_paid"]) for item in tab["items"]] == [
            (multi.gift.id, amount)
        ]
        assert tab["budget"]["spent"] == amount
        assert tab["budget"]["total_count"] == 1
