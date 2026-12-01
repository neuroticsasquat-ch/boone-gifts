import { describe, it, expect } from "vitest";
import { arrangementOf, groupBySection, moveGift } from "./arrangement";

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
