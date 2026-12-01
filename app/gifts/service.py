from datetime import UTC, datetime

from sqlalchemy.orm import Session

from app.claims import repository as claims_repo
from app.claims import service as claim_service
from app.gifts import repository as repo
from app.lists import repository as list_repo
from app.models.claim import Claim
from app.models.gift import Gift
from app.models.user import User
from app.schemas.gift_list import GiftClaimRead, GiftRead
from app.sections import service as section_service
from app.services.exceptions import BadRequestError, ConflictError, ForbiddenError, NotFoundError


def _get_gift_for_list(db: Session, gift_id: int, list_id: int) -> Gift:
    gift = repo.get_gift_by_id(db, gift_id)
    if gift is None or gift.list_id != list_id:
        raise NotFoundError("Gift not found.")
    return gift


def _get_own_claim(db: Session, gift: Gift, user_id: int, action: str) -> Claim:
    """The caller's own claim on the gift — never anyone else's, however many
    claims a multiple gift holds."""
    claim = claims_repo.get_user_claim_for_gift(db, gift.id, user_id)
    if claim is None:
        raise ForbiddenError(f"Only the claimer can {action}.")
    return claim


def _for_viewer[S: GiftRead](gift: Gift, user_id: int, schema: type[S] = GiftRead) -> S:
    """The gift as `user_id` sees it. `GiftRead` is viewer-relative and refuses
    to validate without being told who is asking, and FastAPI's
    `response_model` validation has no context to give — so the claim
    endpoints are handed a built schema rather than the ORM row, the same move
    `app/lists/service.py:to_summary` makes for list rows."""
    return schema.model_validate(gift, context={"viewer_id": user_id})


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
    """Add a gift, last in its group: the section `section_id`, or the
    unsectioned gifts when it is None. `is_multiple` is the owner's setting and
    never consults claims — a new gift has none, but `update_gift` holds the
    same line.

    Raises:
        BadRequestError: `section_id` names a section that is not on this list.
    """
    if section_id is not None:
        section_service.require_section_on_list(db, list_id, section_id)
    return repo.create_gift(db, list_id, name, description, url, price, is_multiple, section_id)


def update_gift(db: Session, gift_id: int, list_id: int, updates: dict) -> Gift:
    """Edit a gift, `is_multiple` included, in either direction at any time.

    The outcome never depends on the claims the gift holds (ADR 0018): refusing
    to unmark a gift two people have claimed, or warning about it, would tell
    the owner that two people have claimed it. Claims already made stand —
    an unmarked gift that holds claims simply takes no new one.

    `updates` is `model_dump(exclude_unset=True)`. A `section_id` that differs
    from the gift's moves it to the bottom of that group (None: the unsectioned
    gifts); an absent or unchanged one leaves `position` alone, so editing a
    gift's name never moves it (NEU-2672).

    Raises:
        NotFoundError: No such gift on this list.
        BadRequestError: `section_id` names a section that is not on this list.
    """
    gift = _get_gift_for_list(db, gift_id, list_id)
    updates = dict(updates)
    if "section_id" in updates:
        section_id = updates["section_id"]
        if section_id == gift.section_id:
            del updates["section_id"]
        else:
            if section_id is not None:
                section_service.require_section_on_list(db, list_id, section_id)
            updates["position"] = repo.next_position(db, list_id, section_id)
    return repo.update_gift(db, gift, updates)


def delete_gift(db: Session, gift_id: int, list_id: int) -> None:
    gift = _get_gift_for_list(db, gift_id, list_id)
    if claims_repo.gift_has_claims(db, gift_id):
        raise ConflictError("This gift has been claimed by someone and cannot be deleted.")
    repo.delete_gift(db, gift)


