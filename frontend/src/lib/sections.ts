/**
 * The small pieces the list page's section controls share (NEU-2673): the
 * gift form's section choice, and how a refused section write is said.
 */
import { isAxiosError } from "axios";
import { failureMessage } from "./request-failure";

/** The longest name a section may have (the server's `String(100)`). */
export const SECTION_NAME_MAX = 100;

/**
 * What to say when a write that may create or rename a section fails. A 409
 * carries the server's own sentence — "This list already has a section called
 * Books." — naming the section that holds the name, so it is shown as it is.
 * Anything else is `fallback`, followed by its cause when the server never
 * answered or failed on its end (rule 10, `lib/request-failure.ts`).
 */
export function sectionWriteError(err: unknown, fallback: string): string {
  if (isAxiosError(err) && err.response?.status === 409) {
    const detail = err.response.data?.detail;
    if (typeof detail === "string") return detail;
  }
  const why = failureMessage(err);
  return why ? `${fallback} ${why}` : fallback;
}

/** A choice that cannot be saved yet: "New section…" with no name typed. */
export function isUnnamedNewSection(choice: SectionChoice): boolean {
  return choice.kind === "new" && choice.newName.trim() === "";
}

/** The id a section's heading carries, so its region on the list page is
 * named by the heading rather than by a second copy of the name. */
export function sectionHeadingId(sectionId: number): string {
  return `section-heading-${sectionId}`;
}

/** What the gift form's section picker holds: no section, one of the list's
 * sections, or a new one to be created under `newName` when the gift is saved. */
export type SectionChoice = { kind: "none" } | { kind: "existing"; id: number } | { kind: "new"; newName: string };

export const NO_SECTION: SectionChoice = { kind: "none" };

/** The choice that reads back a gift's current section. */
export function sectionChoiceOf(sectionId: number | null): SectionChoice {
  return sectionId === null ? NO_SECTION : { kind: "existing", id: sectionId };
}
