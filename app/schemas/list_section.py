from typing import Annotated

from pydantic import BaseModel, StringConstraints

# Trimmed before the length is checked, so "   " is blank and refused (422).
# Uniqueness within the list, ignoring case, is the service's rule (ADR 0019).
SectionName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]


class ListSectionWrite(BaseModel):
    """`POST /lists/{id}/sections` and `PUT /lists/{id}/sections/{section_id}`."""

    name: SectionName


class ListSectionRead(BaseModel):
    """A section as every reader of the list sees it. It carries no gifts:
    each gift names its own `section_id`, and the list detail's `gifts` already
    read in the arrangement."""

    id: int
    name: str

    model_config = {"from_attributes": True}
