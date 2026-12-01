import { useId, useState, type FormEvent } from "react";
import type { ListSection } from "../../types";
import { NO_SECTION, SECTION_NAME_MAX, type SectionChoice } from "../../lib/sections";

/**
 * A section's name, asked for in place: adding a section from the list page,
 * and renaming one from its heading. The parent owns the request, so this only
 * collects a trimmed, non-blank name and shows the error it is handed.
 */
export function SectionNameForm({
  initialName = "",
  submitLabel,
  pendingLabel,
  pending,
  error,
  onSubmit,
  onCancel,
}: {
  initialName?: string;
  submitLabel: string;
  pendingLabel: string;
  pending: boolean;
  error: string | null;
  onSubmit: (name: string) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(initialName);
  const inputId = useId();

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (trimmed) onSubmit(trimmed);
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-2">
      <label htmlFor={inputId} className="block">
        <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Section name</span>
        <input
          id={inputId}
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={SECTION_NAME_MAX}
          required
          autoFocus
          className="mt-1 block w-full rounded border border-gray-300 px-3 py-2 text-sm"
        />
      </label>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={pending || name.trim() === ""}
          className="rounded bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
        >
          {pending ? pendingLabel : submitLabel}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded bg-gray-200 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-300"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

const NEW_SECTION = "new";

/**
 * The gift form's **Section** field: "No section", each section in the owner's
 * order, then "New section…", which reveals a name field. Creating the new
 * section is the form's job when it saves — two calls, section then gift, with
 * no combined endpoint (project spec §6.4).
 */
export function SectionPicker({
  sections,
  value,
  onChange,
}: {
  sections: ListSection[];
  value: SectionChoice;
  onChange: (choice: SectionChoice) => void;
}) {
  const selectId = useId();
  const nameId = useId();
  const selected = value.kind === "none" ? "" : value.kind === "new" ? NEW_SECTION : String(value.id);

  function handleSelect(next: string) {
    if (next === "") onChange(NO_SECTION);
    else if (next === NEW_SECTION) onChange({ kind: "new", newName: "" });
    else onChange({ kind: "existing", id: Number(next) });
  }

  return (
    <div className="space-y-2">
      <label htmlFor={selectId} className="block">
        <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Section</span>
        <select
          id={selectId}
          value={selected}
          onChange={(e) => handleSelect(e.target.value)}
          className="mt-1 block w-full rounded border border-gray-300 px-3 py-2 text-sm sm:w-auto"
        >
          <option value="">No section</option>
          {sections.map((section) => (
            <option key={section.id} value={section.id}>
              {section.name}
            </option>
          ))}
          <option value={NEW_SECTION}>New section…</option>
        </select>
      </label>
      {value.kind === "new" && (
        <label htmlFor={nameId} className="block">
          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide">New section name *</span>
          <input
            id={nameId}
            type="text"
            value={value.newName}
            onChange={(e) => onChange({ kind: "new", newName: e.target.value })}
            maxLength={SECTION_NAME_MAX}
            required
            // Not blank once trimmed, as the server requires: a browser then
            // refuses the submit and says why; the form's own check backs it.
            pattern=".*\S.*"
            className="mt-1 block w-full rounded border border-gray-300 px-3 py-2 text-sm"
          />
        </label>
      )}
    </div>
  );
}
