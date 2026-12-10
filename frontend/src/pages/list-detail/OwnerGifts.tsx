import { useState, useRef, useMemo, useCallback, type FormEvent, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import {
  DragDropProvider,
  useDroppable,
  type DragDropManager,
  type DragEndEvent,
  type DragOverEvent,
} from "@dnd-kit/react";
import { useSortable } from "@dnd-kit/react/sortable";
import toast from "react-hot-toast";
import { createGift, updateGift, deleteGift } from "../../api/gifts";
import { arrangeList, createSection } from "../../api/lists";
import { fetchUrlMeta } from "../../api/meta";
import type { GiftListDetailOwner, GiftOwnerView, ListArrangement, ListSection } from "../../types";
import {
  arrangementOf,
  giftMoveOnto,
  groupBySection,
  moveGift,
  moveSection,
  sameArrangement,
  type GiftDropTarget,
} from "../../lib/arrangement";
import { formatMoney, sumMoney } from "../../lib/money";
import { giftWriteError } from "../../lib/gift-write-error";
import { failureMessage } from "../../lib/request-failure";
import { useTimeout } from "../../hooks/useTimeout";
import { useStrippedSearchParam } from "../../hooks/useSearchParamState";
import { GiftInfo, MultipleGiftLine, MULTIPLE_GIFT_LINE } from "./GiftInfo";
import { OwnerSectionHeading } from "./SectionHeading";
import { Grip } from "./Grip";
import {
  NO_SECTION,
  isUnnamedNewSection,
  sectionChoiceOf,
  sectionHeadingId,
  sectionWriteError,
  type SectionChoice,
} from "../../lib/sections";
import { SectionNameForm, SectionPicker } from "./SectionForm";

type QueryClient = ReturnType<typeof useQueryClient>;

/** Said when the server refuses an arrangement because the list moved on under
 * the page: a gift added, deleted or reordered elsewhere (ADR 0019). */
export const STALE_ARRANGEMENT = "This list changed somewhere else. Your move was not saved.";

/** What the page drags: a gift, a section, and the group a gift is dropped
 * into — a section's gifts, or the unsectioned ones. Each accepts only its own
 * kind, so a section never lands among the gifts, and nothing lands above the
 * unsectioned group, which is not a section and does not move. */
const GIFT = "gift";
const SECTION = "section";
const GROUP = "group";

/** `CollisionPriority.Low` in `@dnd-kit/abstract`, which the page does not
 * depend on directly. A group holding gifts takes it, so a gift under the
 * pointer wins over the group around it. An empty group keeps the library's
 * default: lowered too, it would lose to every gift in reach and could never
 * be dropped into, by pointer or by arrow key. */
const GROUP_UNDER_ITS_GIFTS = 1;

/** A group's droppable id: the section's, or the unsectioned gifts'. */
const groupId = (section: number | null) => `group-${section ?? "unsectioned"}`;

/** A drag: the list as it read when the drag began or was dropped, the list
 * as the drag has rearranged it, and whether it has been dropped. */
interface Draft {
  base: GiftListDetailOwner;
  next: GiftListDetailOwner;
  dropped: boolean;
}

/**
 * The owner's gifts, always in the **arrangement** (`CONTEXT.md`): there is no
 * sort on this page, because a drop position means nothing under a sort
 * (ADR 0019). The unsectioned gifts come first under no heading, then each
 * section under its heading, empty ones included. Every gift row and every
 * section heading carries a grip. A gift can be dropped anywhere in any group,
 * and a section anywhere among the sections. A drop shows the new arrangement
 * at once and saves it in the background, snapping back if the save fails.
 *
 * While a drag is in flight the page renders from a **draft** of the list,
 * moved as the dragged thing passes over others (`lib/arrangement.ts`). The
 * page moves the rows, never the drag library: the library moves the DOM
 * itself, and a row it carried from one group to another is one React still
 * renders in the first. A refetch landing mid-drag does not move the rows
 * under the owner's hand; the drop is sent as usual, and the server's 409 says
 * whether the list changed meanwhile (ADR 0019). Once dropped, the draft shows
 * until the cache holds the drop, so the rows never flick back to the old
 * order in between, and it is gone when the save settles or the drag is
 * cancelled.
 */
export function OwnerGifts({
  list,
  listId,
  queryClient,
}: {
  list: GiftListDetailOwner;
  listId: number;
  queryClient: QueryClient;
}) {
  // The owner's page has no sort, so an old link's `?sort=` is a dead
  // parameter: stripped, with a replace, the way a bad value is healed (rule 8).
  useStrippedSearchParam("sort");

  const [addingSection, setAddingSection] = useState(false);
  // The ref is what the drag handlers read, since several drag-overs can land
  // before React renders the state they set; the state is what renders.
  const draftRef = useRef<Draft | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const putDraft = useCallback((next: Draft | null) => {
    draftRef.current = next;
    setDraft(next);
  }, []);
  const arrangeMutation = useArrangeMutation(listId, queryClient, () => putDraft(null));
  // A dropped draft yields as soon as the cache moves past the list it was
  // dropped on: to the drop's own optimistic write, or its rollback.
  const shown = draft && (!draft.dropped || draft.base === list) ? draft.next : list;
  const grouped = useMemo(() => groupBySection(shown.gifts, shown.sections), [shown.gifts, shown.sections]);
  const saving = arrangeMutation.isPending;

  function dragOver(event: DragOverEvent, manager: DragDropManager) {
    const current = draftRef.current;
    const { source, target, shape } = event.operation;
    if (!current || !source || !target) return;
    // The page moves the rows itself (see above), so the library must not.
    event.preventDefault();
    if (source.id === target.id) return;

    let next = current.next;
    if (source.type === SECTION) {
      const toIndex = next.sections.findIndex((section) => section.id === target.data?.sectionId);
      if (toIndex !== -1) next = moveSection(next, { sectionId: source.data?.sectionId, toIndex }).list;
    } else {
      const below = !!shape && !!target.shape && shape.current.center.y > target.shape.center.y;
      const over: GiftDropTarget =
        target.type === GROUP ? { section: target.data?.section, below } : { giftId: Number(target.id), below };
      const move = giftMoveOnto(next, Number(source.id), over);
      if (move) next = moveGift(next, move).list;
    }
    if (next === current.next) return;
    putDraft({ ...current, next });
    // As the library's own sorting does: once the rows have moved, the dragged
    // thing is its own target again, so passing back over the row it just
    // swapped with is a new drag-over rather than one already spent.
    void manager.renderer.rendering.then(() => manager.actions.setDropTarget(source.id));
  }

  function dragEnd(event: DragEndEvent) {
    const current = draftRef.current;
    if (!current || event.canceled) return putDraft(null);
    const body = arrangementOf(current.next);
    if (sameArrangement(body, arrangementOf(current.base))) return putDraft(null);
    putDraft({ base: list, next: current.next, dropped: true });
    arrangeMutation.mutate({ list: current.next, body });
  }

  return (
    <>
      <AddGiftForm
        listId={listId}
        sections={list.sections}
        queryClient={queryClient}
        aside={
          <button
            type="button"
            onClick={() => setAddingSection(true)}
            disabled={addingSection}
            className="shrink-0 rounded bg-gray-200 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-300 disabled:opacity-50"
          >
            Add section
          </button>
        }
      />
      {addingSection && (
        <AddSectionForm listId={listId} queryClient={queryClient} onDone={() => setAddingSection(false)} />
      )}

      {list.gifts.length === 0 && list.sections.length === 0 ? (
        <p className="text-gray-500">No gifts yet. Add one above.</p>
      ) : (
        <>
          <ListTotal gifts={list.gifts} />
          <DragDropProvider
            onDragStart={() => putDraft({ base: list, next: list, dropped: false })}
            onDragOver={dragOver}
            onDragEnd={dragEnd}
          >
            {/* With a section on the list, the unsectioned group stays a drop
                target even when empty, so a gift can always be taken out of
                every section. Without one, an empty list says so above. */}
            {(grouped.unsectioned.length > 0 || grouped.sections.length > 0) && (
              <GiftGroup
                section={null}
                gifts={grouped.unsectioned}
                empty="No gifts outside a section. Drag one here to take it out of its section."
                saving={saving}
                sections={list.sections}
                listId={listId}
                queryClient={queryClient}
              />
            )}
            {grouped.sections.map(({ section, gifts }, index) => (
              <OwnerSection
                key={section.id}
                section={section}
                index={index}
                gifts={gifts}
                saving={saving}
                sections={list.sections}
                listId={listId}
                queryClient={queryClient}
              />
            ))}
          </DragDropProvider>
        </>
      )}
    </>
  );
}

/**
 * One section on the owner's page: its heading, with a grip that carries the
 * whole section and its gifts among the other sections, and its gifts. A
 * section being renamed cannot be dragged, and nor can any while a drop is
 * still saving (see {@link OwnerGiftRow}).
 */
function OwnerSection({
  section,
  index,
  gifts,
  saving,
  sections,
  listId,
  queryClient,
}: {
  section: ListSection;
  index: number;
  gifts: GiftOwnerView[];
  saving: boolean;
  sections: ListSection[];
  listId: number;
  queryClient: QueryClient;
}) {
  const [renaming, setRenaming] = useState(false);
  const { ref, handleRef, isDragSource } = useSortable({
    id: `section-${section.id}`,
    index,
    type: SECTION,
    accept: SECTION,
    data: { sectionId: section.id },
    disabled: renaming || saving,
  });

  return (
    <section
      ref={ref}
      aria-labelledby={sectionHeadingId(section.id)}
      className={`space-y-2 rounded-lg${isDragSource ? " bg-gray-50 shadow-lg" : ""}`}
    >
      <OwnerSectionHeading
        section={section}
        giftCount={gifts.length}
        renaming={renaming}
        onRenamingChange={setRenaming}
        grip={<Grip label={`Reorder section ${section.name}`} handleRef={handleRef} />}
        listId={listId}
        queryClient={queryClient}
      />
      <GiftGroup
        section={section.id}
        gifts={gifts}
        empty="No gifts in this section yet."
        saving={saving}
        sections={sections}
        listId={listId}
        queryClient={queryClient}
      />
    </section>
  );
}

/**
 * One group of gifts — a section's, or (`section: null`) the unsectioned — and
 * the drop target that lets a gift in. An empty group shows `empty` in its
 * place, which is what a gift is dropped onto.
 */
function GiftGroup({
  section,
  gifts,
  empty,
  saving,
  sections,
  listId,
  queryClient,
}: {
  section: number | null;
  gifts: GiftOwnerView[];
  empty: string;
  saving: boolean;
  sections: ListSection[];
  listId: number;
  queryClient: QueryClient;
}) {
  const { ref } = useDroppable({
    id: groupId(section),
    type: GROUP,
    accept: GIFT,
    collisionPriority: gifts.length > 0 ? GROUP_UNDER_ITS_GIFTS : undefined,
    data: { section },
  });

  return (
    <div ref={ref}>
      {gifts.length > 0 ? (
        <ul className="divide-y divide-gray-200 rounded-lg bg-white shadow">
          {gifts.map((gift, index) => (
            <OwnerGiftRow
              key={gift.id}
              gift={gift}
              group={groupId(section)}
              index={index}
              saving={saving}
              sections={sections}
              listId={listId}
              queryClient={queryClient}
            />
          ))}
        </ul>
      ) : (
        // `data-empty-group` marks the stand-in a gift drops onto, for the
        // test layout (`src/test/drag-layout.ts`) to give it a place.
        <p data-empty-group className="rounded-lg border border-dashed border-gray-300 px-4 py-3 text-sm text-gray-500">
          {empty}
        </p>
      )}
    </div>
  );
}

/** **Add section**: asks for a name and creates the section last. A name the
 * list already holds, in any case, is refused with the server's sentence. */
function AddSectionForm({
  listId,
  queryClient,
  onDone,
}: {
  listId: number;
  queryClient: QueryClient;
  onDone: () => void;
}) {
  const mutation = useMutation({
    mutationFn: (name: string) => createSection(listId, name),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["list", listId] });
      onDone();
    },
  });

  return (
    <div className="rounded-lg bg-white p-4 shadow">
      <SectionNameForm
        submitLabel="Save"
        pendingLabel="Saving…"
        pending={mutation.isPending}
        error={mutation.isError ? sectionWriteError(mutation.error, "Failed to add section.") : null}
        onSubmit={(name) => mutation.mutate(name)}
        onCancel={onDone}
      />
    </div>
  );
}

