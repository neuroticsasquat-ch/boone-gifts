# List sections — project spec

**Linear project:** [BG: List sections](https://linear.app/neuroticsasquatch/project/bg-list-sections-71592b39497b)
**Initiative:** Boone Gifts · **Team:** NEU · **Repo:** `boone-gifts`
**Status:** shaped 2026-11-30, tickets not yet planned individually
**Tickets:** NEU-2669 (these docs) → NEU-2670 (order, backend) → NEU-2671 (order, frontend);
NEU-2672 (sections, backend) → NEU-2673 (sections, frontend) → NEU-2674 (dragging across sections)

This is the project-wide spec. `/implementit` falls back to it when a ticket has no per-ticket plan,
so it is written to be sufficient on its own: every decision below is settled, and anything still
open is listed under **Open questions**.

Read first: [ADR 0019 — A list's arrangement is the owner's, and is written whole](../adr/0019-a-lists-arrangement-is-the-owners-and-is-written-whole.md),
and `CONTEXT.md` for *Section*, *Unsectioned gift*, *Arrangement* and invariant 12.

---

## 1. Problem

A list's owner cannot decide how their list reads.

- **Gifts have no stored order.** There is no position column, and `GiftList.gifts`
  (`app/models/gift_list.py`) loads with no `ORDER BY`. "As added" on the list page is whatever
  order the database returns.
- **The only ordering tool is a sort**, held client-side as `?sort=added|price_asc|price_desc`
  (`frontend/src/pages/list-detail/GiftsTab.tsx`, `OwnerGifts` and `ViewerGifts`). It reorders one
  person's view for one visit. The owner cannot put the gift they want most at the top and have
  anyone else see it there.
- **A long list is one flat run.** Thirty gifts spanning books, kitchen things and clothes cannot be
  grouped, so a shopper reads all thirty to find the three books.

## 2. Goal

The owner arranges their list by dragging: gifts into order, gifts into named sections, sections
into order. Gifts in no section sit first, under no heading. Everyone the list is shared with sees
the same arrangement.

## 3. Non-goals

- Collapsible sections, section descriptions, nested sections.
- Dragging several gifts at once.
- Moving a gift from one list to another.
- Changing the order of the **My shopping** tabs. They keep `ORDER BY list, gift id`
  (`app/claims/repository.py`).
- Any notification that a list was rearranged, and any effect on where the list sits on `/lists`.
- An undo beyond dragging the thing back.

---

## 4. Vocabulary

Defined in `CONTEXT.md`; repeated here so the spec stands alone.

| Term | Means |
|---|---|
| **Section** | A named group of gifts on one list, made by the owner. A gift is in one section or in none. |
| **Unsectioned gift** | A gift in no section. Unsectioned gifts come first and carry no heading. The gift form calls this choice "No section". |
| **Arrangement** | The order of a list's sections, and of the gifts in each section and among the unsectioned. The owner's, seen by everyone. Called "List order" in a viewer's sort control. |

A *sort* is a viewer's passing preference and is never the same thing as the arrangement.

## 5. Behaviour

### 5.1 The owner's page

- The page always shows the arrangement. **The sort control is removed** and `OwnerGifts` no longer
  reads `?sort=`; a `sort` key found in the address on an owner's page is stripped with a
  `replace`, so an old link does not carry a dead parameter.
- Unsectioned gifts come first with no heading, then each section under its heading, in order.
- **Every gift row and every section heading carries a visible grip handle.** A drag starts from the
  handle only, so scrolling a long list on a phone never picks a row up. The handle is a focusable
  button with an accessible name that says what it moves ("Reorder Slow cooker", "Reorder section
  Books"). Mouse, touch and keyboard all work: Space picks up, the arrow keys move, Space drops,
  Escape cancels.
- A gift can be dragged to any position in the unsectioned group or in any section, including into
  an empty section. A section can be dragged to any position among the sections. **Nothing can be
  dragged above the unsectioned group, and the group itself does not move.**
- With at least one section on the list, the unsectioned group stays a drop target even when it is
  empty, so a gift can always be dragged out of every section.
- **Every drop saves at once.** The page shows the new arrangement immediately and writes it in the
  background (§6.2). If the write fails the arrangement snaps back and a toast says why.
- **A stale page is refused.** When the server answers 409, the page refetches the list and a toast
  says: "This list changed somewhere else. Your move was not saved." Nothing is merged.
- Arranging works on an archived list, exactly as adding and editing gifts do today.

### 5.2 Sections, from the list page

- **Add section** sits beside *Add a gift*. It asks for a name and creates the section **last**.
- A section heading carries **Rename** and **Delete** as visible controls (`CONTEXT.md` rule 12).
  Rename edits the name in place.
- **Names are unique within a list, ignoring case**, are trimmed, and may not be blank. At most 100
  characters. Creating or renaming to a taken name is refused and the form says "This list already
  has a section called Books."
- **Delete never asks** (`CONTEXT.md` rule 11: nothing is lost and nothing lands on anyone else).
  The section's gifts join the **bottom** of the unsectioned group, in the order they held. When
  the section held gifts, a toast says "Books deleted. Its gifts are no longer in a section."
- An empty section is shown to the owner, heading and drop target both.

### 5.3 Sections, from the gift form

- The add form and the edit form both carry a **Section** picker: "No section", then each section
  in order, then "New section…". Choosing "New section…" reveals a name field under the same rules
  as §5.2.
- The add form's picker defaults to "No section" and resets with the rest of the form after a gift
  is added.
- **A new gift lands at the bottom of its group.** A gift whose section is changed through the edit
  form lands at the bottom of the group it moved to. A gift edited without changing its section
  keeps its place.

### 5.4 A viewer's page

- A viewer sees the arrangement: the unsectioned gifts, then each section under its heading. A
  heading is plain text to a viewer, with no controls and no handle.
- **A heading is shown only while at least one gift sits under it.** That covers a section the
  owner left empty and a section the viewer's filter has emptied.
- The sort control stays. Its default is the arrangement, labelled **List order**, under the URL
  value `list` (replacing `added`; rule 8 heals an old `?sort=added` to the default). **A price
  sort reorders gifts inside each section** and inside the unsectioned group; the sections stay
  where the owner put them. A gift with no price sorts last within its group, as today.
- The filter (`all` / `available` / `mine`) is unchanged and applies before the sort.

### 5.5 What does not change

- Owner-blindness. Nothing claim-shaped is added to any owner response, and no claim, purchase or
  share ever changes a position (`CONTEXT.md` invariants 1 and 12).
- Who can see a list. Sections and positions ride on the list detail response, behind the same
  `can_view_list` gate.
- `lists.updated_at`. Arranging does not touch the list row, so `/lists` does not reorder.

---

## 6. API

All section and arrangement writes are `OwnedList`-gated: 403 for anyone but the owner, like every
other write to a list. Router endpoints `flush`, never `commit`.

### 6.1 Reading

`GET /lists/{id}` — both `GiftListDetailOwner` and `GiftListDetailViewer` gain:

```
sections: [{ "id": 3, "name": "Books" }, ...]        # in arrangement order; every section, empty or not
gifts:    [...]                                       # now in arrangement order: unsectioned first,
                                                      # then section by section
```

and every gift (`GiftOwnerRead`, `GiftRead`, `GiftClaimRead`) gains `section_id: int | null`.

The viewer response carries empty sections too. Hiding an empty heading is a display rule (§5.4),
not a secret, and a filter can empty a section the server could not have known about.

### 6.2 The arrangement

`PUT /lists/{id}/arrangement`

```json
{
  "unsectioned": [12, 7, 31],
  "sections": [
    { "id": 3, "gift_ids": [9, 4] },
    { "id": 8, "gift_ids": [] }
  ]
}
```

- **200** with the owner's list detail (`GiftListDetailOwner`).
- **409** `"This list has changed."` when the body does not name **exactly** the gifts and sections
  the list holds now, each once. That is: a gift or section id that is missing, repeated, unknown,
  or on another list. Nothing is written.
- On success, `position` is rewritten `0..n-1` for the sections, and `0..n-1` within the
  unsectioned group and within each section; `section_id` is set from where each gift was named.
- This endpoint is the **only** thing that moves an existing gift between positions. See ADR 0019
  for why it is a whole write and not a move.

Until the sections table exists (milestone 1), the body's `sections` must be an empty array and
`unsectioned` must name every gift.

### 6.3 Sections

| | | |
|---|---|---|
| `POST /lists/{id}/sections` | `{ "name": "Books" }` | **201** `{ id, name }`; the section lands last |
| `PUT /lists/{id}/sections/{section_id}` | `{ "name": "Reading" }` | **200** `{ id, name }` |
| `DELETE /lists/{id}/sections/{section_id}` | | **204**; its gifts become unsectioned, appended to the bottom of that group in the order they held |

- **409** `"This list already has a section called Books."` for a name taken on this list, compared
  trimmed and ignoring case. Renaming a section to its own name in a different case is allowed.
- **422** for a blank name or one over 100 characters (schema validation, after trimming).
- **404** for a section id that does not exist or belongs to another list.

### 6.4 Gifts

`GiftCreate` and `GiftUpdate` gain `section_id: int | null`.

- Create: omitted or null means unsectioned. The gift's `position` is one past the last in its
  group.
- Update: read with `exclude_unset`, as today. Omitted leaves the gift where it is; an explicit
  null makes it unsectioned. A changed `section_id` moves the gift to the bottom of the new group;
  an unchanged one leaves `position` alone.
- **400** `"That section is not on this list."` for a `section_id` that does not exist or belongs
  to another list.

"New section…" in the gift form is two calls from the client: `POST .../sections`, then the gift
write carrying the new id. If the second fails the owner is left with an empty section they can
see and delete. There is no combined endpoint.

---

## 7. Data model and migrations

```
list_sections
  id          PK
  list_id     FK lists.id, not null, indexed
  name        String(100), not null
  position    integer, not null
  created_at, updated_at
  unique (list_id, name)

gifts
  position    integer, not null
  section_id  FK list_sections.id, nullable, indexed
```

- **No unique constraint on `position`**, in either table. Read order breaks ties by id. The
  arrangement write renumbers a whole group at once and must not have to dodge a constraint
  halfway through (the `account_people.position` precedent).
- **Case-insensitive name uniqueness is the service's rule**; `unique (list_id, name)` backs exact
  duplicates (ADR 0019).
- **Read order** is: unsectioned first, then sections by `(position, id)`; gifts within a group by
  `(position, id)`.
- **Two migrations, one per milestone.**
  1. `gifts.position`, backfilled per list as the 0-based rank by `id`, which is today's "As added"
     order. Added not null with a server default of 0, then backfilled, in one revision
     (`e5b1d8a3c726`). Not added nullable and tightened afterwards: tightening needs a batch
     recreate of `gifts`, which SQLite refuses while `claims.gift_id` points at it.
  2. `list_sections`, and `gifts.section_id` null on every row.
  Each gets a `tests/integration/test_migration_*.py` that runs the real revision, checks the
  backfill, and runs the downgrade.
- **Three delete paths must clear sections, after the gifts that point at them and before the
  list**, or the foreign key refuses under `PRAGMA foreign_keys=ON`: `delete_list`
  (`app/lists/repository.py`), `cascade_delete_user` (`app/users/repository.py`) and the seed's
  `purge` (`scripts/seed_dev.py`).
- `scripts/seed_dev.py` gains one list with two sections, unsectioned gifts and one empty section,
  since that is the only way to see all three states at once.

## 8. Frontend

- **Library: `@dnd-kit/react`.** It is the maintained dnd-kit line and declares React 19 as a peer
  (0.5.3 at the time of writing; `@dnd-kit/core` 6.3.1 last shipped in December 2024). It must
  provide pointer, touch and keyboard input and be drivable from the keyboard under jsdom. If it
  cannot do either, use `@dnd-kit/core` with `@dnd-kit/sortable` instead and say so in the PR.
  Added with `task fe:deps:add`, then `task build`.
- **State.** The arrangement is the `["list", listId]` query. A drop is an optimistic update:
  `onMutate` writes the new arrangement into the cache, `onError` restores the snapshot and toasts,
  and a 409 also invalidates the query so the page shows what is really there. The mutation's
  response replaces the cache entry on success.
- **A pure function owns the arithmetic**: `lib/arrangement.ts` takes the list detail and a move
  and returns the next arrangement and the request body, and groups a detail's gifts by section for
  rendering. Both views render through it, and it is unit-tested without a DOM.
- **`GiftsTab.tsx` is already 1,058 lines.** The draggable owner list and the section heading move
  to their own files under `pages/list-detail/`.
- **Rule 12.** The grip handle, Rename and Delete are visible controls, never revealed on hover.
  Delete is not painted as danger: it loses nothing.
- **Rule 8.** The viewer's `?sort=` stays `replace` mode. The owner view strips the key.
- `types/index.ts`, `api/gifts.ts`, `api/lists.ts` and `mocks/handlers.ts` carry the new fields and
  endpoints. API functions stay plain async functions.

## 9. Testing expectations

- **Backend, integration**: the arrangement write (happy path, every 409 arm, 403 for a viewer,
  nothing written on refusal); read order; section CRUD with each refusal; gift create and update
  with `section_id`; section delete appending to the unsectioned group in order; the three delete
  paths; both migrations.
- **Backend, owner-blindness**: a regression test that claiming, unclaiming and purchasing a gift
  leave every `position` and `section_id` on the list untouched.
- **Frontend**: `lib/arrangement.ts` unit tests for every kind of move; `ListDetail.test.tsx`
  drives reordering through the keyboard, checks the optimistic order, the rollback on failure and
  the 409 refetch-and-toast; the viewer tests cover headings, hidden empty headings under a filter,
  and price sort within sections. The three existing owner-sort tests are replaced by one that
  checks the control is gone and the key is stripped.
- **By hand, in a browser**, because jsdom cannot show it: mouse drag, and touch drag at the
  `mobile` viewport, including scrolling the page without picking a row up.

## 10. Rollout

Three shippable steps, each behind nothing:

1. **Order.** Position, the arrangement write with no sections, the owner's drag, the sort changes.
2. **Sections.** The table, the CRUD, the gift form's picker, headings for both views. Gifts change
   section through the edit form.
3. **Dragging across sections**, and dragging the sections themselves.

`AGENTS.md` is updated in the PR that changes what it describes: the route table's `/lists/:id`
row, the migration table, the gifts and lists domain notes.

## 11. Open questions

None. The library fallback in §8 is a criterion, not a question.
