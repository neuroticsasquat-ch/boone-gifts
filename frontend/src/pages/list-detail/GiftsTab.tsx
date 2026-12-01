import { useState, useMemo } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import * as Sentry from "@sentry/react";
import { isAxiosError } from "axios";
import { claimGift, unclaimGift, purchaseGift, unpurchaseGift } from "../../api/gifts";
import type { ClaimOccasion, GiftListDetailOwner, GiftListDetailViewer, Gift } from "../../types";
import { groupBySection } from "../../lib/arrangement";
import { sectionHeadingId } from "../../lib/sections";
import { formatMoney } from "../../lib/money";
import { allShoppingKey } from "../../lib/shopping";
import { useEnumSearchParam } from "../../hooks/useSearchParamState";
import { ConfirmDialog, type ConfirmAction } from "../../components/ConfirmDialog";
import toast from "react-hot-toast";
import { GiftInfo, MultipleGiftLine } from "./GiftInfo";
import { OwnerGifts } from "./OwnerGifts";
import { ViewerSectionHeading } from "./SectionHeading";

/** A viewer's gift sort. `list` is the **arrangement** (`CONTEXT.md`), the
 *  owner's order, shown as "List order"; a price sort is the viewer's own
 *  passing preference. The owner's page has no sort at all, and strips the key
 *  (ADR 0019). An old `?sort=added` is healed to `list` like any unknown value. */
const GIFT_SORTS = ["list", "price_asc", "price_desc"] as const;
type GiftSort = (typeof GIFT_SORTS)[number];

/** `gifts` in the viewer's sort. A price sort is applied within one group — a
 * section, or the unsectioned gifts — never across the list: the sections are
 * the owner's statement of how the list reads (ADR 0019). A gift with no price
 * sorts last. `list` keeps the arrangement the gifts arrived in. */
function sortGifts(gifts: Gift[], sort: GiftSort): Gift[] {
  if (sort === "list") return gifts;
  const direction = sort === "price_asc" ? 1 : -1;
  return [...gifts].sort((a, b) => {
    if (a.price === null) return 1;
    if (b.price === null) return -1;
    return direction * (Number(a.price) - Number(b.price));
  });
}

/** The viewer branch's filter. No owner equivalent — an owner sees no claims. */
const GIFT_FILTERS = ["all", "available", "mine"] as const;
type GiftFilter = (typeof GIFT_FILTERS)[number];

interface GiftsTabProps {
  list: GiftListDetailOwner | GiftListDetailViewer;
  listId: number;
  isOwner: boolean;
  queryClient: ReturnType<typeof useQueryClient>;
}

export function GiftsTab({ list, listId, isOwner, queryClient }: GiftsTabProps) {
  if (isOwner) {
    return <OwnerGifts list={list as GiftListDetailOwner} listId={listId} queryClient={queryClient} />;
  }
  return <ViewerGifts list={list as GiftListDetailViewer} listId={listId} queryClient={queryClient} />;
}

/** A gift is **open to me** when I hold no claim on it and it either has no
 * claims or is a multiple gift (`CONTEXT.md`). The "Still available" filter and
 * the row's claim button both ask this one question, so they cannot disagree. */
function isOpenToMe(gift: Gift): boolean {
  return !gift.claimed_by_me && (gift.claim_count === 0 || gift.is_multiple);
}

/** The claim count as the row says it, or null when it says nothing. Shown on a
 * multiple gift once it holds a claim, and on any gift holding two or more — a
 * gift unmarked after it was claimed several times, whose claimers should not be
 * left guessing why it now reads "Taken". The viewer's own claim is counted. */
function claimCountText(gift: Gift): string | null {
  if (gift.claim_count === 0) return null;
  if (!gift.is_multiple && gift.claim_count < 2) return null;
  return gift.claim_count === 1 ? "Claimed 1 time" : `Claimed ${gift.claim_count} times`;
}

// --- Viewer Gifts ---

