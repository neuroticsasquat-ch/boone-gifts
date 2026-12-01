# NEU-2664 — My budget for a person, on their list page

**Ticket:** [NEU-2664](https://linear.app/neuroticsasquatch/issue/NEU-2664) · BG: Maintenance
**Repo:** boone-gifts — frontend only. No backend change.
**Blocked by:** NEU-2663, which adds `lists` to each giftee in the shopping payload. This ticket
reads that field and cannot be built before it merges.
**Planned:** 2026-11-30

## What and why

A viewer deciding what to claim from a shared list cannot see, from that list, what they mean to
spend on the person it is for. A giftee budget exists only on the **My shopping** tab of an
occasion page or a folder page, so checking or changing it means leaving the list.

From this ticket on, **a shared list's page shows the viewer's own giftee budgets for the person
the list is for — one line for each active occasion and each folder that budget can live in — and
lets them set, edit and remove each one in place.**

Nothing about the budget model changes. A giftee budget is still one row per
`(user, occasion or folder, giftee)`, still private to the account that set it, and still written
through the endpoints NEU-1326 shipped. This ticket is a second place to read and write the same
rows.

## Behaviour

### Which lines appear

Only on the **viewer's** page for a list — never the owner's, who cannot claim on their own list
and has nothing to budget.

The lines are, in this order:

1. **One per active occasion** the list is shared to and the viewer belongs to: every entry of the
   list payload's `claim_options` with `is_archived === false`, in the order the server sends them.
2. **One per unarchived folder of the viewer's that holds the list**, ordered by folder name
   (case-insensitive), then id.

| Situation | What the page shows |
|---|---|
| One active occasion, no folder | one line — the common case |
| Two active occasions | two lines |
| One active occasion, and the list is in one of my folders | two lines: the occasion, then the folder |
| Shared directly (no occasion), in one of my folders | one line, for the folder |
| Shared directly, in no folder | **no budget area at all** — the page looks as it does today |
| Every occasion archived, no folder | **no budget area** |

Archived occasions and archived folders never get a line, even when nothing active exists. A past
budget stays reachable on that occasion's or folder's own My shopping tab. This is deliberately
narrower than the claim picker's `claim_candidates`, which falls back to every archived occasion
when none is active: a long-lived list would otherwise grow a line per past Christmas.

### The card

A card between the list's header and its gifts, headed **Your budget for {giftee name}**. It is
absent — not empty — when there is no line to show.

Each line has two parts:

- **The scope's name, linked to that scope's My shopping tab.** An occasion is named with its
  family, as everywhere else (`CONTEXT.md`: an occasion is always named with its family) —
  `Boone Family · Christmas 2026`, linking to `/occasions/{id}?tab=shopping`. A folder is named
  alone and links to `/folders/{id}?tab=shopping`.
- **The same budget line the giftee's card carries on that tab** — the money line, Set budget or
  Edit budget, the bought / unpriced tally, and the "not yet allocated" hint against that scope's
  overall budget.

**The figures are the person's, not this list's.** Spend and counts cover every claim the viewer
holds for that giftee in that scope — across all of that giftee's lists there — exactly as on the
My shopping tab. A person with two lists shows the same line on both list pages.

The giftee is whoever the list is *for*: its owner, the account person it is marked for, or the
recipient it is kept for. A list reading "for Beth · kept by Tom" is headed **Your budget for
Beth**.

### Staying in step

- A budget set, edited or removed on the list page shows on that scope's My shopping tab without a
  reload, and the reverse.
- Claiming, unclaiming, ticking bought, unticking and recording an amount **on the list page** move
  the lines' spend and counts without a reload.
- Adding the list to a folder, or taking it out, adds or removes that folder's line.

### Loading and failure

Each line loads and fails on its own. While a scope's payload is loading, its line shows the
scope's name and a spinner. If it fails, the line shows the scope's name, "Couldn't load this
budget." and **Try again** — the other lines are unaffected. The gifts never wait on the budget
card.

If a scope's payload arrives and holds no giftee for this list (the share was withdrawn a moment
ago, say), that line is omitted.

## Acceptance criteria

1. As a viewer of a list shared to one active occasion I belong to, the page shows a card headed
   `Your budget for {name}` with one line naming `{family} · {occasion}`, my spend for that person
   in that occasion, and Set budget or Edit budget.
2. The scope name on that line links to `/occasions/{id}?tab=shopping`; a folder's links to
   `/folders/{id}?tab=shopping`.
3. Setting a budget on the list page, then opening that occasion's My shopping tab, shows the same
   amount on that person's card with no reload. Editing it on the tab and returning to the list
   shows the new amount there.
4. Removing the budget on the list page turns the line back to Set budget.
5. A list shared to two active occasions shows two lines, each naming its own occasion and carrying
   its own figures.
6. A list that is in one unarchived folder of mine shows a line for that folder. With an active
   occasion as well, the occasion's line comes first.
7. A list whose occasions are all archived, and which is in no folder of mine, shows no budget
   card. An archived folder holding the list produces no line.
8. A directly shared list in no folder shows no budget card and no hint.
9. A list kept for someone else is headed `Your budget for {recipient}`, and a list marked for an
   account person is headed with that person's name.
10. Claiming a gift on the list page raises the line's total count; ticking it bought with an
    amount raises `spent`; unticking lowers it — each without a reload.
11. Adding the list to a folder from the page's folder picker makes that folder's line appear;
    removing it makes the line go.
12. One scope's payload failing shows "Couldn't load this budget." and Try again on that line
    alone; the other lines and the gifts render normally.
