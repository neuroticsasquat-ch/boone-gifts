# NEU-2665 — A list's owner sees what it adds up to

**Ticket:** [NEU-2665](https://linear.app/neuroticsasquatch/issue/NEU-2665) · BG: Maintenance
**Repo:** boone-gifts — frontend only. No backend change.
**Planned:** 2026-11-30

## What and why

A list's owner can see each gift's asking price and has no way to see what the whole list comes
to. Knowing the sum means adding the prices up by hand.

From this ticket on, **the owner's page for a list shows the total of its gifts' asking prices,
and says how many gifts had no price to add.**

The second half is not decoration. A gift with no price contributes nothing, so a bare total reads
as "this is what my list costs" when it is really "this is what the priced part costs". The same
honesty rule already governs the budget line, which states its unpriced purchases rather than
letting an understated total read as fact (project spec §7).

## Behaviour

On the **owner's** page for a list, directly above the gift rows, right-aligned, on its own line:

```
                              Total: $214.00
     3 gifts without a price aren't included.
```

| The list has | Total line | Fine print |
|---|---|---|
| no gifts | none | none |
| gifts, none with a price | none | none |
| every gift priced | `Total: $125.00` | none |
| some priced, one not | `Total: $125.00` | `1 gift without a price isn't included.` |
| some priced, several not | `Total: $125.00` | `{n} gifts without a price aren't included.` |

- **The total is the sum of the asking price of every gift that has one.** A gift counts once,
  including a *multiple gift* (one more than one person may give): the list carries no quantity,
  and the total is what the owner asked for, not what may be bought.
- **A price of `0` is a price.** It counts as priced and adds nothing — it is never an unpriced
  gift.
- **No total when nothing is priced.** `Total: $0.00` over a list of unpriced gifts would be the
  understated figure this ticket exists to avoid.
- **The line is the same at every screen width.** It is not one of the pieces the row layout hides
  on a phone.
- **The total is for the whole list, in whatever order the rows are shown.** It does not depend on
  a sort, and it will not become per-section when sections arrive.
- **It moves with the gifts.** Adding a gift, editing a gift's price and deleting a gift each
  change the line without a reload.
- **Only the owner sees it.** A viewer's page for the same list shows no total. Prices are already
  public to viewers, so this is a scope choice, not a privacy rule.
- An archived list shows its total like any other.

## Acceptance criteria

1. As the owner of a list whose gifts are priced `19.99`, `5.01` and `100`, the page shows
   `Total: $125.00` above the gift rows.
2. With two further gifts that have no price, the total is unchanged and
   `2 gifts without a price aren't included.` shows beneath it. With exactly one unpriced gift the
   line reads `1 gift without a price isn't included.`
3. With every gift priced, no fine print shows.
4. With no gift priced, and on a list with no gifts, neither line shows.
5. A list whose gifts are priced `0` and `10` shows `Total: $10.00` and no fine print.
6. Gifts priced `0.10` and `0.20` total `$0.30` — exactly, not `$0.30000000000000004` rounded.
7. A gift marked as a multiple gift, priced `25`, adds `25` once.
8. Adding a priced gift, changing a gift's price, clearing a gift's price and deleting a gift each
   change the total (and the fine print's count) without a reload.
9. A viewer of the same list sees no total and no fine print.
10. The total renders at a phone's width.
11. `AGENTS.md` describes the total in its list detail section.

## Technical decisions

### The sum is computed on the client, from the payload the rows come from

The owner's list detail (`GiftListDetailOwner`, query key `["list", listId]`) already holds every
gift and its `price`. The total is derived from `list.gifts` in the owner's gift view, so it cannot
disagree with the rows beneath it, and every existing gift mutation already invalidates that key —
criterion 8 needs no new invalidation.

**Rejected:** a `total_price` field on the owner's payload, computed by the server. The client
holds every operand on this page, so the field would add API surface and a second source for one
number, and gain nothing.

### The arithmetic lives in `lib/money.ts`, in whole cents

`frontend/src/lib/money.ts` is the one place money becomes text (ADR 0009). Add one exported
function there — for example

```ts
sumMoney(values: (string | null | undefined)[]): { total: string | null; missing: number }
```

- An entry that `formatMoney` would render as nothing — `null`, `undefined`, blank, unparseable —
  is **missing**: it adds nothing and increments `missing`. One rule for "is there an amount here",
  shared with the formatter, never re-derived at the call site.
- Every other entry is converted to **integer cents** before adding. Prices arrive as strings with
  at most two decimals (`Numeric(10, 2)`), so `Math.round(Number(value) * 100)` is exact per entry
  and the sum of integers cannot drift. Do not add the values as floats.
- `total` is the sum as a two-decimal string (`"125.00"`), ready for `formatMoney`, or `null` when
  no entry had an amount. Returning a string keeps the module's contract: money crosses it as the
  wire's own type and becomes text only through `formatMoney`.

The component renders `formatMoney(total)` and guards on the formatted value, as every other money
site does.

### Where it renders

In the owner's gift view (`OwnerGifts` in `frontend/src/pages/list-detail/GiftsTab.tsx` today), on
its own line between the add-a-gift form and the rows.

**It must not be built into the sort control's row.** That row holds the total's natural neighbour
today, but the List sections project removes the owner's sort control
(`docs/specs/bg-list-sections-project-spec.md` §5.1, ticket NEU-2671) and moves the owner's list
into its own file under `pages/list-detail/`. A total on its own line survives both; one sharing a
flex row with the select would have to be rebuilt.

There is no dependency in either direction between this ticket and the List sections tickets.
Whichever merges second moves a few lines. If the owner's list has already moved to its own file
when this is implemented, the total goes above the rows there instead.

Pluralise the fine print by hand (`1 gift … isn't` / `{n} gifts … aren't`); the app has no
pluralisation helper and two forms do not justify one.

### Tests

- `frontend/src/lib/money.test.ts`: a `sumMoney` block covering criteria 5 and 6, every missing
  form (`null`, `undefined`, `""`, `"abc"`) counted as missing, an empty array (`total: null`,
  `missing: 0`), and an all-missing array (`total: null`).
- `frontend/src/pages/ListDetail.test.tsx`, beside the existing owner price tests (near line 342):
  criteria 1 to 4 and 7 as the owner, criterion 8 through the page's own add, edit and delete
  controls, and criterion 9 as a viewer of the same fixture.

Iterate with `task fe:test -- src/lib/money.test.ts` and
`task fe:test -- src/pages/ListDetail.test.tsx`; the pre-commit hook runs the full suite.

### Domain model

`CONTEXT.md` gains **List total**: the sum of a list's asking prices, the owner's alone to see,
with unpriced gifts left out and counted. No ADR: nothing here is hard to reverse.

## Out of scope

- A subtotal per section. The total stays one figure for the list after sections arrive; a
  subtotal, if ever wanted, is a ticket in the List sections project.
- Showing the total to viewers.
- Totals on the Lists tab's rows, on an occasion's Lists tab or on a folder.
- A quantity per gift, or counting a multiple gift more than once.
- Any backend change.
- Anything about what has been claimed or bought. The owner sees no claim state, and this total is
  asking prices alone (ADR 0003).