function ViewerGifts({
  list,
  listId,
  queryClient,
}: {
  list: GiftListDetailViewer;
  listId: number;
  queryClient: ReturnType<typeof useQueryClient>;
}) {
  const [giftFilter, setGiftFilter] = useEnumSearchParam<GiftFilter>("filter", {
    mode: "replace",
    values: GIFT_FILTERS,
    fallback: "all",
  });
  const [giftSort, setGiftSort] = useEnumSearchParam<GiftSort>("sort", {
    mode: "replace",
    values: GIFT_SORTS,
    fallback: "list",
  });

  // Filtered first, then grouped, then sorted within each group. A heading is
  // shown only while a gift sits under it, which covers a section the owner
  // left empty and one this viewer's filter has emptied (spec §5.4).
  const groups = useMemo(() => {
    let gifts = list.gifts;
    if (giftFilter === "available") gifts = gifts.filter(isOpenToMe);
    if (giftFilter === "mine") gifts = gifts.filter((g) => g.claimed_by_me);
    const grouped = groupBySection(gifts, list.sections);
    return [
      { section: null, gifts: sortGifts(grouped.unsectioned, giftSort) },
      ...grouped.sections.map(({ section, gifts }) => ({ section, gifts: sortGifts(gifts, giftSort) })),
    ].filter((group) => group.gifts.length > 0);
  }, [list.gifts, list.sections, giftFilter, giftSort]);

  function renderRows(gifts: Gift[]) {
    return (
      <ul className="divide-y divide-gray-200 rounded-lg bg-white shadow">
        {gifts.map((gift) => (
          <ViewerGiftRow
            key={gift.id}
            gift={gift}
            listId={listId}
            queryClient={queryClient}
            isArchived={list.is_archived}
            candidates={list.claim_candidates}
            options={list.claim_options}
          />
        ))}
      </ul>
    );
  }

  return (
    <>
      {list.is_archived && (
        <p className="rounded-lg bg-yellow-50 px-4 py-3 text-sm text-yellow-800 border border-yellow-200">
          This list has been archived.
        </p>
      )}

      {list.gifts.length === 0 ? (
        <p className="text-gray-500">No gifts on this list yet.</p>
      ) : (
        <>
          <div className="flex gap-2 flex-wrap">
            <select
              value={giftFilter}
              onChange={(e) => setGiftFilter(e.target.value as GiftFilter)}
              className="rounded border border-gray-300 px-2 py-1 text-xs text-gray-600"
            >
              <option value="all">All gifts</option>
              <option value="available">Still available</option>
              <option value="mine">I'm getting</option>
            </select>
            <select
              value={giftSort}
              onChange={(e) => setGiftSort(e.target.value as GiftSort)}
              className="rounded border border-gray-300 px-2 py-1 text-xs text-gray-600"
            >
              <option value="list">List order</option>
              <option value="price_asc">Price: low → high</option>
              <option value="price_desc">Price: high → low</option>
            </select>
          </div>
          {groups.map(({ section, gifts }) =>
            section === null ? (
              <div key="unsectioned">{renderRows(gifts)}</div>
            ) : (
              <section key={section.id} aria-labelledby={sectionHeadingId(section.id)} className="space-y-2">
                <ViewerSectionHeading section={section} />
                {renderRows(gifts)}
              </section>
            ),
          )}
        </>
      )}
    </>
  );
}

// --- Viewer Gift Components ---

// "Never mind" is the wording the unclaim confirmation has always used, and
// NEU-1319's audit kept it — what that audit changed is *when* the dialog is
// raised at all, not how it reads once it is.
const UNCLAIM_ACTIONS: ConfirmAction[] = [{ id: "unclaim", label: "Never mind", tone: "danger" }];

/**
 * What unclaiming a purchased gift costs, named. The amount is optional at the
 * row — a claimer can tick "bought" and skip the figure, which is a first-class
 * answer rather than a missing value — so the sentence that mentions one is
 * only used when there is one to mention.
 */
function unclaimLoss(gift: Gift): string {
  const paid = formatMoney(gift.amount_paid);
  return paid === null
    ? "You marked this bought. That will be forgotten."
    : `You marked this bought. That, and the ${paid} you recorded, will be forgotten.`;
}

