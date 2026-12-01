# NEU-2663 — My shopping links back to the lists it draws on

**Ticket:** [NEU-2663](https://linear.app/neuroticsasquatch/issue/NEU-2663) · BG: Maintenance
**Repo:** boone-gifts — backend (one field on the giftee payload) and frontend.
**Planned:** 2026-11-30

## What and why

A **My shopping** tab (on an occasion page or a folder page) shows what the viewer has claimed,
grouped by giftee, and gives no way back to the lists those claims came from. To see the rest of a
person's list — to claim something else, or to check what they asked for — the viewer has to leave
the tab and find the list by hand. A row names its list only when its giftee has more than one list
in scope, and then only as plain text.

From this ticket on, **every giftee's card links to that giftee's lists, and a row that names its
list links to it.**

Following one of those links can now land on a list the viewer may no longer see: a claim stays on
an occasion's shopping tab after the list's owner unshares it with `claims=keep`
(`app/claims/repository.py:get_shopping_for_occasion` reads the stored filing alone). The list page
answers a refused read with "Failed to load list." and a **Try again** that can never succeed. This
ticket fixes that arm too, because it is this ticket that starts sending people there.

## Behaviour

### The card

Under the giftee's heading and above their budget line, the card names each of the giftee's lists
in scope, each one a link to `/lists/{id}`.

| Giftee has | Under the heading | Rows |
|---|---|---|
| one list in scope | that list's name, linked | unchanged — no `from …` (NEU-1326 decision 9 stands) |
| two or more lists in scope | every list's name, linked | `from {list name}`, the name now a link |
| no list in scope (a budget whose lists have all left) | nothing | none — the card is empty by definition |

- The links appear **whether or not the viewer has claimed anything** for that giftee. "Nothing
  claimed for Gran yet." sits under a link to Gran's list, which is where that link is most useful.
- The giftee's heading itself stays unlinked (`CONTEXT.md` rule 3: a person heading leads nowhere).
- The gift's name keeps opening the product URL in a new tab. The list link is a separate element.
- A stray group — an item whose `giftee_key` matches no giftee, which the server should never send
  — has no giftee and so no links under its heading. Its rows already name their list; that name
  becomes a link like any other row's.

### The list page, when the read is refused

`GET /lists/{id}` answering **403 or 404** renders:

> This list doesn't exist, or it isn't shared with you.

with the page's back control (`BACK_TO_LISTS` as the fallback) and **no Try again**. The two
statuses read the same, as they do on the occasion page: the backend will not say which, and neither
does the page. Any other failure — a 5xx, a timeout, no response at all — keeps "Failed to load
list." and **Try again**, because there retrying can work (`CONTEXT.md` rules 7 and 10).

## Acceptance criteria

Backend:

1. Every giftee on `GET /occasions/{id}/shopping` and `GET /folders/{id}/shopping` carries
   `lists`: an array of `{ id, name }`, one entry per list in scope that resolves to that giftee,
   ordered by name (case-insensitive) and then id.
2. `len(lists) == list_count` for every giftee, on every response. `list_count` stays.
3. A giftee present only because of an orphaned giftee budget row carries `lists: []`.
4. Every response that returns a `BudgetBlock` carries the same `lists` — the `PUT` and `DELETE` on
   `.../giftees/{key}/budget` for both scopes. A budget write must not strip the links from the
   card it re-renders.
5. A giftee's `lists` holds a list the caller has claimed from even when that list is no longer
   shared with them, and never holds one of the caller's own lists.

Frontend:

6. On an occasion's My shopping tab, a giftee with one list in scope shows that list's name under
   their heading, linked to `/lists/{id}` — both when the viewer has claimed from it and when they
   have claimed nothing.
7. A giftee with two lists in scope shows both names under their heading, each linked, and each of
   their rows reads `from {list name}` with the name linked to that row's own list.
8. A one-list giftee's rows show no `from …` text, as today.
9. The same holds on a folder's My shopping tab.
10. A gift with a URL still opens the product page in a new tab when its name is clicked.
11. Setting or clearing a giftee's budget leaves that card's list links in place.
12. From a list opened through one of these links, the back control reads `← Back` and returns to
    the My shopping tab the viewer came from.
13. Opening `/lists/{id}` for a list the server refuses (403) or does not have (404) shows "This
    list doesn't exist, or it isn't shared with you." with a back control and no Try again.
14. A list read that fails any other way still shows "Failed to load list." and Try again.

Documentation:

15. `AGENTS.md` describes `lists` on the giftee (backend "Giftee budgets"), the card and row links
    (frontend "My shopping"), and the list page's refused-read arm. `GifteeRead`'s docstring and
    the `Giftee` type's comment say what `lists` is.

## Technical decisions

### Backend: `lists` rides on the giftee, built where `list_count` is

- `app/schemas/budget.py`: a small `GifteeList` model (`id: int`, `name: str`) and
  `lists: list[GifteeList]` on `GifteeRead`.
- `app/budgets/service.py`: `_entry_from_list` starts each entry with `"lists": []`;
  `_giftees_from_lists` appends `{"id": gift_list.id, "name": gift_list.name}` in the same loop that
  increments `list_count`, so the two cannot drift; `_add_orphaned_rows` sets `"lists": []`. Sort
  each entry's `lists` by `(name.casefold(), id)` before the giftees are returned.
- No new query. The loop already walks sources 1 ∪ 2 of the giftee set (lists visible in scope
  minus the caller's own, and the lists behind the caller's own claims).
- `_giftees_from_lists` is also what `set_giftee_budget` validates a key against. The extra key on
  each entry is inert there.
- **Nothing new is disclosed.** A source-1 list is one the caller can view. A source-2 list the
  caller can no longer view already has its id and name on that caller's own shopping rows
  (`list_id`, `list_name`).

**Rejected:** taking the list from the card's claimed rows on the client, with no backend change.
A card with nothing claimed has no row to take it from, and the empty card is where a way to the
list matters most.

**Rejected:** a per-row `list_viewable` flag so an unreachable list renders as plain text. It needs
a visibility check per row on every shopping read to spare a rare case that the list page can
answer truthfully instead.

### Frontend

- `frontend/src/types/index.ts`: `lists: { id: number; name: string }[]` on `Giftee`.
- `frontend/src/components/MyShopping.tsx`:
  - `GifteeCard` renders `giftee.lists` under the heading, above `GifteeBudgetLine`, as router
    `<Link>`s. Nothing renders when the array is empty or there is no giftee.
  - `ShoppingRow` keeps its `showList` prop and the `giftee.list_count > 1` rule that sets it; the
    name inside `from {item.list_name}` becomes `<Link to={`/lists/${item.list_id}`}>`. The word
    `from` stays plain text.
  - Use a plain `<Link>` — a push, never `replace`. That is the whole of criterion 12: the tab is
    pushed URL state (`useEnumSearchParam("tab", { mode: "push" })` on both pages) and
    `BackControl` steps back one entry whenever the app pushed the viewer there. No new code.
- `frontend/src/pages/ListDetail.tsx`: split the `error || !list` arm on the response status, the
  way `OccasionDetail.tsx` does (`status === 403 || status === 404` → the sentence above and
  `<BackControl fallback={BACK_TO_LISTS} />`; anything else → today's message and retry). A request
  with no `response` is not a refusal and takes the retry arm.
- `GifteeBudgetLine.applyBlock` already replaces `giftees` wholesale from the returned block, so
  criterion 11 follows from backend criterion 4 and needs no change there.

**Rejected:** linking every row and dropping the `list_count > 1` rule. For the common one-list
giftee that repeats one list name down the whole card.

**Rejected:** making the giftee's heading the link. A giftee can have several lists, so the heading
has no single destination, and person headings are unlinked on purpose (`CONTEXT.md` rule 3).

### Tests

- `tests/integration/routers/test_giftee_budgets.py`: `lists` for a one-list giftee, a two-list
  giftee (order asserted), an orphaned giftee (`[]`), and on the `PUT` / `DELETE` giftee budget
  responses. The existing exact-shape assertions near lines 166 and 262 gain the field.
- `tests/integration/test_owner_blindness.py`: the caller's own list never appears in any giftee's
  `lists`.
- `frontend/src/components/MyShopping.test.tsx`: the `giftee()` factory gains `lists`; cases for
  criteria 6, 7, 8 and 11, asserting each link's `href`. The two existing `from …` cases (near lines
  150 and 158) stay, the first now asserting links.
- `frontend/src/pages/ListDetail.test.tsx`: criteria 13 and 14, one MSW handler each for 403, 404
  and 500.
- `BudgetLine.test.tsx` and `lib/giftees.test.ts` build `Giftee` values and need `lists` to
  typecheck; no behaviour of theirs changes.

Iterate with `task test -- tests/integration/routers/test_giftee_budgets.py` and
`task fe:test -- src/components/MyShopping.test.tsx`; the pre-commit hook runs both full suites.

### Domain model

`CONTEXT.md`'s **My shopping** entry now says a group links to the lists it draws on. No ADR: the
placement of a link is cheap to change and surprises nobody.

## Out of scope

- Scrolling to, or highlighting, the claimed gift on the list page.
- Any change to the giftee heading, to `gifteeLabel`, or to the gift name's link.
- A budget line on the list page — that is NEU-2664, which is independent of this ticket.
- Editing `docs/specs/NEU-1326-budget-per-giftee.md`. It is a shipped spec; its decision 9 (rows
  name their list only when the giftee has more than one) still holds and is only extended here.
- Any other page's failure arm.
