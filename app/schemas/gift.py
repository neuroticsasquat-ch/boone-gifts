from pydantic import BaseModel

from app.schemas.money import MoneyInput


class GiftCreate(BaseModel):
    name: str
    description: str | None = None
    url: str | None = None
    price: MoneyInput | None = None
    is_multiple: bool = False
    # Omitted or null: unsectioned. Either way the gift lands last in its group.
    section_id: int | None = None


class GiftUpdate(BaseModel):
    name: str | None = None
    description: str | None = None
    url: str | None = None
    price: MoneyInput | None = None
    is_multiple: bool | None = None
    # Read with `exclude_unset`: omitted leaves the gift where it is, an
    # explicit null makes it unsectioned. A changed section lands the gift last
    # in its new group; an unchanged one leaves `position` alone.
    section_id: int | None = None