function ViewerGiftRow({
  gift,
  listId,
  queryClient,
  isArchived,
  candidates,
  options,
}: {
  gift: Gift;
  listId: number;
  queryClient: ReturnType<typeof useQueryClient>;
  isArchived: boolean;
  candidates: ClaimOccasion[];
  options: ClaimOccasion[];
}) {
  // The whole prompting rule. Two or more candidates is the *only* shape with a
  // genuine choice in it; 0 and 1 are the overwhelmingly common path and stay
  // exactly as fast as they are today — one click, no question asked.
  const mustAsk = candidates.length >= 2;
  const [choosing, setChoosing] = useState(false);
  const [confirmingUnclaim, setConfirmingUnclaim] = useState(false);

  const claimMutation = useMutation({
    mutationFn: (occasionId?: number) => claimGift(listId, gift.id, occasionId),
    onSuccess: () => {
      setChoosing(false);
      queryClient.invalidateQueries({ queryKey: ["list", listId] });
      // The claim, and the occasion it was filed under, move that occasion's
      // my_claimed_count and last_activity_at on the /lists strip.
      queryClient.invalidateQueries({ queryKey: ["occasions"] });
      // And the giftee's counts on every budget line the page's budget card
      // reads — every scope, since the server decides which this claim reaches.
      queryClient.invalidateQueries({ queryKey: allShoppingKey() });
    },
    onError: (err) => {
      // 400 `ambiguous_occasion` means this client failed to prompt when it
      // should have — a bug signal, not a routine branch. The one innocent way
      // to reach it is a share added while the page sat open, turning one
      // candidate into two, so refetch and let the user click again.
      if (isAxiosError(err) && err.response?.status === 400 && err.response.data?.detail === "ambiguous_occasion") {
        // Reported, not just recovered from. A share added while the page sat
        // open is the one innocent way here; every other way is this client
        // having stopped prompting, which nothing else would ever catch.
        Sentry.captureException(err, { tags: { claim_filing: "ambiguous_occasion" } });
        queryClient.invalidateQueries({ queryKey: ["list", listId] });
        toast.error("This list reaches more occasions than it did a moment ago. Try again to choose one.");
        return;
      }
      toast.error("Failed to claim gift.");
    },
  });

  const unclaimMutation = useMutation({
    mutationFn: () => unclaimGift(listId, gift.id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["list", listId] });
      queryClient.invalidateQueries({ queryKey: ["occasions"] });
      queryClient.invalidateQueries({ queryKey: allShoppingKey() });
    },
    onError: () => toast.error("Failed to unclaim gift."),
  });

  const isPending = claimMutation.isPending || unclaimMutation.isPending;

  // Three states, from the viewer's own claim and the gift's count alone: the
  // payload says nothing else about anyone else's claim (NEU-2662).
  const isMine = gift.claimed_by_me;
  const isAvailable = isOpenToMe(gift);
  const isTaken = !isMine && !isAvailable;
  const countText = claimCountText(gift);

  // Unclaiming a plain claim is one click from undone and invisible to
  // everybody, so it asks nothing. Unclaiming a *purchased* one destroys the
  // purchase and the amount recorded against it — `unclaim_gift` deletes the
  // row, so there is no purchase state left to reset — and that is what the
  // dialog is for (`CONTEXT.md` rule 11).
  const isPurchased = gift.purchased_at !== null;

  let rowStyle = "";
  let actionButton: React.ReactNode = null;

  if (isMine) {
    rowStyle = "border-l-4 border-green-500 bg-green-50";
    if (!isArchived) {
      actionButton = (
        <button
          onClick={() => (isPurchased ? setConfirmingUnclaim(true) : unclaimMutation.mutate())}
          disabled={isPending}
          className="rounded bg-yellow-600 px-2 py-0.5 text-xs font-medium text-white hover:bg-yellow-700 disabled:opacity-50"
        >
          {unclaimMutation.isPending ? "Saving…" : "Never mind"}
        </button>
      );
    }
  } else if (isTaken) {
    rowStyle = "bg-gray-50 opacity-50";
  } else if (isAvailable && !isArchived) {
    actionButton = (
      <button
        onClick={() => (mustAsk ? setChoosing(true) : claimMutation.mutate(undefined))}
        disabled={isPending || choosing}
        className="rounded bg-green-600 px-2 py-0.5 text-xs font-medium text-white hover:bg-green-700 disabled:opacity-50"
      >
        {claimMutation.isPending ? "Saving…" : "I'll get this"}
      </button>
    );
  }

  const priceText = formatMoney(gift.price);

  return (
    <li className={`px-4 py-2 ${rowStyle}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <GiftInfo name={gift.name} description={gift.description} url={gift.url} price={gift.price} />
        </div>
        <div className="flex items-center gap-2 shrink-0 pt-0.5">
          {isMine && <span className="text-xs text-green-700">✓ Yours</span>}
          {isTaken && <span className="text-xs text-gray-400">Taken</span>}
          {actionButton}
        </div>
      </div>
      {priceText && <p className="text-xs text-gray-400 mt-0.5">{priceText}</p>}
      {gift.is_multiple && <MultipleGiftLine />}
      {countText && <p className="text-xs text-gray-500 mt-0.5">{countText}</p>}
      {/* Gated on `mustAsk` as well as `choosing`: a refetch — including the one
          the 400 handler fires — can drop the candidates below two while the
          picker is open, and a picker with nothing left to choose strands the
          user on a permanently disabled Save. Closing it returns them to a
          button that now claims in one click, which is the right answer. */}
      {choosing && mustAsk && (
        <ClaimOccasionPrompt
          giftId={gift.id}
          candidates={candidates}
          options={options}
          isSaving={claimMutation.isPending}
          onCancel={() => setChoosing(false)}
          onChoose={(occasionId) => claimMutation.mutate(occasionId)}
        />
      )}
      {/* Shown on an archived list too, read-only: archiving takes the actions
          away, not the record of what the claimer already bought. */}
      {isMine && (
        <PurchaseControl
          gift={gift}
          listId={listId}
          queryClient={queryClient}
          disabled={isPending || isArchived}
        />
      )}
      <ConfirmDialog
        open={confirmingUnclaim}
        title="Are you sure you no longer want to get this gift?"
        body={unclaimLoss(gift)}
        actions={UNCLAIM_ACTIONS}
        onResolve={(id) => {
          if (id === "unclaim") unclaimMutation.mutate();
          setConfirmingUnclaim(false);
        }}
      />
    </li>
  );
}

/** How an occasion reads when two families both have one called "Christmas
 * 2026" — family first, matching the sharing summary line. An archived occasion
 * says so, the way an archived share target does on the sharing modal. */
function claimOccasionLabel(occasion: ClaimOccasion): string {
  const base = `${occasion.family.name} · ${occasion.name}`;
  return occasion.is_archived ? `${base} — archived` : base;
}

/** The one question asked before a claim with a genuine choice behind it
 * commits: which occasion to file it under (project spec §6.2).
 *
 * Reached only from `claim_candidates.length >= 2`. The filing is the claimer's
 * private record of their own spend and nobody else can see it, so this asks
 * once and never again for that gift — correcting it afterwards belongs to the
 * occasion's shopping tab (NEU-1274).
 *
 * **Nothing is pre-selected.** Picking the first candidate for the user would
 * be a guess recorded as a fact, and the sharing control already refuses the
 * identical shape client-side: choosing before committing, never after.
 *
 * `claim_options` is the wider `allowed` set, so an occasion that is no longer
 * suggested — an archived one — is still reachable behind "Show past
 * occasions". That is what makes the late-January claim filable under the
 * Christmas it was actually for (NEU-1269 spec §2.2).
 */
function ClaimOccasionPrompt({
  giftId,
  candidates,
  options,
  isSaving,
  onChoose,
  onCancel,
}: {
  giftId: number;
  candidates: ClaimOccasion[];
  options: ClaimOccasion[];
  isSaving: boolean;
  onChoose: (occasionId: number) => void;
  onCancel: () => void;
}) {
  const [chosen, setChosen] = useState("");
  const [showingPast, setShowingPast] = useState(false);

  const past = useMemo(() => {
    const suggested = new Set(candidates.map((o) => o.id));
    return options.filter((o) => !suggested.has(o.id));
  }, [candidates, options]);

  const choosable = showingPast ? [...candidates, ...past] : candidates;
  const selectId = `claim-occasion-${giftId}`;

  return (
    <div className="mt-1 space-y-1">
      <label htmlFor={selectId} className="block text-xs text-gray-600">
        Which occasion is this for?
      </label>
      <select
        id={selectId}
        value={chosen}
        onChange={(e) => setChosen(e.target.value)}
        className="block w-full max-w-xs rounded border border-gray-300 px-2 py-1 text-sm sm:w-auto"
      >
        <option value="">Choose an occasion…</option>
        {choosable.map((occasion) => (
          <option key={occasion.id} value={occasion.id}>
            {claimOccasionLabel(occasion)}
          </option>
        ))}
      </select>
      {past.length > 0 && !showingPast && (
        <button
          type="button"
          onClick={() => setShowingPast(true)}
          className="block text-xs text-blue-600 hover:underline"
        >
          Show past occasions
        </button>
      )}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => onChoose(Number(chosen))}
          disabled={chosen === "" || isSaving}
          className="rounded bg-green-600 px-2 py-0.5 text-xs font-medium text-white hover:bg-green-700 disabled:opacity-50"
        >
          {isSaving ? "Saving…" : "Save"}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={isSaving}
          className="rounded bg-gray-200 px-2 py-0.5 text-xs font-medium text-gray-700 hover:bg-gray-300 disabled:opacity-50"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

/** The claimer's own purchase state on a gift they have claimed: the tick, what
 * they paid, and the prompt that asks.
 *
 * Ticking **reveals** the prompt rather than recording the purchase — Save and
 * Skip are what commit it, so an amount the user meant to type is never lost to
 * a tick they wandered away from. Skip stays one click (project spec §6.3), and
 * unticking an unanswered prompt abandons it.
 *
 * Correcting a recorded amount is untick-then-tick: the server keeps
 * `amount_paid` through an untick, so re-ticking seeds the prompt with it.
 * There is deliberately no in-place edit here — post-hoc correction belongs to
 * the occasion's shopping tab (project spec §6.2, NEU-1274), which has the
 * claim id this payload does not carry.
 *
 * Rendered only for the claimer, and only ever inside the viewer row: the list's
 * owner sees no claim state at all, and `GiftOwnerView` carries none to render.
 */
function PurchaseControl({
  gift,
  listId,
  queryClient,
  disabled,
}: {
  gift: Gift;
  listId: number;
  queryClient: ReturnType<typeof useQueryClient>;
  disabled: boolean;
}) {
  const isPurchased = gift.purchased_at !== null;
  const [prompting, setPrompting] = useState(false);
  const [amount, setAmount] = useState("");

  const purchaseMutation = useMutation({
    // `undefined` is Skip — the field goes unset and the server leaves any
    // amount already recorded alone. An explicit null clears it.
    mutationFn: (amountPaid: string | null | undefined) => purchaseGift(listId, gift.id, amountPaid),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["list", listId] });
      // Buying moves my_bought_count and last_activity_at on the /lists strip,
      // and claiming then going straight back is the flow it exists for.
      queryClient.invalidateQueries({ queryKey: ["occasions"] });
      // It moves `spent` and `bought_count` on the budget card's lines too.
      queryClient.invalidateQueries({ queryKey: allShoppingKey() });
      setPrompting(false);
    },
    onError: () => toast.error("Failed to record the purchase."),
  });

  const unpurchaseMutation = useMutation({
    mutationFn: () => unpurchaseGift(listId, gift.id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["list", listId] });
      queryClient.invalidateQueries({ queryKey: ["occasions"] });
      queryClient.invalidateQueries({ queryKey: allShoppingKey() });
    },
    onError: () => toast.error("Failed to update the purchase."),
  });

  const isSaving = purchaseMutation.isPending || unpurchaseMutation.isPending;

  function openPrompt() {
    // Seeded from what the claimer themselves recorded, never from the owner's
    // asking price: a budget pre-filled with someone else's number reads as
    // fact and is a guess.
    setAmount(gift.amount_paid ?? "");
    setPrompting(true);
  }

  function handleToggle() {
    // Unticking a prompt that has not been answered abandons it. Nothing was
    // recorded by the tick, so there is nothing to undo on the server.
    if (prompting) {
      setPrompting(false);
    } else if (isPurchased) {
      unpurchaseMutation.mutate();
    } else {
      openPrompt();
    }
  }

  function handleSave() {
    const trimmed = amount.trim();
    purchaseMutation.mutate(trimmed === "" ? null : trimmed);
  }

  const amountFieldId = `purchase-amount-${gift.id}`;
  const paidText = formatMoney(gift.amount_paid);
  const priceText = formatMoney(gift.price);

  return (
    <div className="mt-1">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <label className="flex items-center gap-2 text-xs text-gray-600">
          <input
            type="checkbox"
            checked={isPurchased || prompting}
            onChange={handleToggle}
            disabled={disabled || isSaving}
            className="h-4 w-4 rounded border-gray-300 text-blue-600 cursor-pointer disabled:cursor-not-allowed"
          />
          Bought
        </label>
        {isPurchased &&
          (paidText ? (
            <span className="text-xs text-gray-600">you paid {paidText}</span>
          ) : (
            // An understated total must read as an understatement, never as
            // fact (project spec §7).
            <span className="text-xs text-gray-400">no amount recorded</span>
          ))}
      </div>

      {prompting && (
        <div className="mt-1 space-y-1">
          <label htmlFor={amountFieldId} className="block text-xs text-gray-600">
            What did you pay?
          </label>
          <div className="flex items-center gap-2">
            <input
              id={amountFieldId}
              type="text"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="w-24 rounded border border-gray-300 px-2 py-1 text-sm"
            />
            {/* The owner's asking price, as a hint beside the field and never
                inside it (project spec §6.3). */}
            {priceText && <span className="text-xs text-gray-400">listed at {priceText}</span>}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={handleSave}
              disabled={isSaving}
              className="rounded bg-blue-600 px-2 py-0.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {purchaseMutation.isPending ? "Saving…" : "Save"}
            </button>
            <button
              type="button"
              onClick={() => purchaseMutation.mutate(undefined)}
              disabled={isSaving}
              className="rounded bg-gray-200 px-2 py-0.5 text-xs font-medium text-gray-700 hover:bg-gray-300 disabled:opacity-50"
            >
              Skip
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
