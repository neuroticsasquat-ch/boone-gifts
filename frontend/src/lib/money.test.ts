import { describe, it, expect } from "vitest";
import { formatMoney, sumMoney } from "./money";

describe("formatMoney", () => {
  it("renders a two-decimal amount as it stands", () => {
    expect(formatMoney("39.00")).toBe("$39.00");
    expect(formatMoney("19.50")).toBe("$19.50");
  });

  it("pads an amount carrying fewer than two decimals", () => {
    // The column's scale is not a guarantee: a budget total, a hand-typed
    // amount, or a backend that stops round-tripping two decimals all arrive
    // short, and `$19.5` is the bug this function exists to prevent.
    expect(formatMoney("19.5")).toBe("$19.50");
    expect(formatMoney("39")).toBe("$39.00");
  });

  it("groups thousands", () => {
    expect(formatMoney("1234.5")).toBe("$1,234.50");
  });

  it("has nothing to render for a missing amount", () => {
    // Null is the wire's "no amount recorded"; the empty string is what an
    // untouched input hands back. Neither is zero, and neither may render as
    // one — an understated total must read as an understatement (spec §7).
    expect(formatMoney(null)).toBeNull();
    expect(formatMoney(undefined)).toBeNull();
    expect(formatMoney("")).toBeNull();
    expect(formatMoney("   ")).toBeNull();
  });

  it("has nothing to render for a value that is not a number", () => {
    expect(formatMoney("free")).toBeNull();
  });

  it("renders a recorded zero, which is not the same as no amount", () => {
    expect(formatMoney("0")).toBe("$0.00");
  });

  it("renders a negative amount", () => {
    expect(formatMoney("-5")).toBe("-$5.00");
  });
});

describe("sumMoney", () => {
  it("adds in whole cents, so tenths do not drift", () => {
    // As floats, 0.10 + 0.20 is 0.30000000000000004.
    expect(sumMoney(["0.10", "0.20"])).toEqual({ total: "0.30", missing: 0 });
  });

  it("adds amounts carrying fewer than two decimals", () => {
    expect(sumMoney(["19.99", "5.01", "100"])).toEqual({ total: "125.00", missing: 0 });
  });

  it("counts a zero as an amount, adding nothing", () => {
    expect(sumMoney(["0", "10"])).toEqual({ total: "10.00", missing: 0 });
    expect(sumMoney(["0"])).toEqual({ total: "0.00", missing: 0 });
  });

  it("leaves out and counts every form of a missing amount", () => {
    // The same rule formatMoney uses for "nothing to show".
    expect(sumMoney(["10", null, undefined, "", "   ", "abc"])).toEqual({ total: "10.00", missing: 5 });
  });

  it("has no total for an empty list", () => {
    expect(sumMoney([])).toEqual({ total: null, missing: 0 });
  });

  it("has no total when every amount is missing", () => {
    expect(sumMoney([null, null])).toEqual({ total: null, missing: 2 });
  });

  it("formats a large total through formatMoney", () => {
    const { total } = sumMoney(["999.99", "1000.01"]);
    expect(formatMoney(total)).toBe("$2,000.00");
  });
});