/** The section a gift form's choice names, creating it first when it is new.
 * The new section's id is handed to `onCreated` straight away, so a gift write
 * that then fails is retried against that section rather than creating it twice. */
async function resolveSection(
  listId: number,
  choice: SectionChoice,
  onCreated: (choice: SectionChoice) => void,
): Promise<number | null> {
  if (choice.kind === "none") return null;
  if (choice.kind === "existing") return choice.id;
  const created = await createSection(listId, choice.newName.trim());
  onCreated(sectionChoiceOf(created.id));
  return created.id;
}

/**
 * Saving a drop. `onMutate` puts the new order in the `["list", listId]` cache
 * before the request leaves, so the page never waits on the server to show what
 * the owner just did; `onError` puts the old order back. A 409 means the page
 * itself is stale, so it is refetched too, and nothing is merged (ADR 0019).
 *
 * `onDone` runs when the save fails, before the old order goes back — so the
 * page's drag draft, dropped on that same old order, is gone before it could
 * show again — and once more when the save settles.
 */
function useArrangeMutation(listId: number, queryClient: QueryClient, onDone: () => void) {
  const key = ["list", listId];
  return useMutation({
    mutationFn: ({ body }: { list: GiftListDetailOwner; body: ListArrangement }) => arrangeList(listId, body),
    onMutate: async ({ list }) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<GiftListDetailOwner>(key);
      queryClient.setQueryData(key, list);
      return { previous };
    },
    onError: (err, _move, context) => {
      onDone();
      if (context?.previous) queryClient.setQueryData(key, context.previous);
      if (isAxiosError(err) && err.response?.status === 409) {
        queryClient.invalidateQueries({ queryKey: key });
        toast.error(STALE_ARRANGEMENT);
        return;
      }
      const why = failureMessage(err);
      toast.error(why ? `Your move was not saved. ${why}` : "Your move was not saved.");
    },
    onSuccess: (detail) => queryClient.setQueryData(key, detail),
    onSettled: onDone,
  });
}

