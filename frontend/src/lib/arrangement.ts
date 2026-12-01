/**
 * The **arrangement** (`CONTEXT.md`): how the owner has ordered a list, and
 * the one place a drag becomes a new order and the request that saves it.
 *
 * Pure functions over the list detail the page already holds, so the
 * arithmetic is tested without a DOM and the page only has to say which gift
 * went where. The write is always the whole arrangement, never a move
 * (ADR 0019): the server refuses a body that does not name exactly the gifts
 * and sections the list holds now, which is how a stale page is caught.
 *
 * A list's gifts arrive in the arrangement: the unsectioned gifts first, then
 * section by section. {@link groupBySection} splits them into those groups for
 * both views to render. A drag moves a gift within its own group; moving one
 * into another section is done through the gift form for now (NEU-2674).
 */
import type { ListArrangement, ListSection } from "../types";

/** Where one gift was dropped: its 0-based place within its own group — its
 * section, or the unsectioned gifts. */
export interface GiftMove {
  giftId: number;
  toIndex: number;
}

interface SectionedGift {
  id: number;
  section_id: number | null;
}

interface ArrangeableList<G extends SectionedGift> {
  sections: ListSection[];
  gifts: G[];
}

/** A list's gifts in the groups a reader sees them in. */
export interface GroupedGifts<G> {
  /** The gifts in no section, which read first under no heading. */
  unsectioned: G[];
  /** Every section in the owner's order, each with its gifts, empty or not. */
  sections: { section: ListSection; gifts: G[] }[];
}

/**
 * Split `gifts` into the unsectioned group and one group per section, keeping
 * the order the gifts arrive in within each group. Every section gets a group,
 * so an empty one is still there for the owner to see; whether a reader shows
 * an empty heading is the page's decision.
 *
 * A gift naming a section that is not in `sections` reads as unsectioned
 * rather than disappearing from the page.
 */
export function groupBySection<G extends SectionedGift>(gifts: G[], sections: ListSection[]): GroupedGifts<G> {
  const groups = sections.map((section) => ({ section, gifts: [] as G[] }));
  const byId = new Map(groups.map((group) => [group.section.id, group]));
  const unsectioned: G[] = [];
  for (const gift of gifts) {
    const group = gift.section_id === null ? undefined : byId.get(gift.section_id);
    if (group) group.gifts.push(gift);
    else unsectioned.push(gift);
  }
  return { unsectioned, sections: groups };
}

/** The gifts of every group, read in order: unsectioned first, then section by section. */
function flatten<G>({ unsectioned, sections }: GroupedGifts<G>): G[] {
  return [...unsectioned, ...sections.flatMap(({ gifts }) => gifts)];
}

/** The `PUT /lists/{id}/arrangement` body for the order the list holds now. */
export function arrangementOf<G extends SectionedGift>(list: ArrangeableList<G>): ListArrangement {
  const { unsectioned, sections } = groupBySection(list.gifts, list.sections);
  return {
    unsectioned: unsectioned.map((gift) => gift.id),
    sections: sections.map(({ section, gifts }) => ({ id: section.id, gift_ids: gifts.map((gift) => gift.id) })),
  };
}

/**
 * The list as it reads after `move`, and the body that saves it.
 *
 * The gift stays in its own group. A position past either end of that group
 * lands at that end. A gift the list does not hold leaves the order as it is,
 * so a drop that raced a refetch writes back what the page shows rather than
 * inventing a place for a gift.
 */
export function moveGift<L extends ArrangeableList<G>, G extends SectionedGift>(
  list: L,
  move: GiftMove,
): { list: L; body: ListArrangement } {
  const grouped = groupBySection(list.gifts, list.sections);
  const group = [grouped.unsectioned, ...grouped.sections.map(({ gifts }) => gifts)].find((gifts) =>
    gifts.some((gift) => gift.id === move.giftId),
  );
  if (!group) return { list, body: arrangementOf(list) };

  const from = group.findIndex((gift) => gift.id === move.giftId);
  const [moved] = group.splice(from, 1);
  const to = Math.min(Math.max(move.toIndex, 0), group.length);
  group.splice(to, 0, moved);

  const next = { ...list, gifts: flatten(grouped) };
  return { list: next, body: arrangementOf(next) };
}
