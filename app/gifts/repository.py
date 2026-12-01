from collections.abc import Sequence

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models.gift import Gift


def next_position(db: Session, list_id: int, section_id: int | None = None) -> int:
    """One past the last gift in a group of the list's arrangement — the
    section `section_id`, or the unsectioned gifts when it is None — so a gift
    added or moved there lands at the bottom. 0 for an empty group."""
    in_group = Gift.section_id.is_(None) if section_id is None else Gift.section_id == section_id
    last = db.execute(
        select(func.max(Gift.position)).where(Gift.list_id == list_id, in_group)
    ).scalar()
    return 0 if last is None else last + 1


def create_gift(
    db: Session,
    list_id: int,
    name: str,
    description: str | None,
    url: str | None,
    price=None,
    is_multiple: bool = False,
    section_id: int | None = None,
) -> Gift:
    gift = Gift(
        list_id=list_id,
        name=name,
        description=description,
        url=url,
        price=price,
        is_multiple=is_multiple,
        section_id=section_id,
        position=next_position(db, list_id, section_id),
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


def place_gifts(db: Session, gifts: Sequence[Gift], section_id: int | None) -> None:
    """Put `gifts` in one group — the section `section_id`, or the unsectioned
    gifts when it is None — numbered 0..n-1 in the order given. The arrangement
    write is the only caller (ADR 0019)."""
    for position, gift in enumerate(gifts):
        gift.section_id = section_id
        gift.position = position
    db.flush()
