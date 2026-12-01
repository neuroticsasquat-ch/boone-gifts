import { useId } from "react";
import { Link } from "react-router";
import { useQueries, useQuery, type UseQueryResult } from "@tanstack/react-query";
import { getFolderIdsForList, getFolders } from "../../api/folders";
import { GifteeBudgetLine } from "../../components/BudgetLine";
import { gifteeForList } from "../../lib/giftees";
import { shoppingQuery, type ShoppingScope } from "../../lib/shopping";
import type { Folder, Giftee, GiftListDetailViewer, ShoppingPayload } from "../../types";

/** One place the viewer's budget for this list's person can live: the scope,
 *  what it is called, and the My shopping tab that holds it. */
interface BudgetPlace {
  scope: ShoppingScope;
  label: string;
  href: string;
}

/**
 * **Your budget for {person}** — on a shared list's page, the viewer's own
 * giftee budget for the person the list is for, once for each place it can
 * live, set and edited in place (NEU-2664).
 *
 * A second view of the rows the My shopping tab already shows, not a new one:
 * each line reads that scope's shopping payload under the tab's own cache key
 * and mounts the tab's own `GifteeBudgetLine`, so a budget set here shows there
 * with no reload, and the reverse. The figures are the person's across all
 * their lists in that scope — a giftee budget is per person — never this list's
 * alone.
 *
 * The giftee is found as the one whose `lists` holds this list (NEU-2663). Its
 * `key` stays opaque: it is what the budget writes take, and nothing here reads
 * it.
 *
 * Absent — not empty — when there is nowhere to budget: no active occasion
 * this list is shared to, and no unarchived folder of the viewer's holding it.
 */
export function GifteeBudgets({ list }: { list: GiftListDetailViewer }) {
  const headingId = useId();

  // The folder picker's own queries, under its own keys: what it changes is
  // then what this card sees, with nothing to invalidate between them.
  const folders = useQuery({ queryKey: ["folders"], queryFn: () => getFolders() });
  const memberOf = useQuery({
    queryKey: ["folders-for-list", list.id],
    queryFn: () => getFolderIdsForList(list.id),
  });

  const places = budgetPlaces(list, folders.data, memberOf.data);
  const payloads = useQueries({ queries: places.map((place) => shoppingQuery(place.scope)) });

  const lines = places.map((place, i) => ({ place, payload: payloads[i] }));
  const giftees = lines.map(({ payload }) =>
    payload.data === undefined ? undefined : gifteeForList(payload.data.giftees, list.id),
  );

  // A payload that arrived holding nobody for this list — a share withdrawn a
  // moment ago — has no line to give. When every one has, the card says
  // nothing at all rather than standing empty under its heading. "Arrived" is
  // having data, not `isSuccess`: a failed refetch after a claim keeps the
  // figures already shown rather than trading them for an error.
  const nobodyHere = lines.map(({ payload }, i) => payload.data !== undefined && giftees[i] === undefined);
  if (places.length === 0 || nobodyHere.every(Boolean)) return null;

  // Every place resolves to the same person, so the first to arrive names them
  // and none later can change it.
  const name = giftees.find((giftee) => giftee !== undefined)?.name;

  return (
    <section aria-labelledby={headingId} className="overflow-hidden rounded-lg bg-white shadow">
      <h2
        id={headingId}
        className="border-b border-gray-200 bg-gray-50 px-4 py-2 text-sm font-semibold text-gray-700"
      >
        {name === undefined ? "Your budget" : `Your budget for ${name}`}
      </h2>
      <ul className="divide-y divide-gray-100">
        {lines.map(({ place, payload }, i) => {
          const giftee = giftees[i];
          // Arrived, and nobody here for this list: omitted, as above.
          if (nobodyHere[i]) return null;
          return (
            <li key={`${place.scope.kind}-${place.scope.id}`} className="px-4 py-3">
              {/* A push, never a replace: the tab's back control then returns
                  here (`CONTEXT.md` rule 9). */}
              <Link to={place.href} className="text-sm text-blue-600 hover:underline">
                {place.label}
              </Link>
              <div className="mt-1">
                <PlaceBudget place={place} payload={payload} giftee={giftee} />
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** One line's body: the tab's giftee budget line once its payload has arrived
 *  — kept through a failed refetch, since the figures in hand are still the
 *  last true answer — else its own failure and retry, else a spinner, which a
 *  retry in flight shows too. The other lines and the gifts never wait on it. */
function PlaceBudget({
  place,
  payload,
  giftee,
}: {
  place: BudgetPlace;
  payload: UseQueryResult<ShoppingPayload>;
  giftee: Giftee | undefined;
}) {
  if (giftee !== undefined && payload.data !== undefined) {
    return <GifteeBudgetLine giftee={giftee} overall={payload.data.budget} scope={place.scope} />;
  }
  if (payload.isError && !payload.isFetching) {
    return (
      <p className="text-sm text-red-600">
        Couldn&apos;t load this budget.{" "}
        <button
          type="button"
          onClick={() => payload.refetch()}
          className="text-blue-600 hover:underline"
        >
          Try again
        </button>
      </p>
    );
  }
  return (
    <div
      role="status"
      aria-label={`Loading your budget for ${place.label}`}
      className="h-4 w-4 animate-spin rounded-full border-2 border-gray-200 border-t-blue-600"
    />
  );
}

/**
 * Where the viewer can budget for this list's person, in the order the card
 * lists them: each **active** occasion the list could be claimed under, as the
 * server sends them, then each unarchived folder of the viewer's that holds the
 * list, by name and then id.
 *
 * Archived occasions get no line even when nothing active is left — unlike the
 * claim picker, which falls back to them — or a long-lived list would grow a
 * line per past Christmas. Their budgets stay on their own My shopping tabs.
 *
 * Folders appear once both lookups have answered. If either fails, the card
 * carries the occasion lines alone rather than holding them back, and says
 * nothing of it: the folder picker, which reads the same two queries, reports
 * that failure when it is opened.
 */
function budgetPlaces(
  list: GiftListDetailViewer,
  folders: Folder[] | undefined,
  memberOf: number[] | undefined,
): BudgetPlace[] {
  const occasions: BudgetPlace[] = list.claim_options
    .filter((occasion) => !occasion.is_archived)
    .map((occasion) => ({
      scope: { kind: "occasion", id: occasion.id },
      // An occasion is always named with its family (`CONTEXT.md`).
      label: `${occasion.family.name} · ${occasion.name}`,
      href: `/occasions/${occasion.id}?tab=shopping`,
    }));

  const holding = new Set(memberOf ?? []);
  const inFolders: BudgetPlace[] = (folders ?? [])
    .filter((folder) => !folder.is_archived && holding.has(folder.id))
    .sort(
      (a, b) =>
        a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || a.id - b.id,
    )
    .map((folder) => ({
      scope: { kind: "folder", id: folder.id },
      label: folder.name,
      href: `/folders/${folder.id}?tab=shopping`,
    }));

  return [...occasions, ...inFolders];
}
