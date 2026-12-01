import { describe, it, expect } from "vitest";
import { arrangementOf, giftMoveOnto, groupBySection, moveGift, moveSection, sameArrangement } from "./arrangement";

const gift = (id: number, section_id: number | null = null) => ({ id, name: `Gift ${id}`, section_id });

const list = {
  id: 1,
  name: "Wishlist",
  sections: [],
  gifts: [gift(10), gift(11), gift(12), gift(13)],
};

const books = { id: 3, name: "Books" };
const garden = { id: 8, name: "Garden" };
const kitchen = { id: 5, name: "Kitchen" };

/** Two loose gifts, two in Books, one in Kitchen, and Garden empty, read in the
 * arrangement the server sends. */
const sectioned = {
  id: 2,
  name: "Housewarming",
  sections: [books, garden, kitchen],
  gifts: [gift(20), gift(21), gift(30, 3), gift(31, 3), gift(40, 5)],
};

const order = (gifts: { id: number }[]) => gifts.map((g) => g.id);

describe("groupBySection", () => {
  it("puts every gift in the unsectioned group when the list has no sections", () => {
    const grouped = groupBySection(list.gifts, list.sections);
    expect(order(grouped.unsectioned)).toEqual([10, 11, 12, 13]);
    expect(grouped.sections).toEqual([]);
  });

  it("groups gifts under their sections in the owner's order, empty sections included", () => {
    const grouped = groupBySection(sectioned.gifts, sectioned.sections);
    expect(order(grouped.unsectioned)).toEqual([20, 21]);
    expect(grouped.sections.map(({ section, gifts }) => [section.name, order(gifts)])).toEqual([
      ["Books", [30, 31]],
      ["Garden", []],
      ["Kitchen", [40]],
    ]);
  });

  it("keeps the order the gifts arrive in within each group", () => {
    const grouped = groupBySection([gift(31, 3), gift(21), gift(30, 3), gift(20)], [books]);
    expect(order(grouped.unsectioned)).toEqual([21, 20]);
    expect(order(grouped.sections[0].gifts)).toEqual([31, 30]);
  });

  it("reads a gift naming a section the list does not hold as unsectioned", () => {
    const grouped = groupBySection([gift(20, 99)], [books]);
    expect(order(grouped.unsectioned)).toEqual([20]);
  });
});

describe("arrangementOf", () => {
  it("names every gift as unsectioned when the list has no sections", () => {
    expect(arrangementOf(list)).toEqual({ unsectioned: [10, 11, 12, 13], sections: [] });
  });

  it("names every section in order, each with its gifts", () => {
    expect(arrangementOf(sectioned)).toEqual({
      unsectioned: [20, 21],
      sections: [
        { id: 3, gift_ids: [30, 31] },
        { id: 8, gift_ids: [] },
        { id: 5, gift_ids: [40] },
      ],
    });
  });
});

