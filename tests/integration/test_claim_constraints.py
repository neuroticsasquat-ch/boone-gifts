"""The claim constraints decide a claim race, not the service (ADR 0018).

`claim_gift` checks before it inserts, but only to give its refusals in the
right order. These tests go straight to `create_claim`, skipping that check, to
show the database still refuses what the service would: a second exclusive
claim on one gift, and a second claim by one account on any gift.
"""

from types import SimpleNamespace

import pytest

from app.claims import repository as claims_repo
from app.models.claim import Claim
from app.models.gift import Gift
from app.models.gift_list import GiftList
from app.models.user import User


@pytest.fixture
def world(db):
    owner, a, b = (
        User(email=f"{name}@test.com", name=name, role="member", password_hash="x")
        for name in ("owner", "a", "b")
    )
    db.add_all([owner, a, b])
    db.flush()
    gift_list = GiftList(name="Wishlist", owner_id=owner.id)
    db.add(gift_list)
    db.flush()
    gift = Gift(list_id=gift_list.id, name="Gift card")
    db.add(gift)
    db.flush()
    return SimpleNamespace(gift=gift, a=a, b=b)


def _stored(db, gift):
    return db.query(Claim).filter_by(gift_id=gift.id).count()


def test_two_exclusive_claims_on_one_gift_store_exactly_one(db, world):
    """Criterion 4: the race on an ordinary gift is still decided here."""
    won = claims_repo.create_claim(db, world.gift.id, world.a.id, is_exclusive=True)
    lost = claims_repo.create_claim(db, world.gift.id, world.b.id, is_exclusive=True)

    assert won is not None
    assert lost is None
    assert _stored(db, world.gift) == 1


def test_one_account_cannot_hold_two_claims_on_a_gift(db, world):
    """Criterion 5, at the constraint: true whatever the gift's setting."""
    first = claims_repo.create_claim(db, world.gift.id, world.a.id, is_exclusive=False)
    second = claims_repo.create_claim(db, world.gift.id, world.a.id, is_exclusive=False)

    assert first is not None
    assert second is None
    assert _stored(db, world.gift) == 1


def test_shared_claims_from_different_accounts_both_stand(db, world):
    """What a multiple gift is for."""
    assert claims_repo.create_claim(db, world.gift.id, world.a.id, is_exclusive=False)
    assert claims_repo.create_claim(db, world.gift.id, world.b.id, is_exclusive=False)
    assert _stored(db, world.gift) == 2


def test_losing_unwinds_only_the_losing_insert(db, world):
    """The savepoint keeps the caller's transaction usable after a loss."""
    claims_repo.create_claim(db, world.gift.id, world.a.id, is_exclusive=True)
    claims_repo.create_claim(db, world.gift.id, world.b.id, is_exclusive=True)

    world.gift.name = "Still writable"
    db.flush()
    assert claims_repo.get_user_claim_for_gift(db, world.gift.id, world.a.id) is not None
