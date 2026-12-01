from collections.abc import Sequence

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models.gift import Gift


def next_position(db: Session, list_id: int) -> int:
    """One past the last gift in the list's arrangement, so a new gift lands at
    the bottom. 0 for an empty list."""
    last = db.execute(select(func.max(Gift.position)).where(Gift.list_id == list_id)).scalar()
    return 0 if last is None else last + 1


def create_gift(
    db: Session,
    list_id: int,
    name: str,
    description: str | None,
    url: str | None,
    price=None,
    is_multiple: bool = False,
) -> Gift:
    gift = Gift(
        list_id=list_id,
        name=name,
        description=description,
        url=url,
        price=price,
        is_multiple=is_multiple,
        position=next_position(db, list_id),
    )
    db.add(gift)
    db.flush()
    return gift


def get_gift_by_id(db: Session, gift_id: int) -> Gift | None:
    return db.get(Gift, gift_id)


def update_gift(db: Session, gift: Gift, updates: dict) -> Gift:
    for field, value in updates.items():
        setattr(gift, field, value)
    db.flush()
    return gift


def delete_gift(db: Session, gift: Gift) -> None:
    db.delete(gift)
    db.flush()


def set_positions(db: Session, gifts: Sequence[Gift]) -> None:
    """Number `gifts` 0..n-1 in the order given. The arrangement write is the
    only caller: nothing else moves a gift that already exists (ADR 0019)."""
    for position, gift in enumerate(gifts):
        gift.position = position
    db.flush()
