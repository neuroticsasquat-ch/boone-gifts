# ADR 0019 — A list's arrangement is the owner's, and is written whole

**Status:** Accepted (2026-11-30)
**Spec:** [`docs/specs/bg-list-sections-project-spec.md`](../specs/bg-list-sections-project-spec.md)

## Context

Gifts have never had a stored order. `GiftList.gifts` loads with no `ORDER BY`, and "As added" on
the list page is whatever order the database returns. Both views of a list carry a client-side sort
(`?sort=added|price_asc|price_desc`).

The list-sections project lets the owner decide how the list reads: gifts dragged into order,
grouped under named *sections*, the sections dragged into order, and the *unsectioned* gifts first.
`CONTEXT.md` calls the result the list's **arrangement**.

Two things had to be settled before any of it could be built, and both are the kind a later reader
would undo by mistake:

1. **How a drag is saved.** One list can be open on two devices at once. A shared account makes
   that ordinary rather than rare: two people, one login, one list.
2. **What becomes of the sort.** A sort and a drag both claim to decide the order of the same rows.

## Decision

**The arrangement is stored, belongs to the owner alone, and is saved as one whole write.**

```
list_sections
  id, list_id (FK lists, indexed), name, position, created_at, updated_at

gifts
  section_id   FK list_sections, nullable, indexed   -- null is "unsectioned"
  position     integer, not null                      -- within its section, or within the unsectioned
```

`PUT /lists/{id}/arrangement` carries the complete arrangement — every unsectioned gift id in order,
then every section id in order, each with its gift ids in order. The server accepts it only when it
names **exactly** the gifts and sections the list holds now, each once. Anything else is a **409**
and nothing is written. The client then refetches the list and says the list changed somewhere else.

Positions carry no unique constraint. Ties are broken by id, as `account_people.position` already
does, so a rewrite never has to dodge its own constraint halfway through.

**The owner's page has no sort.** It always shows the arrangement, and every row is draggable. A
viewer keeps the sort: the default is the arrangement, called "List order", and a price sort
reorders gifts *inside* each section while the sections stay where the owner put them.

**Nothing but the owner's own action moves a gift.** No claim, purchase or share changes a position,
so the order a list reads in cannot disclose a claim (`CONTEXT.md` invariant 1, and the reason
ADR 0005 exists).

## Consequences

**Good**

- A drop means what it looked like. The server never applies a move to a list the page could not
  see, so an order is never scrambled silently.
- The write is idempotent, and it is the only writer of `position`. There is one place to get the
  numbering right.
- It is the shape `PUT /account` already has for account people — a declarative full replace where
  array order becomes `position` — so the repo holds one idiom for "the user ordered these".
- No version column, and nothing else has to remember to bump one. The body proves its own
  freshness by naming what is there.

**Bad, and accepted**

- **A stale page loses its drop.** Add a gift on a phone, drag on a laptop that has not refreshed,
  and the drag is refused and has to be redone. That is the chosen behaviour, not a gap.
- **Two pages reordering the same set do not conflict.** If both name every gift and section, the
  later write wins. Each page showed its user exactly the order it saved, so nothing is scrambled;
  one arrangement simply replaces the other. Only a change to *what is on the list* is refused.
- **The whole arrangement travels on every drop.** A list of a few hundred gifts sends a few hundred
  integers. Fine at this app's size.
- **The owner cannot glance at their own list by price.** The sort was the only way to do that.
- **Section-name uniqueness ignores case and is checked in the service.** A plain
  `unique (list_id, name)` constraint backs exact duplicates; the case-insensitive rule is the
  service's, because a functional or collated index is dialect-specific and `render_as_batch`
  recreates the table to add one.

## Alternatives rejected

- **A move operation** — "put gift 12 in section 3 after gift 9". Small on the wire, and it merges
  with whatever the server holds. Rejected because merging is the fault: a move computed against a
  page missing one gift lands somewhere the user did not put it, and nothing says so.
- **A version token on the list**, sent with every write. Catches a concurrent pure reorder, which
  the chosen design does not. Rejected because every gift add, edit-with-move, delete and section
  change would have to bump it, and the case it adds is the harmless one.
- **Fractional or gapped positions**, so one move writes one row. Rejected with the move operation
  it exists to serve; it also needs a rebalancing path nobody would ever exercise.
- **Keep the owner's sort and disable drag while it is on.** Rejected because it adds a mode the
  owner has to notice before a drag does anything, to preserve a glance the arrangement itself now
  provides.
- **Flatten the viewer's list when a price sort is chosen.** Rejected because the sections are the
  owner's statement of how the list reads, and a shopper comparing prices is usually comparing
  within one kind of thing.
- **Cascade a section's gifts when it is deleted.** Rejected for the reason deleting an account
  person nulls rather than cascades: gifts carry claims the owner cannot see, and a heading is not
  worth one of them.
