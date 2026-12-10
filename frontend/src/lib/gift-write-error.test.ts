import { describe, it, expect } from "vitest";
import { AxiosError, AxiosHeaders } from "axios";
import { giftWriteError, PRICE_REJECTED } from "./gift-write-error";

function axiosError(status: number, data: unknown): AxiosError {
  const config = { headers: new AxiosHeaders() };
  return new AxiosError("failed", "ERR_BAD_REQUEST", config, {}, {
    status,
    statusText: "",
    headers: {},
    config,
    data,
  });
}

describe("giftWriteError", () => {
  it("names the price when the server refuses it", () => {
    const err = axiosError(422, {
      detail: [{ loc: ["body", "price", "function-before[...]"], msg: "Input should be a valid decimal" }],
    });
    expect(giftWriteError(err, "Failed to add gift.")).toBe(`Failed to add gift. ${PRICE_REJECTED}`);
  });

  it("keeps the bare fallback for a 422 about another field", () => {
    const err = axiosError(422, { detail: [{ loc: ["body", "name"], msg: "Field required" }] });
    expect(giftWriteError(err, "Failed to add gift.")).toBe("Failed to add gift.");
  });

  it("still shows a section conflict's own sentence", () => {
    const err = axiosError(409, { detail: "This list already has a section called Books." });
    expect(giftWriteError(err, "Failed to add gift.")).toBe("This list already has a section called Books.");
  });

  it("does not mistake a 422 with a string detail for a price problem", () => {
    expect(giftWriteError(axiosError(422, { detail: "price" }), "Failed to update gift.")).toBe(
      "Failed to update gift.",
    );
  });
});
