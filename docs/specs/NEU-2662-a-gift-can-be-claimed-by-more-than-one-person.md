# NEU-2662 — A gift can be claimed by more than one person

**Ticket:** [NEU-2662](https://linear.app/neuroticsasquatch/issue/NEU-2662) · Boone Gifts: Maintenance
**Repo:** boone-gifts, backend and frontend, in one PR.
**ADR:** [`docs/adr/0018-a-claim-records-whether-it-is-exclusive.md`](../adr/0018-a-claim-records-whether-it-is-exclusive.md)
**Planned:** 2026-11-30

## What and why

A gift takes exactly one claim. That is right for a single item and wrong for anything its owner
would happily receive more than once. A gift card is the usual case: three people could each give
one, and the first claim locks the other two out. The owner's only workaround is to add the same
gift several times and guess how many givers there will be.

From this ticket on, an owner can mark a gift as a **multiple gift**. It stays open to claim after
it is claimed, each account may claim it once, and everyone the list is shared with sees how many
times it has been claimed, so they can judge whether another one is wanted.

The same change narrows what a viewer is told about claims that are not theirs. Today `GiftRead`
gives every viewer the claimer's id, `purchased_at` and `amount_paid` for each claimed gift,
whoever the claimer is; the UI renders only "Taken". With several claims on one gift that shape
cannot survive, and its replacement carries a count and the viewer's own claim, nothing else.

## Vocabulary

Recorded in `CONTEXT.md` during planning. The implementation must match it.

- **Multiple gift** — a gift its owner has marked as welcome from more than one giver.
- **Ordinary gift** — any other gift. It closes at its first claim, as every gift does today.
- **Claim count** — how many claims a gift holds. The only thing a viewer learns about a claim
  that is not theirs.
- A gift is **open to a viewer** when they hold no claim on it and it either has no claims or is a
  multiple gift.

## Rules

### Claiming

| Gift | Claims it holds | Caller holds one | `POST …/claim` |
|---|---|---|---|
| ordinary | none | no | 201, as today |
| ordinary | one or more | no | 409 "Gift already claimed." |
| multiple | any number | no | 201 |
| either | any | yes | 409 "You have already claimed this gift." |

The existing refusals keep their precedence over all of these: the owner's own gift (403), an
archived list (400), and an ambiguous filing (400 `ambiguous_occasion`, which must still leave no
claim row behind).

Unclaim, purchase, unpurchase and `PATCH /claims/{id}` act on the caller's own claim and no other.
A caller with no claim on the gift gets the 403 they get today.

### The owner's setting

- `is_multiple` is set on create and on edit, in either direction, at any time.
- **The response never depends on the claims the gift holds.** No refusal, no warning, no count.
- Claims already made stand, both ways:
  - Marking a claimed ordinary gift as multiple opens it to further claims.
  - Unmarking a multiple gift keeps every claim on it. It takes no new claim while it holds any.
- Deleting a gift that holds any claim is refused as it is today, multiple or not.

### What a viewer sees

A viewer's gift carries `is_multiple`, `claim_count`, `claimed_by_me`, and the viewer's own
`claimed_at`, `purchased_at` and `amount_paid` (null when they hold no claim). `claimed_by_id` is
removed. Nothing in the payload identifies another claimer or says whether they bought or what
they paid.

On the row:

| State | Row shows |
|---|---|
| I hold a claim | "✓ Yours", "Never mind", the purchase control — as today |
| Open to me | "I'll get this" |
| Not open to me, not mine | "Taken", dimmed — as today |

- Every multiple gift carries the line **"More than one person can give this"**, claimed or not.
- The claim count shows as **"Claimed 1 time"** / **"Claimed N times"** when the gift is multiple
  and holds at least one claim, and on any gift that holds two or more (a gift unmarked after it
  was claimed). The count includes the viewer's own claim.
- The **Still available** filter shows every gift open to me. **I'm getting** shows every gift I
  hold a claim on.

### What the owner sees

- A checkbox on the add-gift and edit-gift forms: **"More than one person can give this"**.
- The same line on the owner's row for a gift they have marked.
- Nothing about claims, anywhere, as before.

### List rows

`claimed_count` on a shared list row is the number of gifts that hold **at least one** claim, so
"3 of 10 claimed" never exceeds the gift count. `my_unpurchased_claim_count` is unchanged in
meaning: the caller's own unbought claims.

## Acceptance criteria

1. An owner ticks the checkbox when adding a gift, and when editing one. The setting is in the
   owner's list-detail payload as `is_multiple` and survives a reload. Unticking it works the same.
2. With accounts A and B that can both see the list: A claims a multiple gift. B's payload for it
   has `claim_count == 1`, `claimed_by_me == false`, and null `claimed_at`, `purchased_at` and
   `amount_paid`, even after A ticks it bought with an amount. B's row shows "Claimed 1 time" and
   "I'll get this". After B claims, both payloads have `claim_count == 2`.
3. A second account claiming an ordinary gift still gets 409 "Gift already claimed.".
4. Two exclusive claims written for the same gift without the service's pre-check: exactly one row
   is stored and the other caller is told it lost. This is a repository-level test of
   `create_claim`, and it is what proves the race is still decided by the database.
5. The same account claiming a multiple gift a second time gets 409, and so does the same pair of
   inserts at repository level.
6. A unclaims a multiple gift B has also claimed: B's claim, purchase tick and amount paid are
   untouched and the count drops by one. A ticking or unticking bought never touches B's claim.
7. A multiple gift holding two claims is unmarked by its owner: the response is a plain 200 whose
   body is the same shape as for a gift with no claims. Both claims remain. A third account
   claiming it gets 409. Its viewer rows show "Claimed 2 times", and "Taken" to the third account.
8. An ordinary gift holding one claim is marked multiple: a second account can then claim it.
9. `tests/integration/test_owner_blindness.py` covers a multiple gift with two claims. The owner's
   list detail, list rows, and the create and update gift responses carry `is_multiple` and no
   claim count, claimer, purchase state or timestamp.
10. A shared list with one multiple gift claimed three times and nine unclaimed gifts reports
    `claimed_count == 1`.
11. Each claimer's occasion and folder shopping tab shows their own claim on the multiple gift, and
    their rollup counts only their own amount paid.
12. Frontend: the viewer's "Still available" filter includes a multiple gift others have claimed
    and the viewer has not, and excludes it once the viewer claims it. "I'm getting" includes it
    then.
13. The migration upgrades a database with existing claims: every one is kept and is exclusive,
    and every existing gift is ordinary. The downgrade restores the previous schema when no gift
    holds more than one claim, and **refuses with an error naming how many gifts do** otherwise,
    having changed nothing.
14. `AGENTS.md` describes the new shapes everywhere it described the old ones (see Docs below).

## Technical decisions

### Schema and migration

One Alembic revision on top of `b3e8d1c7a925`.

- `gifts.is_multiple` — boolean, not null, default false. Named to match `is_archived`.
- `claims.is_exclusive` — boolean, not null. True when the gift was not multiple at claim time.
  Existing rows are backfilled true.
- Drop `uq_claims_gift`. Add `uq_claims_gift_user` on `(gift_id, user_id)`. Add a **partial unique
  index** on `(gift_id) where is_exclusive`; the model names both `sqlite_where` and
  `postgresql_where`.
- Changing constraints on `claims` recreates the table under `render_as_batch`. Nothing holds a
  foreign key into `claims`, so the staging dance in `d4c8a1f92b60` is not needed here.
- The downgrade counts gifts with more than one claim **first** and raises before any DDL if there
  are any. It never deletes a claim to make the old constraint fit.

Why these constraints and not a slot column or a service-only check is ADR 0018.

### Backend

- **`Gift.claim` becomes `Gift.claims`** — a list, still `selectin`, still cascading. Every reader
  of the old attribute moves; `git grep '\.claim\b' app` finds them.
- **`app/claims/repository.py`**: `get_claim_for_gift(gift_id)` is replaced by a lookup for one
  account's claim on a gift, and a "does this gift hold any claim" check. `create_claim` takes
  `is_exclusive` and keeps its savepoint-and-`IntegrityError` shape, which now covers both
  constraints. Its docstring names the new constraints, not `uq_claims_gift`.
- **`app/gifts/service.py`**:
  - `claim_gift` checks, in order: caller already holds a claim (409); gift is ordinary and holds
    any claim (409); then resolves the filing; then inserts with
    `is_exclusive = not gift.is_multiple`. A lost insert is still a 409.
  - `_get_own_claim` looks the claim up by gift **and** caller.
  - `delete_gift` uses the "any claim" check.
  - `create_gift` and `update_gift` carry `is_multiple` and never read `claims`.
- **`app/schemas/gift.py`**: `GiftCreate.is_multiple: bool = False`,
  `GiftUpdate.is_multiple: bool | None = None`.
- **`app/schemas/gift_list.py`**:
  - `GiftOwnerRead` gains `is_multiple` and nothing else.
  - `GiftRead` is rebuilt as viewer-relative (fields under *What a viewer sees*). Flattening an
    ORM gift needs to know who is asking. Follow the precedent already in this file:
    `GiftListViewerRead.count_claims` reads `viewer_id` from the validation context and **refuses
    to validate without it**, so a path that forgets fails loudly instead of serving
    `claimed_by_me = false` to everyone. An already-built `GiftRead` being revalidated passes
    through untouched.
  - `GiftClaimRead` keeps adding `occasion_id`, read from the caller's own claim.
  - `GiftListViewerRead.count_claims` counts gifts with at least one claim, and the caller's own
    unbought claims across `Gift.claims`.
- **One seam for the viewer's gift.** `get_list` passes the viewer into the detail validation.
  The four claim endpoints in `app/gifts/router.py` return a gift to its viewer too, and
  FastAPI's `response_model` validation has no context to give, so the service builds the
  `GiftRead` / `GiftClaimRead` itself — the same move `to_summary` makes for list rows.
- **Untouched, and verified during planning:** every shopping, claimed-lists and spend query in
  `app/claims/repository.py` already filters on `Claim.user_id`, and the teardown deletes are by
  user or by list. None of them assumes one claim per gift.

### Frontend

- `types/index.ts`: `Gift` loses `claimed_by_id` and gains `is_multiple`, `claim_count`,
  `claimed_by_me`. `GiftOwnerView` gains `is_multiple`. The comment on `amount_paid` becomes true:
  it is only ever the viewer's own.
- `api/gifts.ts`: `createGift` and `updateGift` accept `is_multiple`.
- `pages/list-detail/GiftsTab.tsx`:
  - `AddGiftForm` and `EditGiftRow` get the checkbox. An edit sends `is_multiple` explicitly, so
    unticking is a write and not an omission.
  - `OwnerGiftRow` shows the multiple line.
  - `ViewerGifts` filters and `ViewerGiftRow`'s `isMine` / `isTaken` / `isAvailable` derive from
    `claimed_by_me`, `claim_count` and `is_multiple` as defined under *Vocabulary*. Put "open to
    me" in one small function both use, so the filter and the button cannot disagree.
  - The multiple line and the count line render as described under *What a viewer sees*.
  - `userId` is no longer needed to decide whose claim it is. Drop the prop where it becomes
    unused.
- Cache invalidation on claim and unclaim is unchanged.

### Tests

Backend, extending the existing files rather than adding parallel ones:

- `tests/integration/routers/test_gifts.py` / `test_claims.py` — criteria 1–3, 5–8, 10, 11.
- A repository-level test for criteria 4 and 5 (the constraints, without the pre-check).
- `tests/integration/test_owner_blindness.py` — criterion 9.
- `tests/unit/schemas/test_gift_list_schema.py` — `claimed_count` counts gifts; `GiftRead` refuses
  to flatten an ORM gift without a viewer.
- A migration test beside `tests/integration/test_migration_claims.py` — criterion 13, including
  the refusal.
- Existing tests that assert on `claimed_by_id` in a **response** move to `claimed_by_me` /
  `claim_count`. The two migration tests that name the old `gifts.claimed_by_id` column are about
  history and stay as they are.

Frontend: `pages/ListDetail.test.tsx` covers the checkbox on add and edit, each viewer row state,
and criterion 12. Fixtures in `components/confirmation-policy.test.tsx` move off `claimed_by_id`.

Shared fixtures should build the two-claimer list once per module where the tests only read it.

### Docs

- `CONTEXT.md` — already updated during planning (terms *Multiple gift* and *Claim count*,
  invariant 11, frontend rule 2 and the frontend term). **Verify it against what ships** and
  correct either side; it was written before the code.
- `docs/adr/0018-…` — written during planning. ADR 0003 carries an *Amended by* line.
- `AGENTS.md`:
  - line 122, *Gift responses* — `GiftRead` is viewer-relative and reads `Gift.claims`.
  - *Claims* (backend, from line 235) — the claim rules table above, the two constraints, and the
    owner's setting never consulting claims.
  - *Data model notes* — the new revision in the migrations table.
  - *Claims and purchases* (frontend, from line 835) — the `Gift` shape, the three row states,
    the multiple line, the count line, and both filters.
- The `Claim` model docstring and the comment on `gift_id` in `app/models/claim.py` both say "one
  gift has at most one claimer". Rewrite them; do not just delete them.

## Out of scope

- A wanted quantity or cap on a multiple gift.
- Showing a viewer who else has claimed, or whether others have bought.
- Splitting the cost of one gift between claimers.
- Notifying anyone when a multiple gift is claimed again.
- Any change to shopping tabs, budgets, filing, or the claim-occasion prompt.

## Known edges, accepted

- A claimer who read "multiple" just before the owner unmarked the gift still gets their claim.
  The result is a no-longer-multiple gift holding several claims, which is already a legal state
  (ADR 0018).
- An account that claimed an ordinary gift, which is then marked multiple, cannot claim it a
  second time. `unique (gift_id, user_id)` holds across the change of setting.
