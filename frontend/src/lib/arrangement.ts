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
 * both views to render. A gift moves to any place in any group, and a section
 * to any place among the sections; the unsectioned gifts always read first, so
 * nothing goes above them (NEU-2674).
 */
import type { ListArrangement, ListSection } from "../types";

/** Where one gift was dropped. */
export interface GiftMove {
  giftId: number;
  /** The section the gift goes into, or `null` for the unsectioned gifts.
   * Left out, the gift stays in the group it is in. */
  toSection?: number | null;
  /** Its 0-based place within the group it lands in. */
  toIndex: number;
}

/** Where one section was dropped: its 0-based place among the sections. */
export interface SectionMove {
  sectionId: number;
  toIndex: number;
}

/**
 * What a dragged gift is over: another gift, or a group itself — a section,
 * or (`section: null`) the unsectioned gifts. A group is what is under the
 * gift when the group holds no gift to be over. `below` says the dragged gift
 * is further down the page than the middle of what it is over.
 */
export type GiftDropTarget = { giftId: number; below: boolean } | { section: number | null; below: boolean };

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

/** Whether two arrangements put every section and gift in the same place. */
export function sameArrangement(a: ListArrangement, b: ListArrangement): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** One group of gifts and the section it is, `null` for the unsectioned. */
interface Group<G> {
  section: number | null;
  gifts: G[];
}

/** Every group: the unsectioned first, then each section in order. */
function groupsOf<G>({ unsectioned, sections }: GroupedGifts<G>): Group<G>[] {
  return [
    { section: null, gifts: unsectioned },
    ...sections.map(({ section, gifts }) => ({ section: section.id, gifts })),
  ];
}

/** Where a gift sits: its group, and its 0-based place in that group. */
function placeOf<G extends SectionedGift>(groups: Group<G>[], giftId: number) {
  for (const group of groups) {
    const index = group.gifts.findIndex((gift) => gift.id === giftId);
    if (index !== -1) return { group, index };
  }
  return undefined;
}

const clamp = (index: number, length: number) => Math.min(Math.max(index, 0), length);

/**
 * The list as it reads after `move`, and the body that saves it.
 *
 * The gift goes to `toIndex` in the group `toSection` names, or in its own
 * group when `toSection` is left out. A position past either end of that group
 * lands at that end. A gift or a section the list does not hold leaves the
 * order as it is, so a drop that raced a refetch writes back what the page
 * shows rather than inventing a place for a gift.
 */
export function moveGift<L extends ArrangeableList<G>, G extends SectionedGift>(
  list: L,
  move: GiftMove,
): { list: L; body: ListArrangement } {
  const grouped = groupBySection(list.gifts, list.sections);
  const groups = groupsOf(grouped);
  const from = placeOf(groups, move.giftId);
  if (!from) return { list, body: arrangementOf(list) };
  const toSection = move.toSection === undefined ? from.group.section : move.toSection;
  const to = groups.find((group) => group.section === toSection);
  if (!to) return { list, body: arrangementOf(list) };

  const [gift] = from.group.gifts.splice(from.index, 1);
  const moved = to === from.group ? gift : { ...gift, section_id: toSection };
  to.gifts.splice(clamp(move.toIndex, to.gifts.length), 0, moved);

  const next = { ...list, gifts: flatten(grouped) };
  return { list: next, body: arrangementOf(next) };
}

/**
 * The list as it reads after a section moves, with its gifts, to `toIndex`
 * among the sections, and the body that saves it. A position past either end
 * lands at that end; a section the list does not hold leaves the order as it
 * is. The unsectioned gifts are not a section, and stay first.
 */
export function moveSection<L extends ArrangeableList<G>, G extends SectionedGift>(
  list: L,
  move: SectionMove,
): { list: L; body: ListArrangement } {
  const from = list.sections.findIndex((section) => section.id === move.sectionId);
  if (from === -1) return { list, body: arrangementOf(list) };

  const sections = [...list.sections];
  const [section] = sections.splice(from, 1);
  sections.splice(clamp(move.toIndex, sections.length), 0, section);

  const next = { ...list, sections, gifts: flatten(groupBySection(list.gifts, sections)) };
  return { list: next, body: arrangementOf(next) };
}

/**
 * The move a dragged gift makes as it passes over `target`, or `undefined`
 * when it makes none.
 *
 * Over a gift in its own group, it takes that gift's place. Over a gift in
 * another group it goes in just above that gift, or just below it when it is
 * further down the page, so a gift carried down out of one group lands at the
 * top of the next and one carried up lands at the bottom of the one before.
 * Over a group itself it goes in at the top, or at the bottom when it is below
 * the group's middle; over its own group it stays where it is.
 */
export function giftMoveOnto<G extends SectionedGift>(
  list: ArrangeableList<G>,
  giftId: number,
  target: GiftDropTarget,
): GiftMove | undefined {
  const groups = groupsOf(groupBySection(list.gifts, list.sections));
  const from = placeOf(groups, giftId);
  if (!from) return undefined;

  if ("giftId" in target) {
    if (target.giftId === giftId) return undefined;
    const over = placeOf(groups, target.giftId);
    if (!over) return undefined;
    if (over.group === from.group) return { giftId, toIndex: over.index };
    return { giftId, toSection: over.group.section, toIndex: over.index + (target.below ? 1 : 0) };
  }

  const group = groups.find(({ section }) => section === target.section);
  if (!group || group === from.group) return undefined;
  return { giftId, toSection: group.section, toIndex: target.below ? group.gifts.length : 0 };
}
