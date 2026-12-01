import type { ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import { deleteSection, renameSection } from "../../api/lists";
import type { ListSection } from "../../types";
import { sectionHeadingId, sectionWriteError } from "../../lib/sections";
import { SectionNameForm } from "./SectionForm";

type QueryClient = ReturnType<typeof useQueryClient>;

const HEADING_CLASS = "text-sm font-semibold uppercase tracking-wide text-gray-600";

/** A section's heading as a viewer reads it: plain text, no controls. */
export function ViewerSectionHeading({ section }: { section: ListSection }) {
  return (
    <h2 id={sectionHeadingId(section.id)} className={`${HEADING_CLASS} pt-2`}>
      {section.name}
    </h2>
  );
}

/**
 * A section's heading on the owner's page, with **Rename** and **Delete** as
 * visible controls (`CONTEXT.md` rule 12). Rename edits the name in place.
 *
 * Delete asks nothing and is not painted as danger (rule 11): it loses
 * nothing, because the section's gifts are kept and join the bottom of the
 * unsectioned gifts. When there were gifts to move, a toast says where they
 * went.
 *
 * `grip` is the control that drags the section (NEU-2674). It is not shown
 * while the name is being edited; whether the section is renaming is held by
 * the caller, which must not let a section mid-rename be dragged.
 */
export function OwnerSectionHeading({
  section,
  giftCount,
  renaming,
  onRenamingChange: setRenaming,
  grip,
  listId,
  queryClient,
}: {
  section: ListSection;
  giftCount: number;
  renaming: boolean;
  onRenamingChange: (renaming: boolean) => void;
  grip: ReactNode;
  listId: number;
  queryClient: QueryClient;
}) {
  const key = ["list", listId];

  const renameMutation = useMutation({
    mutationFn: (name: string) => renameSection(listId, section.id, name),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: key });
      setRenaming(false);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () => deleteSection(listId, section.id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: key });
      if (giftCount > 0) toast.success(`${section.name} deleted. Its gifts are no longer in a section.`);
    },
    onError: () => toast.error(`Failed to delete ${section.name}.`),
  });

  if (renaming) {
    return (
      <div className="rounded-lg bg-white p-4 shadow">
        <SectionNameForm
          initialName={section.name}
          submitLabel="Save"
          pendingLabel="Saving…"
          pending={renameMutation.isPending}
          error={renameMutation.isError ? sectionWriteError(renameMutation.error, "Failed to rename section.") : null}
          onSubmit={(name) => renameMutation.mutate(name)}
          onCancel={() => {
            renameMutation.reset();
            setRenaming(false);
          }}
        />
      </div>
    );
  }

  return (
    <div className="flex items-center justify-between gap-2 pt-2">
      <div className="flex min-w-0 items-center gap-2">
        {grip}
        <h2 id={sectionHeadingId(section.id)} className={`${HEADING_CLASS} min-w-0 break-words`}>
          {section.name}
        </h2>
      </div>
      <div className="flex shrink-0 gap-2">
        <button
          type="button"
          onClick={() => setRenaming(true)}
          aria-label={`Rename section ${section.name}`}
          className="rounded bg-gray-200 px-3 py-1 text-sm font-medium text-gray-700 hover:bg-gray-300"
        >
          Rename
        </button>
        <button
          type="button"
          onClick={() => deleteMutation.mutate()}
          disabled={deleteMutation.isPending}
          aria-label={`Delete section ${section.name}`}
          className="rounded bg-gray-200 px-3 py-1 text-sm font-medium text-gray-700 hover:bg-gray-300 disabled:opacity-50"
        >
          {deleteMutation.isPending ? "…" : "Delete"}
        </button>
      </div>
    </div>
  );
}
