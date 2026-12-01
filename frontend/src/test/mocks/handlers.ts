import { http, HttpResponse } from "msw";

/** A shopping payload with nothing claimed and nobody in scope. */
const EMPTY_SHOPPING = {
  budget: {
    amount: null,
    spent: "0.00",
    remaining: null,
    bought_count: 0,
    total_count: 0,
    unpriced_count: 0,
    allocated: "0.00",
    unallocated: null,
    target: null,
    allocation_count: 0,
  },
  giftees: [],
  items: [],
};

export const handlers = [
  // Silent refresh returns 401 by default (no cookie in tests).
  // Tests that need a session override this with server.use().
  http.post("https://boone-gifts-api.localhost/auth/refresh", () => {
    return HttpResponse.json({ detail: "Unauthorized" }, { status: 401 });
  }),
  // Badge query defaults — Layout fetches these on every render.
  http.get("https://boone-gifts-api.localhost/connections/requests", () => {
    return HttpResponse.json([]);
  }),
  http.get("https://boone-gifts-api.localhost/lists/unseen-count", () => {
    return HttpResponse.json({ count: 0 });
  }),
  // Default handler: no pending invites (organizer-only useQuery mounts on every organizer render)
  http.get("https://boone-gifts-api.localhost/families/:familyId/invites", () => {
    return HttpResponse.json([]);
  }),
  // Default handler: no occasions (the family page's occasions section fetches
  // these whenever a family page renders)
  http.get("https://boone-gifts-api.localhost/families/:familyId/occasions", () => {
    return HttpResponse.json([]);
  }),
  // Default handler: no occasions anywhere (the occasion strip fetches the
  // index on every /lists render)
  http.get("https://boone-gifts-api.localhost/occasions", () => {
    return HttpResponse.json([]);
  }),
  // Default handler: no incoming family invites (ActionableBanner mounts on Lists and People)
  http.get("https://boone-gifts-api.localhost/families/invites", () => {
    return HttpResponse.json([]);
  }),
  // Default handler: nothing to be nudged about (ActionableBanner asks on every
  // Lists and People render, same as the invites above)
  http.get("https://boone-gifts-api.localhost/occasions/archive-prompts", () => {
    return HttpResponse.json([]);
  }),
  // Default handler: no folders (the Lists page's folder filter fetches these
  // on every render)
  http.get("https://boone-gifts-api.localhost/folders", () => {
    return HttpResponse.json([]);
  }),
  // Default handlers: a list in no folder of the viewer's, and a shopping
  // payload with nobody in it. A viewer's list page asks for these on every
  // render for its budget card (NEU-2664), which then shows nothing.
  http.get("https://boone-gifts-api.localhost/folders/for-list/:listId", () => {
    return HttpResponse.json([]);
  }),
  http.get("https://boone-gifts-api.localhost/occasions/:id/shopping", () => {
    return HttpResponse.json(EMPTY_SHOPPING);
  }),
  http.get("https://boone-gifts-api.localhost/folders/:id/shopping", () => {
    return HttpResponse.json(EMPTY_SHOPPING);
  }),
  // Default handler: a plain, un-shared account (the Account page's shared-account
  // card fetches this whenever the page renders)
  http.get("https://boone-gifts-api.localhost/account", () => {
    return HttpResponse.json({ is_shared_account: false, people: [] });
  }),
];