13. The owner of a list sees no budget card on it, and the owner's page requests no shopping
    payload.
14. `AGENTS.md` describes the card: which scopes get a line, that it reads the shopping payloads,
    and the invalidation the list page's mutations now owe.

## Technical decisions

### Find the giftee through `lists`, not through a new field

The list page finds "this list's giftee" in a scope's shopping payload as **the giftee whose
`lists` contains an entry with this list's id** — the field NEU-2663 adds.

That lookup cannot miss for a scope this spec selects. A giftee's `lists` is built from the lists
visible to the caller in the scope (minus their own) together with the lists behind their own
claims there (`app/budgets/service.py:_giftees_from_lists`). A list the viewer is looking at,
shared to an occasion they belong to or held in a folder of theirs, is in the first set.

The giftee's `key` — still opaque to the client — is then what the existing budget writes take.

**Rejected:** adding `giftee_key` to `GiftListDetailViewer`, as the ticket first proposed. It works
without NEU-2663, but it adds a field to the list-detail payload, whose owner and viewer shapes
must never drift (ADR 0003, the `claimed_count` leak), to carry something the shopping payload
will already say.

**Rejected:** a narrow endpoint returning one giftee's budget for one scope. The same figure would
then live in two cache entries that can disagree — the reason the rollup rides with the shopping
payload in the first place.

**Rejected:** a standing per-person budget outside any occasion or folder. NEU-1326 deferred it,
and it is a change to the model, not a second view of it.

### One cache entry per scope, shared with the tab

Each line reads `useQuery({ queryKey: shoppingKey(scope), queryFn: … })` — the same key and the same
fetchers (`getOccasionShopping`, `getFolderShopping`) `MyShopping` uses. Do not introduce a second
key. `GifteeBudgetLine` already writes a returned `BudgetBlock` into that entry, which is what
makes criterion 3 hold in both directions with no new code.

The cost is accepted: the list page fetches a scope's whole shopping payload to render one line.
The payload is small, already cached when the viewer arrives from the tab, and a single source is
worth more than the bytes.

### Components

- **A new component**, `frontend/src/pages/list-detail/GifteeBudgets.tsx`, mounted by
  `ListDetail.tsx` in the viewer branch only, between `ViewerHeader` / `FolderPicker` and
  `GiftsTab`. Props: the `GiftListDetailViewer`.
- It derives the scopes:
  - occasions from `list.claim_options.filter((o) => !o.is_archived)`;
  - folders from two queries the page's folder picker already uses, under their existing keys —
    `["folders"]` (`getFolders()`, which returns unarchived folders by default) and
    `["folders-for-list", listId]` (`getFolderIdsForList`) — intersected. They now run on every
    viewer page load, not only when the picker is open.
- One child per scope runs that scope's shopping query and renders the scope link plus the existing
  `GifteeBudgetLine` (`giftee`, `overall = payload.budget`, `scope`). `GifteeBudgetLine` and
  `BudgetEditor` are reused unchanged.
- The card's heading uses the giftee's `name` from the first payload to resolve. Until one has, it
  reads `Your budget`. Every scope resolves to the same person, so later payloads cannot change it.
- The scope links are plain `<Link>`s (a push), so the destination's back control returns to the
  list (`CONTEXT.md` rule 9).

### The list page's mutations now owe a shopping invalidation

Today nothing on the list page mounts a shopping query, so its mutations do not invalidate one.
Once the card exists, each of these must also call
`queryClient.invalidateQueries({ queryKey: ["shopping"] })` — the prefix, covering every scope:

- in `frontend/src/pages/list-detail/GiftsTab.tsx`: `claimMutation`, `unclaimMutation`,
  `purchaseMutation`, `unpurchaseMutation`, and any mutation that changes a claim's filing or
  amount;
- in `frontend/src/pages/list-detail/FolderPicker.tsx`: adding and removing a folder item, and
  creating a folder with the list in it — a folder's shopping payload changes with its membership.

Add a prefix helper beside `shoppingKey` in `frontend/src/lib/shopping.ts` rather than restating
the literal, for the reason that module gives.

### Tests

- `frontend/src/pages/list-detail/GifteeBudgets.test.tsx` (new): criteria 1, 2, 5, 6, 7, 8, 9 and
  12, with MSW handlers for the two shopping endpoints and the two folder lookups.
- `frontend/src/pages/ListDetail.test.tsx`: criterion 13 (the owner's page makes no shopping
  request), and criteria 10 and 11 through the page's own claim, purchase and folder controls.
- Criteria 3 and 4 are one test that renders the card, saves a budget, and asserts the shared cache
  entry under `shoppingKey(scope)` — the entry `MyShopping` reads.

Iterate with `task fe:test -- src/pages/list-detail/GifteeBudgets.test.tsx`; the pre-commit hook
runs the full suite.

### Domain model

`CONTEXT.md`'s UI **Budget** entry now says a giftee budget is also shown and set on the list page.
No new term, and no ADR: this adds a view and changes no rule.

## Out of scope

- Any backend change, including `giftee_key` on the list payload.
- Budget lines for archived occasions or archived folders, and any hint when there is nothing to
  budget against.
- The overall occasion or folder budget on the list page. Only the giftee's line appears; the
  overall shows through that line's "not yet allocated" hint, as on the tab.
- The owner's view of their own list.
- Budgets on the Lists tab's rows or on the occasion strip.
- Figures limited to this one list. A giftee budget is per person, and so is its spend.
- A standing per-person budget outside an occasion or folder.
