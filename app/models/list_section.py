from datetime import datetime

from sqlalchemy import ForeignKey, String, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class ListSection(Base):
    """A named group of gifts on one list, made by its owner (NEU-2672).

    A gift is in one section or in none (`gifts.section_id`, null meaning
    *unsectioned*). Sections belong to the list's arrangement, so they are the
    owner's to make and order, and everyone the list is shared with reads them
    (ADR 0019)."""

    __tablename__ = "list_sections"
    # Backs exact duplicates only. Names are unique ignoring case, and that is
    # the service's rule: a case-insensitive index is dialect-specific (ADR 0019).
    __table_args__ = (UniqueConstraint("list_id", "name", name="uq_list_sections_list_name"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    list_id: Mapped[int] = mapped_column(ForeignKey("lists.id"), index=True)
    name: Mapped[str] = mapped_column(String(100))
    # Where the section sits among the list's sections, 0-based. Read order is
    # `(position, id)`, with no unique constraint, as for `gifts.position`.
    position: Mapped[int] = mapped_column(default=0)
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(server_default=func.now(), onupdate=func.now())
