/**
 * What the gift form says when adding or editing a gift fails.
 *
 * The server refuses a malformed field with a FastAPI 422, whose `detail` is a
 * list of `{ loc, msg }`. `failureMessage` returns `null` for every 4xx, so
 * before this the form said only "Failed to add gift." and a person who typed
 * a price the server could not read had no way to know which field was wrong.
 *
 * Only the price gets its own sentence: it is the one free-text field the
 * server parses, and the one a person can get wrong by typing. Everything else
 * falls through to `sectionWriteError`, which owns the 409 a new section's name
 * can cause and the transport failures.
 */
import { isAxiosError } from "axios";
import { sectionWriteError } from "./sections";

export const PRICE_REJECTED = "Enter the price as a number, like 24.99.";

/** Whether a 422's `detail` names the request body's `price` field. */
function rejectsPrice(err: unknown): boolean {
  if (!isAxiosError(err) || err.response?.status !== 422) return false;
  const detail: unknown = err.response.data?.detail;
  if (!Array.isArray(detail)) return false;
  return detail.some(
    (item: unknown) =>
      typeof item === "object" &&
      item !== null &&
      Array.isArray((item as { loc?: unknown }).loc) &&
      (item as { loc: unknown[] }).loc.includes("price"),
  );
}

/** The message for a failed gift add or edit, `fallback` first. */
export function giftWriteError(err: unknown, fallback: string): string {
  if (rejectsPrice(err)) return `${fallback} ${PRICE_REJECTED}`;
  return sectionWriteError(err, fallback);
}
