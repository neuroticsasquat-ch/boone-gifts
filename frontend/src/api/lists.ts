import { apiClient } from "./client";
import type {
  GiftList,
  GiftListDetailOwner,
  GiftListDetailViewer,
  ListArrangement,
  ListSection,
  ShareTargetFamily,
} from "../types";

export async function getLists(filter?: "owned" | "shared", archived?: boolean): Promise<GiftList[]> {
  const params: Record<string, string> = {};
  if (filter) params.filter = filter;
  if (archived !== undefined) params.archived = String(archived);
  const response = await apiClient.get<GiftList[]>("/lists", { params });
  return response.data;
}

export async function getList(id: number): Promise<GiftListDetailOwner | GiftListDetailViewer> {
  const response = await apiClient.get<GiftListDetailOwner | GiftListDetailViewer>(`/lists/${id}`);
  return response.data;
}

export async function createList(data: {
  name: string;
  description?: string;
  /** Occasions to share the new list with, each on a family the owner belongs
   *  to and none of them archived. Empty shares with nobody — there is no
   *  auto-grant, so the pre-checking lives in the form (project spec §5.2). */
  occasion_ids?: number[];
  recipient_name?: string | null;
  /** The account person this list is for. Mutually exclusive with
   *  `recipient_name` — the backend answers 400 if both arrive set. */
  account_person_id?: number | null;
}): Promise<GiftList> {
  const response = await apiClient.post<GiftList>("/lists", data);
  return response.data;
}

export async function updateList(
  id: number,
  data: {
    name?: string;
    description?: string;
    is_archived?: boolean;
    recipient_name?: string | null;
    /** The account person this list is for. Mutually exclusive with
     *  `recipient_name` — the backend answers 400 if both arrive set. */
    account_person_id?: number | null;
  },
): Promise<GiftList> {
  const response = await apiClient.put<GiftList>(`/lists/${id}`, data);
  return response.data;
}

/**
 * Save the owner's arrangement of the list (ADR 0019). Answers with the owner's
 * list detail; 409 when the body no longer names exactly the list's gifts and
 * sections, which means the page is stale.
 */
export async function arrangeList(id: number, arrangement: ListArrangement): Promise<GiftListDetailOwner> {
  const response = await apiClient.put<GiftListDetailOwner>(`/lists/${id}/arrangement`, arrangement);
  return response.data;
}

/** Add a section, last among the list's sections. 409 when the list already
 * has one by that name in any case; the `detail` is the sentence to show. */
export async function createSection(listId: number, name: string): Promise<ListSection> {
  const response = await apiClient.post<ListSection>(`/lists/${listId}/sections`, { name });
  return response.data;
}

/** Rename a section; 409 as for {@link createSection}. */
export async function renameSection(listId: number, sectionId: number, name: string): Promise<ListSection> {
  const response = await apiClient.put<ListSection>(`/lists/${listId}/sections/${sectionId}`, { name });
  return response.data;
}

/** Delete a section. Its gifts are kept: they join the bottom of the
 * unsectioned gifts, in the order they held. */
export async function deleteSection(listId: number, sectionId: number): Promise<void> {
  await apiClient.delete(`/lists/${listId}/sections/${sectionId}`);
}

export async function deleteList(id: number): Promise<void> {
  await apiClient.delete(`/lists/${id}`);
}

export async function getUnseenShareCount(): Promise<number> {
  const response = await apiClient.get<{ count: number }>("/lists/unseen-count");
  return response.data.count;
}

/**
 * The sharing control's families half: every family the owner belongs to, each
 * carrying the occasions this list can be shared to. The families URL is kept —
 * the resource is still "which families can this list reach", it is the occasion
 * underneath that a share now points at.
 */
export async function getShareTargets(listId: number): Promise<ShareTargetFamily[]> {
  const response = await apiClient.get<ShareTargetFamily[]>(`/lists/${listId}/families`);
  return response.data;
}

/** Share to one occasion. 409 when it has been archived since the panel loaded. */
export async function shareListWithOccasion(listId: number, occasionId: number): Promise<void> {
  await apiClient.put(`/lists/${listId}/occasions/${occasionId}`);
}

/**
 * Revoke an occasion's access. With no `claims` choice the backend returns 409
 * when a member of that occasion's family holds a claim they would lose;
 * re-issue with "release" or "keep" once the owner has decided.
 */
export async function unshareListFromOccasion(
  listId: number,
  occasionId: number,
  claims?: "release" | "keep",
): Promise<void> {
  await apiClient.delete(`/lists/${listId}/occasions/${occasionId}`, {
    params: claims ? { claims } : undefined,
  });
}
