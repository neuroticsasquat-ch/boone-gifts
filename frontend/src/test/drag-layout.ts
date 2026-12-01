/**
 * What `@dnd-kit/react` needs from a browser that jsdom does not have, so a
 * test can drag a gift from the keyboard (NEU-2671).
 *
 * The keyboard sensor moves the dragged row by its measured height and finds
 * the row it now overlaps, and jsdom measures every element as a 0×0 box at the
 * origin. So each `<li>` is given a 50px-tall box by its place among its
 * siblings, read at the moment it is measured: the library reorders the DOM as
 * a row passes another, and the boxes follow. The rest are stubs for APIs the
 * library calls and jsdom lacks (Web Animations, `IntersectionObserver`,
 * `ResizeObserver`), none of which changes what a test can observe.
 *
 * Call it in a `beforeEach`; `vi.restoreAllMocks()` takes the boxes back.
 */
import { vi } from "vitest";

const ROW_HEIGHT = 50;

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
    const row = this.closest("li");
    if (!row?.parentElement) return measure.call(this);
    const top = Array.from(row.parentElement.children).indexOf(row) * ROW_HEIGHT;
    return DOMRect.fromRect({ x: 0, y: top, width: 600, height: ROW_HEIGHT });
  });
}