/** The **list total** (`CONTEXT.md`): what the owner's asking prices add up to,
 * on a line of its own above the rows. A gift with no price is left out and
 * counted, so the figure never reads as more complete than it is; with nothing
 * priced there is no figure at all. */
function ListTotal({ gifts }: { gifts: GiftOwnerView[] }) {
  const { total, missing } = useMemo(() => sumMoney(gifts.map((gift) => gift.price)), [gifts]);
  const totalText = formatMoney(total);
  if (!totalText) return null;
  return (
    <div className="text-right">
      <p className="text-sm font-medium text-gray-900">Total: {totalText}</p>
      {missing > 0 && (
        <p className="text-xs text-gray-500">
          {missing === 1
            ? "1 gift without a price isn't included."
            : `${missing} gifts without a price aren't included.`}
        </p>
      )}
    </div>
  );
}

/**
 * One of the owner's gifts, and its place in the arrangement.
 *
 * A drag starts from the {@link Grip} and nowhere else. From the keyboard, the
 * arrow keys carry the gift past the end of its group into the next one. A row
 * being edited cannot be dragged.
 *
 * Nor can any row while a drop is still saving. A second drop would be built
 * on the first one's unconfirmed order: if the first then failed, its rollback
 * would wipe the second from the screen while the second's request still
 * saved the first move. One save at a time keeps the snapshot honest.
 */