describe("moveGift", () => {
  it("moves a gift down", () => {
    const { list: next, body } = moveGift(list, { giftId: 10, toIndex: 1 });
    expect(order(next.gifts)).toEqual([11, 10, 12, 13]);
    expect(body).toEqual({ unsectioned: [11, 10, 12, 13], sections: [] });
  });

  it("moves a gift up", () => {
    const { list: next, body } = moveGift(list, { giftId: 12, toIndex: 1 });
    expect(order(next.gifts)).toEqual([10, 12, 11, 13]);
    expect(body.unsectioned).toEqual([10, 12, 11, 13]);
  });

  it("moves a gift to the first position", () => {
    const { list: next } = moveGift(list, { giftId: 13, toIndex: 0 });
    expect(order(next.gifts)).toEqual([13, 10, 11, 12]);
  });

  it("moves a gift to the last position", () => {
    const { list: next } = moveGift(list, { giftId: 10, toIndex: 3 });
    expect(order(next.gifts)).toEqual([11, 12, 13, 10]);
  });

  it("clamps a position past either end to that end", () => {
    expect(order(moveGift(list, { giftId: 11, toIndex: 99 }).list.gifts)).toEqual([10, 12, 13, 11]);
    expect(order(moveGift(list, { giftId: 11, toIndex: -1 }).list.gifts)).toEqual([11, 10, 12, 13]);
  });

  it("carries the rest of the list detail through untouched", () => {
    const { list: next } = moveGift(list, { giftId: 10, toIndex: 2 });
    expect(next.name).toBe("Wishlist");
    expect(next.gifts.find((g) => g.id === 10)).toBe(list.gifts[0]);
  });

  it("leaves the order alone for a gift the list does not hold", () => {
    const { list: next, body } = moveGift(list, { giftId: 99, toIndex: 0 });
    expect(order(next.gifts)).toEqual([10, 11, 12, 13]);
    expect(body.unsectioned).toEqual([10, 11, 12, 13]);
  });

  it("does not change the list it was given", () => {
    moveGift(list, { giftId: 10, toIndex: 3 });
    expect(order(list.gifts)).toEqual([10, 11, 12, 13]);
  });

  it("moves a gift within its own section, and nothing else", () => {
    const { list: next, body } = moveGift(sectioned, { giftId: 30, toIndex: 1 });
    expect(order(next.gifts)).toEqual([20, 21, 31, 30, 40]);
    expect(body).toEqual({
      unsectioned: [20, 21],
      sections: [
        { id: 3, gift_ids: [31, 30] },
        { id: 8, gift_ids: [] },
        { id: 5, gift_ids: [40] },
      ],
    });
  });

  it("counts the position within the gift's group, not the whole list", () => {
    const { list: next } = moveGift(sectioned, { giftId: 21, toIndex: 0 });
    expect(order(next.gifts)).toEqual([21, 20, 30, 31, 40]);
    // Past the end of its group, never into the next one.
    expect(order(moveGift(sectioned, { giftId: 20, toIndex: 4 }).list.gifts)).toEqual([21, 20, 30, 31, 40]);
  });
});

describe("moveGift across groups", () => {
  it("moves an unsectioned gift into a section", () => {
    const { list: next, body } = moveGift(sectioned, { giftId: 21, toSection: 3, toIndex: 1 });
    expect(order(next.gifts)).toEqual([20, 30, 21, 31, 40]);
    expect(next.gifts.find((g) => g.id === 21)?.section_id).toBe(3);
    expect(body).toEqual({
      unsectioned: [20],
      sections: [
        { id: 3, gift_ids: [30, 21, 31] },
        { id: 8, gift_ids: [] },
        { id: 5, gift_ids: [40] },
      ],
    });
  });

  it("moves a gift out of its section into the unsectioned group", () => {
    const { list: next, body } = moveGift(sectioned, { giftId: 31, toSection: null, toIndex: 0 });
    expect(order(next.gifts)).toEqual([31, 20, 21, 30, 40]);
    expect(next.gifts[0].section_id).toBeNull();
    expect(body).toEqual({
      unsectioned: [31, 20, 21],
      sections: [
        { id: 3, gift_ids: [30] },
        { id: 8, gift_ids: [] },
        { id: 5, gift_ids: [40] },
      ],
    });
  });

  it("moves a gift from one section to another", () => {
    const { body } = moveGift(sectioned, { giftId: 30, toSection: 5, toIndex: 1 });
    expect(body).toEqual({
      unsectioned: [20, 21],
      sections: [
        { id: 3, gift_ids: [31] },
        { id: 8, gift_ids: [] },
        { id: 5, gift_ids: [40, 30] },
      ],
    });
  });

  it("moves a gift into an empty section", () => {
    const { list: next, body } = moveGift(sectioned, { giftId: 40, toSection: 8, toIndex: 0 });
    expect(order(next.gifts)).toEqual([20, 21, 30, 31, 40]);
    expect(next.gifts.find((g) => g.id === 40)?.section_id).toBe(8);
    expect(body).toEqual({
      unsectioned: [20, 21],
      sections: [
        { id: 3, gift_ids: [30, 31] },
        { id: 8, gift_ids: [40] },
        { id: 5, gift_ids: [] },
      ],
    });
  });

  it("lands a position past the end of the new group at its end", () => {
    const { body } = moveGift(sectioned, { giftId: 20, toSection: 3, toIndex: 99 });
    expect(body.sections[0]).toEqual({ id: 3, gift_ids: [30, 31, 20] });
  });

  it("leaves the order alone for a section the list does not hold", () => {
    const { list: next, body } = moveGift(sectioned, { giftId: 20, toSection: 99, toIndex: 0 });
    expect(next).toBe(sectioned);
    expect(body).toEqual(arrangementOf(sectioned));
  });

  it("does not change the list it was given", () => {
    moveGift(sectioned, { giftId: 20, toSection: 3, toIndex: 0 });
    expect(order(sectioned.gifts)).toEqual([20, 21, 30, 31, 40]);
    expect(sectioned.gifts[0].section_id).toBeNull();
  });
});

