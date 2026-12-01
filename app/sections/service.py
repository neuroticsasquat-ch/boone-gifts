"""A list's sections: named groups of its gifts, made by the owner (NEU-2672).

Every write here is the owner's (the router is `OwnedList`-gated). Deleting a
section never deletes a gift: gifts carry claims the owner cannot see, and a
heading is not worth one of them (ADR 0019).
"""

from sqlalchemy.orm import Session

from app.gifts import repository as gift_repo
from app.models.gift_list import GiftList
from app.models.list_section import ListSection
from app.sections import repository as repo
from app.services.exceptions import BadRequestError, ConflictError, NotFoundError

SECTION_NOT_ON_LIST_MESSAGE = "That section is not on this list."


def _name_taken_message(name: str) -> str:
    return f"This list already has a section called {name}."


def _get_section_for_list(db: Session, list_id: int, section_id: int) -> ListSection:
    section = repo.get_section(db, section_id)
    if section is None or section.list_id != list_id:
        raise NotFoundError("Section not found.")
    return section


def require_section_on_list(db: Session, list_id: int, section_id: int) -> None:
    """Refuse a gift write naming a section that is not on the gift's list.

    A 400 rather than the 404 the section endpoints give: the gift is the thing
    addressed, and the section is a bad value in its body.

    Raises:
        BadRequestError: No such section, or it is on another list.
    """
    section = repo.get_section(db, section_id)
    if section is None or section.list_id != list_id:
        raise BadRequestError(SECTION_NOT_ON_LIST_MESSAGE)


def _refuse_taken_name(db: Session, list_id: int, name: str, renaming_id: int | None) -> None:
    """Names are unique within a list ignoring case, which is this rule's alone:
    `uq_list_sections_list_name` only catches exact duplicates (ADR 0019). A
    section may take its own name in another case."""
    key = name.casefold()
    for other in repo.get_sections_for_list(db, list_id):
        if other.id != renaming_id and other.name.casefold() == key:
            raise ConflictError(_name_taken_message(other.name))


def create_section(db: Session, gift_list: GiftList, name: str) -> ListSection:
    """Add a section, last among the list's sections.

    Raises:
        ConflictError: The list already has a section by that name, in any case.
    """
    _refuse_taken_name(db, gift_list.id, name, renaming_id=None)
    section = ListSection(
        list_id=gift_list.id, name=name, position=repo.next_position(db, gift_list.id)
    )
    if not repo.add_section(db, section):
        raise ConflictError(_name_taken_message(name))
    db.expire(gift_list, ["sections"])
    return section


def rename_section(db: Session, gift_list: GiftList, section_id: int, name: str) -> ListSection:
    """Rename a section. Its place and its gifts are untouched.

    Raises:
        NotFoundError: No such section on this list.
        ConflictError: Another section on the list has that name, in any case.
    """
    section = _get_section_for_list(db, gift_list.id, section_id)
    _refuse_taken_name(db, gift_list.id, name, renaming_id=section.id)
    if not repo.rename_section(db, section, name):
        raise ConflictError(_name_taken_message(name))
    return section


def delete_section(db: Session, gift_list: GiftList, section_id: int) -> None:
    """Delete a section. Its gifts become unsectioned, appended to the bottom of
    that group in the order they held in the section.

    Raises:
        NotFoundError: No such section on this list.
    """
    section = _get_section_for_list(db, gift_list.id, section_id)
    start = gift_repo.next_position(db, gift_list.id, None)
    for offset, gift in enumerate(repo.gifts_in_section(db, section.id)):
        gift.section_id = None
        gift.position = start + offset
    # The gifts let go of the section before it goes: under PRAGMA
    # foreign_keys=ON the delete is refused while any gift still points at it.
    db.flush()
    repo.delete_section(db, section)
    db.expire(gift_list, ["sections"])
