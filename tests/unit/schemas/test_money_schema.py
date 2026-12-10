from decimal import Decimal

import pytest
from pydantic import ValidationError

from app.schemas.budget import BudgetWrite
from app.schemas.claim import ClaimUpdate, PurchaseCreate
from app.schemas.gift import GiftCreate, GiftUpdate

# Every schema a person types an amount into, as (build, read) pairs.
MONEY_FIELDS = [
    pytest.param(
        lambda v: GiftCreate(name="perfume", price=v), lambda m: m.price, id="GiftCreate.price"
    ),
    pytest.param(lambda v: GiftUpdate(price=v), lambda m: m.price, id="GiftUpdate.price"),
    pytest.param(
        lambda v: PurchaseCreate(amount_paid=v),
        lambda m: m.amount_paid,
        id="PurchaseCreate.amount_paid",
    ),
    pytest.param(
        lambda v: ClaimUpdate(amount_paid=v), lambda m: m.amount_paid, id="ClaimUpdate.amount_paid"
    ),
    pytest.param(lambda v: BudgetWrite(amount=v), lambda m: m.amount, id="BudgetWrite.amount"),
]


@pytest.mark.parametrize(("build", "read"), MONEY_FIELDS)
@pytest.mark.parametrize(
    ("typed", "expected"),
    [
        ("120", Decimal("120")),
        ("$120", Decimal("120")),
        ("$1,200.50", Decimal("1200.50")),
        ("  $ 24.99 ", Decimal("24.99")),
        (19.5, Decimal("19.5")),
    ],
)
def test_amount_accepts_the_way_people_type_it(build, read, typed, expected):
    assert read(build(typed)) == expected


@pytest.mark.parametrize(("build", "read"), MONEY_FIELDS)
@pytest.mark.parametrize("typed", ["about 50", "120$$", "", "€120"])
def test_amount_that_is_still_not_a_number_is_refused(build, read, typed):
    with pytest.raises(ValidationError):
        build(typed)


@pytest.mark.parametrize("schema", [GiftUpdate, PurchaseCreate, ClaimUpdate])
def test_explicit_null_amount_stays_null(schema):
    field = "price" if schema is GiftUpdate else "amount_paid"
    assert getattr(schema(**{field: None}), field) is None


def test_budget_target_keeps_its_bounds_after_stripping():
    with pytest.raises(ValidationError):
        BudgetWrite(amount="-$5")
    with pytest.raises(ValidationError):
        BudgetWrite(amount="$1.005")
