# ADR 0018 — A claim records whether it is exclusive

**Status:** Accepted (2026-11-30)
**Ticket:** [NEU-2662](https://linear.app/neuroticsasquatch/issue/NEU-2662)
**Spec:** [`docs/specs/NEU-2662-a-gift-can-be-claimed-by-more-than-one-person.md`](../specs/NEU-2662-a-gift-can-be-claimed-by-more-than-one-person.md)
**Amends:** [ADR 0003 — Claims are their own table](0003-claims-are-their-own-table.md)

## Context

ADR 0003 gave `claims` a `unique (gift_id)` constraint and said so plainly: it "hard-codes one
claimer per gift", and relaxing it later would be "a constraint change rather than a redesign".

NEU-2662 is that change. An owner can mark a gift as a **multiple gift** — a gift card is the usual
case — and it then stays open to claim after it is claimed. Each account may still claim it once.

The constraint did two jobs, and only one of them is going away:

1. It stopped a gift holding two claims. A multiple gift must now be allowed to.
2. It **decided a claim race**. `create_claim` inserts and treats an `IntegrityError` as "somebody
   else got there first" (`app/claims/repository.py`), because checking first and inserting second
   leaves a window in which both callers win. That is still wanted for every ordinary gift, and an
   ordinary gift is still almost every gift.

Whether a gift is multiple is a column on `gifts`. A uniqueness rule on `claims` cannot read it.

## Decision

**Each claim records whether it was made on an ordinary gift, and the database enforces one rule
per constraint.**

```
gifts
  is_multiple   boolean, not null, default false   -- the owner's setting

claims
  is_exclusive  boolean, not null                  -- true when the gift was not multiple at claim time

  unique (gift_id, user_id)                        -- one claim per account per gift, always
  unique (gift_id) where is_exclusive              -- one exclusive claim per gift
```

`unique (gift_id)` is dropped. Every claim that existed before this change is exclusive.

A claim on an ordinary gift is written with `is_exclusive = true`, so two of them on one gift
collide in the partial index and the loser is told 409, exactly as before. A claim on a multiple
gift is written with `is_exclusive = false` and collides only with the same account claiming twice.

The service still checks before it inserts — "does this account already hold one", and on an
ordinary gift "does anyone" — but, as today, that check is for the order the refusals are given in.
The constraints are what make the outcome correct.

**The owner may change `is_multiple` at any time, and the answer never consults `claims`.** Claims
already made stand. This is the part that follows from owner-blindness rather than from the schema:
refusing to unmark a gift that two people have claimed would tell the owner that two people have
claimed it (`CONTEXT.md` invariant 1).

## Consequences

**Good**

- A race on an ordinary gift is decided where it always was. No lock, no isolation-level
  dependence, and nothing that stops working if the database stops being SQLite.
- "One account, one claim per gift" becomes a constraint. Under ADR 0003 it was only implied.
- Each constraint states one rule and can be read off the schema.

**Bad, and accepted**

- **`is_exclusive` copies a fact from the gift onto the claim**, and the two can disagree after the
  owner changes the setting. That is deliberate. The column means "this claim was made as the only
  one", not "this gift is ordinary now", and a claim's meaning should not be rewritten by a later
  edit to somebody else's row — the same reasoning ADR 0003 gives for storing `occasion_id` rather
  than deriving it.
- **A gift that is no longer multiple can hold several claims.** They stand, nobody new can claim
  it, and viewers see the claim count so the claimers are not left guessing. The service refuses
  the next claim; the partial index would not, because the standing claims are not exclusive. No
  race is involved — those claims already exist when the check runs.
- **A change of setting racing a claim can land a claim made under the old setting.** A claimer who
  read "multiple" a moment before the owner unmarked it still gets their claim. The result is the
  state above, which is already legal.
- **The partial index is dialect-specific syntax** (`sqlite_where`, and `postgresql_where` for the
  day it is needed). Both databases support it; the model has to name both.
- **The migration's downgrade refuses when any gift holds more than one claim.** Restoring
  `unique (gift_id)` would otherwise mean deleting somebody's claim, with its purchase and amount
  paid, to make the constraint fit. The migration that created `claims` took the same line: a
  dropped claim silently invites two people to buy the same present.

## Alternatives rejected

- **A `slot` column, unique with `gift_id`** — `0` for a claim on an ordinary gift, the claimer's id
  on a multiple one. One plain constraint and no dialect-specific syntax. Rejected because the `0`
  is a magic value, the rule cannot be read off the schema, and it still needs
  `unique (gift_id, user_id)` beside it to stop an account claiming twice across a change of
  setting — at which point the slot's only job is exclusivity, said less clearly than a boolean.
- **Check in the service and drop the constraint** — the least schema. Rejected because it reopens
  the window `create_claim` exists to close: two simultaneous claims on an ordinary gift can both
  pass the check.
- **Release the extra claims when a gift is unmarked** — keeps "ordinary gift, one claim" true at
  all times. Rejected because it silently deletes claims people may already have bought against.
- **A wanted quantity instead of a flag** — the gift closes when the quantity is reached. Rejected
  for this ticket: a gift card has no natural cap, and a cap brings a "full" state and rules for
  lowering it below the claims already made.
