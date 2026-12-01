from collections.abc import Sequence

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models.gift import Gift
from app.models.list_section import ListSection


def get_section(db: Session, section_id: int) -> ListSection | None:
    return db.get(ListSection, section_id)


def get_sections_for_list(db: Session, list_id: int) -> list[ListSection]:
    return list(db.execute(select(ListSection).where(ListSection.list_id == list_id)).scalars())


def next_position(db: Session, list_id: int) -> int:
    """One past the list's last section, so a new section lands last. 0 for a
    list with none."""
    last = db.execute(
        select(func.max(ListSection.position)).where(ListSection.list_id == list_id)
    ).scalar()
    return 0 if last is None else last + 1


def add_section(db: Session, section: ListSection) -> bool:
    """Insert a new section. False when `uq_list_sections_list_name` refuses
    it: a race the service's own check lost to an exact duplicate.

    A SAVEPOINT, so the refusal unwinds this insert and nothing else."""
    try:
        with db.begin_nested():
            db.add(section)
            db.flush()
    except IntegrityError:
        return False
    return True


def rename_section(db: Session, section: ListSection, name: str) -> bool:
    """Rename a section. False when `uq_list_sections_list_name` refuses it, as
    for `add_section`.

    The name is set *inside* the SAVEPOINT: `begin_nested` flushes pending
    changes before it opens one, so a name set beforehand would be written
    outside it, and a refusal would take the caller's whole transaction down."""
    try:
        with db.begin_nested():
            section.name = name
            db.flush()
    except IntegrityError:
        return False
    return True


def gifts_in_section(db: Session, section_id: int) -> list[Gift]:
    """The section's gifts in the order they hold, `(position, id)`."""
    return list(
        db.execute(
            select(Gift).where(Gift.section_id == section_id).order_by(Gift.position, Gift.id)
        ).scalars()
    )


def delete_section(db: Session, section: ListSection) -> None:
    db.delete(section)
    db.flush()


def set_positions(db: Session, sections: Sequence[ListSection]) -> None:
    """Number `sections` 0..n-1 in the order given. The arrangement write is
    the only caller: a section is otherwise only ever created last (ADR 0019)."""
    for position, section in enumerate(sections):
        section.position = position
    db.flush()
