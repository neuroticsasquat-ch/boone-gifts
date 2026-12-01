import { describe, it, expect } from "vitest";
import { arrangementOf, moveGift } from "./arrangement";

const list = {
  id: 1,
  name: "Wishlist",
  gifts: [
    { id: 10, name: "A" },
    { id: 11, name: "B" },
    { id: 12, name: "C" },
    { id: 13, name: "D" },
  ],
};

const order = (gifts: { id: number }[]) => gifts.map((gift) => gift.id);

describe("arrangementOf", () => {
  it("names every gift as unsectioned, in the order the list holds them", () => {
    expect(arrangementOf(list)).toEqual({ unsectioned: [10, 11, 12, 13], sections: [] });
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
    expect(next.gifts.find((gift) => gift.id === 10)).toBe(list.gifts[0]);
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
});