function OwnerGiftRow({
  gift,
  group,
  index,
  saving,
  sections,
  listId,
  queryClient,
}: {
  gift: GiftOwnerView;
  /** The droppable id of the group the row is in. */
  group: string;
  index: number;
  saving: boolean;
  sections: ListSection[];
  listId: number;
  queryClient: QueryClient;
}) {
  const [editing, setEditing] = useState(false);
  const { ref, handleRef, isDragSource } = useSortable({
    id: gift.id,
    index,
    group,
    type: GIFT,
    accept: GIFT,
    disabled: editing || saving,
  });
  const priceText = formatMoney(gift.price);

  if (editing) {
    return (
      <li ref={ref} className="px-4 py-3">
        <EditGiftForm
          gift={gift}
          sections={sections}
          listId={listId}
          queryClient={queryClient}
          onDone={() => setEditing(false)}
        />
      </li>
    );
  }

  return (
    <li ref={ref} className={`flex items-start gap-2 bg-white py-3 pl-2 pr-4${isDragSource ? " shadow-lg" : ""}`}>
      <Grip label={`Reorder ${gift.name}`} handleRef={handleRef} />
      <div className="flex min-w-0 flex-1 flex-col gap-2 md:flex-row md:items-center md:justify-between">
        <div className="min-w-0 md:flex-1">
          <GiftInfo name={gift.name} description={gift.description} url={gift.url} price={gift.price} />
          {gift.is_multiple && <MultipleGiftLine />}
        </div>
        <div className="flex items-center justify-between md:justify-end gap-2 shrink-0 md:ml-4">
          {priceText && <span className="text-sm text-gray-500 md:hidden">{priceText}</span>}
          <div className="flex gap-2 ml-auto md:ml-0">
            <button
              onClick={() => setEditing(true)}
              className="rounded bg-gray-200 px-3 py-1 text-sm font-medium text-gray-700 hover:bg-gray-300"
            >
              Edit
            </button>
            <DeleteGiftButton giftId={gift.id} listId={listId} queryClient={queryClient} />
          </div>
        </div>
      </div>
    </li>
  );
}