describe("moveSection", () => {
  it("moves a section down, carrying its gifts", () => {
    const { list: next, body } = moveSection(sectioned, { sectionId: 3, toIndex: 2 });
    expect(next.sections.map((s) => s.name)).toEqual(["Garden", "Kitchen", "Books"]);
    expect(order(next.gifts)).toEqual([20, 21, 40, 30, 31]);
    expect(body).toEqual({
      unsectioned: [20, 21],
      sections: [
        { id: 8, gift_ids: [] },
        { id: 5, gift_ids: [40] },
        { id: 3, gift_ids: [30, 31] },
      ],
    });
  });

  it("moves a section up, and the unsectioned gifts stay first", () => {
    const { list: next, body } = moveSection(sectioned, { sectionId: 5, toIndex: 0 });
    expect(order(next.gifts)).toEqual([20, 21, 40, 30, 31]);
    expect(body).toEqual({
      unsectioned: [20, 21],
      sections: [
        { id: 5, gift_ids: [40] },
        { id: 3, gift_ids: [30, 31] },
        { id: 8, gift_ids: [] },
      ],
    });
  });

  it("clamps a position past either end to that end", () => {
    expect(moveSection(sectioned, { sectionId: 3, toIndex: 99 }).body.sections.map((s) => s.id)).toEqual([8, 5, 3]);
    expect(moveSection(sectioned, { sectionId: 5, toIndex: -1 }).body.sections.map((s) => s.id)).toEqual([5, 3, 8]);
  });

  it("leaves the order alone for a section the list does not hold", () => {
    const { list: next } = moveSection(sectioned, { sectionId: 99, toIndex: 0 });
    expect(next).toBe(sectioned);
  });
});

describe("giftMoveOnto", () => {
  it("takes the place of a gift in its own group", () => {
    expect(giftMoveOnto(sectioned, 30, { giftId: 31, below: true })).toEqual({ giftId: 30, toIndex: 1 });
  });

  it("goes in above a gift in the next group when carried down", () => {
    expect(giftMoveOnto(sectioned, 21, { giftId: 30, below: false })).toEqual({
      giftId: 21,
      toSection: 3,
      toIndex: 0,
    });
  });

  it("goes in below a gift in the group before when carried up", () => {
    expect(giftMoveOnto(sectioned, 30, { giftId: 21, below: true })).toEqual({
      giftId: 30,
      toSection: null,
      toIndex: 2,
    });
  });

  it("goes into an empty section over the section itself", () => {
    expect(giftMoveOnto(sectioned, 40, { section: 8, below: false })).toEqual({ giftId: 40, toSection: 8, toIndex: 0 });
  });

  it("goes in at the bottom of a group when below its middle", () => {
    expect(giftMoveOnto(sectioned, 40, { section: 3, below: true })).toEqual({ giftId: 40, toSection: 3, toIndex: 2 });
  });

  it("makes no move over itself, over its own group, or over what the list does not hold", () => {
    expect(giftMoveOnto(sectioned, 30, { giftId: 30, below: false })).toBeUndefined();
    expect(giftMoveOnto(sectioned, 30, { section: 3, below: false })).toBeUndefined();
    expect(giftMoveOnto(sectioned, 30, { section: 99, below: false })).toBeUndefined();
    expect(giftMoveOnto(sectioned, 30, { giftId: 99, below: false })).toBeUndefined();
    expect(giftMoveOnto(sectioned, 99, { giftId: 30, below: false })).toBeUndefined();
  });
});

describe("sameArrangement", () => {
  it("tells a changed arrangement from an unchanged one", () => {
    const body = arrangementOf(sectioned);
    expect(sameArrangement(body, arrangementOf({ ...sectioned }))).toBe(true);
    expect(sameArrangement(body, moveSection(sectioned, { sectionId: 5, toIndex: 0 }).body)).toBe(false);
  });
});
