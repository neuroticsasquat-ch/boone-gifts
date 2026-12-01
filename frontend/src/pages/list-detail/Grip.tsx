/**
 * The grip a drag starts from, on every gift row and every section heading of
 * the owner's page (project spec §5.1). It is a visible, focusable button
 * (rule 12) named for what it moves: Space picks that up, the arrow keys carry
 * it, Space drops it and Escape puts it back. `touch-none` on the grip alone
 * stops the browser claiming a touch there as a scroll, so swiping a long list
 * on a phone scrolls it rather than picking anything up.
 */
export function Grip({ label, handleRef }: { label: string; handleRef: (element: Element | null) => void }) {
  return (
    <button
      ref={handleRef}
      type="button"
      aria-label={label}
      className="flex h-10 w-8 md:h-8 md:w-6 shrink-0 cursor-grab touch-none items-center justify-center rounded text-gray-400 hover:bg-gray-100 hover:text-gray-600 active:cursor-grabbing"
    >
      <GripIcon />
    </button>
  );
}

/** Six dots, the conventional mark for "drag me". The grip's name is on the
 * button, so the picture is hidden from assistive technology. */
function GripIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 10 16" className="h-4 w-2.5" fill="currentColor">
      <circle cx="2" cy="2" r="1.5" />
      <circle cx="8" cy="2" r="1.5" />
      <circle cx="2" cy="8" r="1.5" />
      <circle cx="8" cy="8" r="1.5" />
      <circle cx="2" cy="14" r="1.5" />
      <circle cx="8" cy="14" r="1.5" />
    </svg>
  );
}