function AddGiftForm({
  listId,
  sections,
  queryClient,
  aside,
}: {
  listId: number;
  sections: ListSection[];
  queryClient: QueryClient;
  /** Shown beside the *Add a gift* toggle: the page's **Add section** control. */
  aside: ReactNode;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [section, setSection] = useState<SectionChoice>(NO_SECTION);
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState("");
  const [isMultiple, setIsMultiple] = useState(false);
  const [isFetching, setIsFetching] = useState(false);
  const urlDebounce = useTimeout();
  const fetchIdRef = useRef(0);
  const nameRef = useRef("");
  const descriptionRef = useRef("");
  const priceRef = useRef("");

  const mutation = useMutation({
    mutationFn: async ({
      choice,
      ...data
    }: {
      choice: SectionChoice;
      name: string;
      description?: string;
      url?: string;
      price?: string;
      is_multiple: boolean;
    }) => {
      const sectionId = await resolveSection(listId, choice, setSection);
      return createGift(listId, sectionId === null ? data : { ...data, section_id: sectionId });
    },
    // Settled, not succeeded: a new section may have been made before the
    // gift write failed, and the page should show it.
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["list", listId] }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["lists"] });
      setUrl("");
      setName("");
      setDescription("");
      setPrice("");
      setIsMultiple(false);
      setSection(NO_SECTION);
      nameRef.current = "";
      descriptionRef.current = "";
      priceRef.current = "";
      setIsOpen(false);
    },
  });

  function updateName(value: string) {
    setName(value);
    nameRef.current = value;
  }

  function updateDescription(value: string) {
    setDescription(value);
    descriptionRef.current = value;
  }

  function updatePrice(value: string) {
    setPrice(value);
    priceRef.current = value;
  }

  function handleUrlChange(value: string) {
    setUrl(value);

    urlDebounce.clear();

    if (!value.startsWith("http://") && !value.startsWith("https://")) return;

    const currentFetchId = ++fetchIdRef.current;

    urlDebounce.start(async () => {
      setIsFetching(true);
      try {
        const meta = await fetchUrlMeta(value);
        if (fetchIdRef.current !== currentFetchId) return;
        if (meta.title && !nameRef.current) updateName(meta.title);
        if (meta.description && !descriptionRef.current) updateDescription(meta.description);
        if (meta.price && !priceRef.current) updatePrice(meta.price);
      } catch {
        // Best-effort — ignore failures
      } finally {
        if (fetchIdRef.current === currentFetchId) setIsFetching(false);
      }
    }, 500);
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (isUnnamedNewSection(section)) return;
    mutation.mutate({
      choice: section,
      name,
      description: description || undefined,
      url: url || undefined,
      price: price || undefined,
      is_multiple: isMultiple,
    });
  }

  function handleClear() {
    setUrl("");
    updateName("");
    updateDescription("");
    updatePrice("");
    setIsMultiple(false);
    setSection(NO_SECTION);
    urlDebounce.clear();
    setIsFetching(false);
  }

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => { if (isOpen) handleClear(); setIsOpen(!isOpen); }}
          className={`flex flex-1 items-center justify-between rounded px-4 py-2 text-base font-bold text-white uppercase tracking-wide ${isOpen ? "bg-gray-500 hover:bg-gray-600" : "bg-blue-600 hover:bg-blue-700"}`}
        >
          Add a gift
          <span className="ml-2">{isOpen ? "▲" : "▼"}</span>
        </button>
        {aside}
      </div>

      {isOpen && (
        <form onSubmit={handleSubmit} className="rounded-lg bg-white p-4 shadow space-y-3">
          {mutation.isError && (
            <p className="text-sm text-red-600">{giftWriteError(mutation.error, "Failed to add gift.")}</p>
          )}

          {/* Row 1: URL + Price */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto]">
            <label htmlFor="add-gift-url" className="block">
              <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide">URL</span>
              <input
                id="add-gift-url"
                type="url"
                placeholder="https://..."
                value={url}
                onChange={(e) => handleUrlChange(e.target.value)}
                className="mt-1 block w-full rounded border border-gray-300 px-3 py-2 text-sm"
              />
            </label>
            <label htmlFor="add-gift-price" className="block">
              <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Price</span>
              <input
                id="add-gift-price"
                type="text"
                placeholder={isFetching ? "Loading…" : ""}
                value={price}
                onChange={(e) => updatePrice(e.target.value)}
                className={`mt-1 block w-full rounded border border-gray-300 px-3 py-2 text-sm sm:w-28${isFetching ? " animate-pulse bg-gray-50" : ""}`}
              />
            </label>
          </div>
          {isFetching && <p className="text-xs text-blue-500 -mt-2">Fetching details…</p>}

          {/* Row 2: Name (full width) */}
          <label className="block">
            <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Name *</span>
            <input
              type="text"
              placeholder={isFetching ? "Loading…" : ""}
              value={name}
              onChange={(e) => updateName(e.target.value)}
              className={`mt-1 block w-full rounded border border-gray-300 px-3 py-2 text-sm${isFetching ? " animate-pulse bg-gray-50" : ""}`}
              required
            />
          </label>

          {/* Row 3: Description textarea (full width) */}
          <label className="block">
            <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Description</span>
            <textarea
              placeholder={isFetching ? "Loading…" : ""}
              value={description}
              onChange={(e) => updateDescription(e.target.value)}
              rows={2}
              className={`mt-1 block w-full rounded border border-gray-300 px-3 py-2 text-sm${isFetching ? " animate-pulse bg-gray-50" : ""}`}
            />
          </label>

          <SectionPicker sections={sections} value={section} onChange={setSection} />

          <MultipleGiftCheckbox checked={isMultiple} onChange={setIsMultiple} />

          {/* Row 4: Buttons */}
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={mutation.isPending}
              className="rounded bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {mutation.isPending ? "Adding…" : "Add"}
            </button>
            <button
              type="button"
              onClick={handleClear}
              className="rounded bg-gray-200 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-300"
            >
              Clear
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

/** An edit form's optional field as the update should carry it: blank is null. */
function blankToNull(value: string): string | null {
  return value.trim() === "" ? null : value;
}

function EditGiftForm({
  gift,
  sections,
  listId,
  queryClient,
  onDone,
}: {
  gift: GiftOwnerView;
  sections: ListSection[];
  listId: number;
  queryClient: QueryClient;
  onDone: () => void;
}) {
  const [name, setName] = useState(gift.name);
  const [description, setDescription] = useState(gift.description ?? "");
  const [url, setUrl] = useState(gift.url ?? "");
  const [price, setPrice] = useState(gift.price ?? "");
  const [isMultiple, setIsMultiple] = useState(gift.is_multiple);
  const [section, setSection] = useState<SectionChoice>(sectionChoiceOf(gift.section_id));

  const mutation = useMutation({
    mutationFn: async ({
      choice,
      ...data
    }: {
      choice: SectionChoice;
      name?: string;
      description?: string | null;
      url?: string | null;
      price?: string | null;
      is_multiple: boolean;
    }) => {
      // Always sent, so "No section" is an explicit null rather than an
      // omission the server reads as "leave it where it is". An unchanged
      // section leaves the gift in its place.
      const sectionId = await resolveSection(listId, choice, setSection);
      return updateGift(listId, gift.id, { ...data, section_id: sectionId });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["list", listId] }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["lists"] });
      onDone();
    },
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (isUnnamedNewSection(section)) return;
    mutation.mutate({
      choice: section,
      name,
      // An emptied field is sent as null: omitted, the server reads it as
      // "leave it alone" and the old value survives the save. For the price
      // that would also keep it in the list total (NEU-2665).
      description: blankToNull(description),
      url: blankToNull(url),
      price: blankToNull(price),
      // Always sent, so unticking is a write rather than an omission the
      // server would read as "leave it alone".
      is_multiple: isMultiple,
    });
  }

  return (
    <form onSubmit={handleSubmit} className="rounded-lg bg-white p-4 shadow space-y-3">
      {mutation.isError && (
        <p className="text-sm text-red-600">{giftWriteError(mutation.error, "Failed to update gift.")}</p>
      )}

      {/* Row 1: URL + Price */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto]">
        <label className="block">
          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide">URL</span>
          <input
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://..."
            className="mt-1 block w-full rounded border border-gray-300 px-3 py-2 text-sm"
          />
        </label>
        <label className="block">
          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Price</span>
          <input
            type="text"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            className="mt-1 block w-full rounded border border-gray-300 px-3 py-2 text-sm sm:w-28"
          />
        </label>
      </div>

      {/* Row 2: Name (full width) */}
      <label className="block">
        <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Name *</span>
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="mt-1 block w-full rounded border border-gray-300 px-3 py-2 text-sm"
          required
        />
      </label>

      {/* Row 3: Description textarea (full width) */}
      <label className="block">
        <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Description</span>
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          rows={2}
          className="mt-1 block w-full rounded border border-gray-300 px-3 py-2 text-sm"
        />
      </label>

      <SectionPicker sections={sections} value={section} onChange={setSection} />

      <MultipleGiftCheckbox checked={isMultiple} onChange={setIsMultiple} />

      {/* Row 4: Buttons */}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={mutation.isPending}
          className="rounded bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
        >
          {mutation.isPending ? "Saving…" : "Save"}
        </button>
        <button
          type="button"
          onClick={onDone}
          className="rounded bg-gray-200 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-300"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

/** The owner's setting on the add and edit forms. It never asks about claims:
 * the owner may change it either way at any time (ADR 0018). */
function MultipleGiftCheckbox({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="flex items-center gap-2 text-sm text-gray-700">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="h-4 w-4 rounded border-gray-300 text-blue-600"
      />
      {MULTIPLE_GIFT_LINE}
    </label>
  );
}

function DeleteGiftButton({
  giftId,
  listId,
  queryClient,
}: {
  giftId: number;
  listId: number;
  queryClient: QueryClient;
}) {
  const mutation = useMutation({
    mutationFn: () => deleteGift(listId, giftId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["list", listId] });
      queryClient.invalidateQueries({ queryKey: ["lists"] });
    },
    onError: () => toast.error("Failed to delete gift."),
  });

  return (
    <button
      onClick={() => mutation.mutate()}
      disabled={mutation.isPending}
      className="rounded bg-red-600 px-3 py-1 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50"
    >
      {mutation.isPending ? "…" : "Delete"}
    </button>
  );
}
