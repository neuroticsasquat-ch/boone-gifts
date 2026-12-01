/**
 * The one place money becomes text (project spec §14 open question 1).
 *
 * Every money value in this app arrives as a **string**, because the backend
 * serialises `Decimal` that way (Pydantic v2 default) — `gifts.price`, a
 * claim's `amount_paid`, and every budget figure alike. Before this module each
 * display site hardcoded a literal `$` immediately before the raw value, which
 * rendered correctly only for as long as the column happened to round-trip two
 * decimals: `19.5` reaching a site that way reads `$19.5`, and a budget total
 * computed rather than stored has no such column behind it at all.
 *
 * **Currency is single and implicit.** Nothing is stored, nothing is chosen,
 * and every amount is US dollars — see `docs/adr/0009-money-is-formatted-in-one-place.md`.
 */

/** Constructed once: `Intl.NumberFormat` is expensive to build and these render
 *  inside list rows. */
const FORMATTER = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});

/**
 * A money string as it should be shown, or `null` when there is nothing to show.
 *
 * Returning `null` rather than an empty string is deliberate: every call site
 * already guards its own markup, and a nullable return lets it guard on the
 * *formatted* value, so "is there an amount here?" is answered in one place
 * instead of re-derived from the raw field at each site.
 *
 * Absent (`null`/`undefined`), blank, and unparseable all mean **no amount** —
 * never zero. A recorded `0` is a real amount and renders as `$0.00`.
 */
export function formatMoney(value: string | null | undefined): string | null {
  if (value === null || value === undefined || value.trim() === "") return null;
  const amount = Number(value);
  if (!Number.isFinite(amount)) return null;
  return FORMATTER.format(amount);
}

/**
 * The sum of some money strings, and how many of them had no amount to add.
 *
 * An entry is **missing** when `formatMoney` would show nothing for it — absent,
 * blank or unparseable — so "is there an amount here?" has one answer across
 * this module. A missing entry adds nothing and is counted; a recorded `0` is an
 * amount and is not missing.
 *
 * Each amount is added in whole cents. Prices arrive with at most two decimals
 * (`Numeric(10, 2)`), so rounding each to cents is exact, and a sum of integers
 * cannot drift the way `0.1 + 0.2` does.
 *
 * `total` is a two-decimal string, ready for `formatMoney`, or `null` when no
 * entry had an amount — never `"0.00"` for a sum of nothing, which would read
 * as a figure rather than an absence.
 */
export function sumMoney(values: readonly (string | null | undefined)[]): {
  total: string | null;
  missing: number;
} {
  let cents: number = 0;
  let counted: number = 0;
  let missing: number = 0;
  for (const value of values) {
    if (formatMoney(value) === null) {
      missing += 1;
      continue;
    }
    cents += Math.round(Number(value) * 100);
    counted += 1;
  }
  return { total: counted === 0 ? null : (cents / 100).toFixed(2), missing };
}
