/**
 * What `@dnd-kit/react` needs from a browser that jsdom does not have, so a
 * test can drag a gift from the keyboard (NEU-2671).
 *
 * The keyboard sensor moves the dragged row by its measured height and finds
 * the row it now overlaps, and jsdom measures every element as a 0×0 box at the
 * origin. So the page is laid out as one column of rows: each `<li>`, and each
 * empty group's stand-in (`[data-empty-group]`), is given a 50px-tall box by
 * its place among every such row in the document, with a gap
 * between rows so neighbours never touch, and an element holding rows — a
 * group of gifts, a section — spans them, so a whole section is a box too
 * (NEU-2674). Each box is read at the moment it is measured, so as the page
 * moves rows from one group to another, the boxes follow. An element that
 * neither is nor holds a row keeps jsdom's empty box, which the library does
 * not treat as a place to drop. The rest are stubs for APIs the library calls
 * and jsdom lacks (Web Animations, `IntersectionObserver`, `ResizeObserver`),
 * none of which changes what a test can observe.
 *
 * Call it in a `beforeEach`; `vi.restoreAllMocks()` takes the boxes back.
 */
import { vi } from "vitest";

const ROW_HEIGHT = 50;
const ROW_PITCH = 60;
const ROW = "li, [data-empty-group]";

class NoopObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}

export function installDragLayout() {
  const finished = () => ({ finished: Promise.resolve(), finish() {}, cancel() {} });
  if (!("getAnimations" in document)) {
    Object.defineProperty(document, "getAnimations", { configurable: true, value: () => [] });
  }
  if (!("getAnimations" in Element.prototype)) {
    Object.defineProperty(Element.prototype, "getAnimations", { configurable: true, value: () => [] });
  }
  if (!("animate" in Element.prototype)) {
    Object.defineProperty(Element.prototype, "animate", { configurable: true, value: finished });
  }
  for (const name of ["IntersectionObserver", "ResizeObserver"]) {
    if (!(name in globalThis)) {
      Object.defineProperty(globalThis, name, { configurable: true, value: NoopObserver });
    }
  }

  const measure = Element.prototype.getBoundingClientRect;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const rows = Array.from(this.ownerDocument.querySelectorAll(ROW));
    const row = this.closest(ROW);
    const held = row ? [row] : Array.from(this.querySelectorAll(ROW));
    if (held.length === 0) return measure.call(this);
    const first = rows.indexOf(held[0]);
    const last = rows.indexOf(held[held.length - 1]);
    const top = first * ROW_PITCH;
    return DOMRect.fromRect({ x: 0, y: top, width: 600, height: last * ROW_PITCH + ROW_HEIGHT - top });
  });
}