def claim_gift(
    db: Session,
    gift_id: int,
    list_id: int,
    owner_id: int,
    user: User,
    occasion_id: int | None = None,
    occasion_provided: bool = False,
) -> GiftClaimRead:
    """Claim a gift and file it under an occasion.

    The claim rules that predate filing all take precedence, so a gift the
    caller may not claim answers 409 whatever the filing would have been. The
    filing is resolved *before* the insert: the one case that refuses the claim
    outright must leave no claim row behind (NEU-1269 §3.1).

    Who may claim (NEU-2662): nobody who already holds a claim on the gift; on
    an ordinary gift, nobody once anyone holds one; on a multiple gift, anyone
    else. "Ordinary" is the gift's setting *now* — a gift unmarked after it was
    claimed several times holds those claims and takes no new one.
    """
    if owner_id == user.id:
        raise ForbiddenError("Cannot claim your own gift.")
    gift = _get_gift_for_list(db, gift_id, list_id)
    gift_list = list_repo.get_list_by_id(db, list_id)
    if gift_list is None:
        # Unreachable while gifts.list_id is a foreign key, but the filing
        # resolution below dereferences the row, so narrow it here rather than
        # leaving a half-honoured None check behind.
        raise NotFoundError("Gift not found.")
    if gift_list.is_archived:
        raise BadRequestError("Cannot claim gifts on an archived list.")
    if claims_repo.get_user_claim_for_gift(db, gift_id, user.id) is not None:
        raise ConflictError("You have already claimed this gift.")
    if not gift.is_multiple and claims_repo.gift_has_claims(db, gift_id):
        raise ConflictError("Gift already claimed.")

    filed_under = claim_service.resolve_filing(db, gift_list, user, occasion_id, occasion_provided)
    claim = claims_repo.create_claim(
        db, gift_id, user.id, filed_under, is_exclusive=not gift.is_multiple
    )
    if claim is None:
        # The pre-checks above are for precedence, not for correctness: the
        # constraints are still what decide the winner of a claim race
        # (ADR 0018). A double-submit by the caller loses on
        # `uq_claims_gift_user`, and is told so in its own words.
        if claims_repo.get_user_claim_for_gift(db, gift_id, user.id) is not None:
            raise ConflictError("You have already claimed this gift.")
        raise ConflictError("Gift already claimed.")
    db.refresh(gift)
    return _for_viewer(gift, user.id, GiftClaimRead)


def unclaim_gift(db: Session, gift_id: int, list_id: int, user_id: int) -> GiftRead:
    """Release a claim. The row goes, so the purchase and the amount paid go
    with it — there is no purchase state left over to reset."""
    gift = _get_gift_for_list(db, gift_id, list_id)
    gift_list = list_repo.get_list_by_id(db, list_id)
    if gift_list and gift_list.is_archived:
        raise BadRequestError("Cannot unclaim gifts on an archived list.")
    claim = _get_own_claim(db, gift, user_id, "unclaim")
    claims_repo.delete_claim(db, claim)
    db.refresh(gift)
    return _for_viewer(gift, user_id)


def purchase_gift(db: Session, gift_id: int, list_id: int, user_id: int, updates: dict) -> GiftRead:
    """Mark a claim purchased, optionally recording what it cost.

    `updates` is `model_dump(exclude_unset=True)`: an absent `amount_paid` keeps
    whatever is already recorded, which is what makes unticking and re-ticking
    non-destructive. Skipping the amount is a legitimate answer, so an explicit
    null clears it.
    """
    gift = _get_gift_for_list(db, gift_id, list_id)
    claim = _get_own_claim(db, gift, user_id, "mark as purchased")
    updates = dict(updates)
    updates["purchased_at"] = datetime.now(UTC)
    claims_repo.update_claim(db, claim, updates)
    db.refresh(gift)
    return _for_viewer(gift, user_id)


def unpurchase_gift(db: Session, gift_id: int, list_id: int, user_id: int) -> GiftRead:
    """Untick purchased. `amount_paid` deliberately stays: the claim is still
    standing, and re-ticking should not make the user retype what they paid."""
    gift = _get_gift_for_list(db, gift_id, list_id)
    claim = _get_own_claim(db, gift, user_id, "unmark as purchased")
    claims_repo.update_claim(db, claim, {"purchased_at": None})
    db.refresh(gift)
    return _for_viewer(gift, user_id)
