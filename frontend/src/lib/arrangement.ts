/**
 * The **arrangement** (`CONTEXT.md`): how the owner has ordered a list, and
 * the one place a drag becomes a new order and the request that saves it.
 *
 * Pure functions over the list detail the page already holds, so the
 * arithmetic is tested without a DOM and the page only has to say which gift
 * went where. The write is always the whole arrangement, never a move
 * (ADR 0019): the server refuses a body that does not name exactly the gifts
 * the list holds now, which is how a stale page is caught.
 *
 * Lists have no sections yet (NEU-2672), so every gift is unsectioned and
 * `sections` is always empty. A section is a second group a gift can be
 * moved into; it arrives here as a field on {@link GiftMove} and a grouping of
 * the detail's gifts, without changing what either function returns.
 */
import type { ListArrangement } from "../types";

/** Where one gift was dropped: its 0-based place among the unsectioned gifts. */
export interface GiftMove {
  giftId: number;
  toIndex: number;
}

interface ArrangeableList<G extends { id: number }> {
  gifts: G[];
}

/** The `PUT /lists/{id}/arrangement` body for the order the list holds now. */
export function arrangementOf<G extends { id: number }>(list: ArrangeableList<G>): ListArrangement {
  return { unsectioned: list.gifts.map((gift) => gift.id), sections: [] };
}

/**
 * The list as it reads after `move`, and the body that saves it.
 *
 * A position past either end lands at that end. A gift the list does not hold
 * leaves the order as it is, so a drop that raced a refetch writes back what
 * the page shows rather than inventing a place for a gift.
 */
export function moveGift<L extends ArrangeableList<G>, G extends { id: number }>(
  list: L,
  move: GiftMove,
): { list: L; body: ListArrangement } {
  const from = list.gifts.findIndex((gift) => gift.id === move.giftId);
  if (from === -1) return { list, body: arrangementOf(list) };

  const gifts = [...list.gifts];
  const [moved] = gifts.splice(from, 1);
  const to = Math.min(Math.max(move.toIndex, 0), gifts.length);
  gifts.splice(to, 0, moved);

  const next = { ...list, gifts };
  return { list: next, body: arrangementOf(next) };
}
