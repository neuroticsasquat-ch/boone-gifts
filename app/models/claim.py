from datetime import datetime
from decimal import Decimal

from sqlalchemy import ForeignKey, Index, Numeric, UniqueConstraint, text
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class Claim(Base):
    """One account's private intent to buy a gift, with what it cost.

    The claim used to be three columns on `gifts` — the row the list's *owner*
    reads — which made owner-blindness serializer discipline rather than
    structure, and had already leaked once (ADR 0003). It lives here now, so an
    owner-facing response has nothing claim-shaped to forget.

    `occasion_id` is not "which occasion this gift was claimed for": a claim is
    a single global fact about a gift. It is the claimer's own private filing of
    their spend, so it lands in exactly one budget, and is deliberately stored
    rather than derived from the share — a budget whose history rewrites itself
    when someone revokes a share or archives an occasion is worse than no
    budget. Filing is resolved when the claim is made (NEU-1269); every claim
    written here files under null.

    A gift holds one claim per account, and an ordinary gift holds one claim in
    all; a multiple gift may hold several (NEU-2662, ADR 0018). Both rules are
    constraints rather than service checks, because the database is what decides
    a claim race: `uq_claims_gift_user` stops an account claiming a gift twice,
    and the partial index `uq_claims_gift_exclusive` stops two exclusive claims
    standing on one gift.
    """

    __tablename__ = "claims"
    __table_args__ = (
        UniqueConstraint("gift_id", "user_id", name="uq_claims_gift_user"),
        Index(
            "uq_claims_gift_exclusive",
            "gift_id",
            unique=True,
            sqlite_where=text("is_exclusive"),
            postgresql_where=text("is_exclusive"),
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    # Not unique on its own: a multiple gift may carry a claim from each of
    # several accounts. Uniqueness is per account, and — through the partial
    # index above — per gift only among exclusive claims.
    gift_id: Mapped[int] = mapped_column(ForeignKey("gifts.id"))
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    occasion_id: Mapped[int | None] = mapped_column(
        ForeignKey("occasions.id"), default=None, index=True
    )
    # True when the gift was ordinary at the moment of claiming. It records how
    # the claim was made, not what the gift is now: the owner may change the
    # setting later, and a claim's meaning is not rewritten by that (ADR 0018).
    is_exclusive: Mapped[bool] = mapped_column()
    claimed_at: Mapped[datetime] = mapped_column()
    purchased_at: Mapped[datetime | None] = mapped_column(default=None)
    # What the *claimer* spent, as opposed to `gifts.price`, which is the
    # owner's asking price and is public to everyone who can see the list.
    amount_paid: Mapped[Decimal | None] = mapped_column(Numeric(10, 2), default=None)
