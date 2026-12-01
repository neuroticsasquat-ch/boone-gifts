from datetime import datetime
from decimal import Decimal
from typing import TYPE_CHECKING

from sqlalchemy import Boolean, ForeignKey, Numeric, String, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base

if TYPE_CHECKING:
    from app.models.claim import Claim


class Gift(Base):
    __tablename__ = "gifts"

    id: Mapped[int] = mapped_column(primary_key=True)
    list_id: Mapped[int] = mapped_column(ForeignKey("lists.id"))
    name: Mapped[str] = mapped_column(String(255))
    description: Mapped[str | None] = mapped_column(String(500), default=None)
    url: Mapped[str | None] = mapped_column(String(2048), default=None)
    # The *owner's* asking price, public to everyone who can see the list. What
    # a claimer actually spent is `claims.amount_paid`, and is private to them.
    price: Mapped[Decimal | None] = mapped_column(Numeric(10, 2), default=None)
    # The owner's setting: a multiple gift stays open to claim after it is
    # claimed (NEU-2662). It is not claim state — the owner sets it and reads it
    # back — and changing it never consults the claims the gift holds.
    is_multiple: Mapped[bool] = mapped_column(Boolean, default=False)
    # Where the owner put this gift in their list's arrangement, 0-based (ADR
    # 0019). Read order is `(position, id)`: there is no unique constraint, so
    # a tie means "in the order they were added". Only two things write it —
    # creating a gift, which appends it (`app/gifts/repository.py`), and the
    # owner's whole arrangement write. No claim, purchase or share ever moves
    # a gift (CONTEXT.md invariant 12). The default only serves rows built
    # outside the service, such as test and seed fixtures.
    position: Mapped[int] = mapped_column(default=0)
    # The section this gift sits in, or None for an *unsectioned* gift, which
    # reads first (NEU-2672). `position` counts within this group. Moved only by
    # the owner: through the gift form, which lands the gift last in its new
    # group, and through the arrangement write.
    section_id: Mapped[int | None] = mapped_column(
        ForeignKey("list_sections.id"), default=None, index=True
    )
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(server_default=func.now(), onupdate=func.now())

    # There is deliberately no claim state on this row (ADR 0003) — it is the
    # row the list's owner reads. The claims hang off it instead, and only
    # viewer-facing schemas ever look through this relationship. A list, since
    # a multiple gift may hold several (ADR 0018).
    claims: Mapped[list[Claim]] = relationship(
        "Claim", lazy="selectin", cascade="all, delete-orphan"
    )
