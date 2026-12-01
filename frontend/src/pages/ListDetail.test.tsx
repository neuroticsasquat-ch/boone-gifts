import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import toast, { Toaster } from "react-hot-toast";
import { server } from "../test/mocks/server";
import { AuthProvider } from "../contexts/AuthContext";
import { NavigationDepthProvider } from "../contexts/NavigationDepthContext";
import { ArrivedFrom } from "../test/arrived-from";
import { NumericId } from "../components/NumericId";
import { installDragLayout } from "../test/drag-layout";
import { ListDetail } from "./ListDetail";

const API = "https://boone-gifts-api.localhost";

// JWT with payload: {"sub":"1","email":"owner@test.com","role":"member","exp":9999999999}
const ownerToken = [
  btoa(JSON.stringify({ alg: "HS256", typ: "JWT" })),
  btoa(JSON.stringify({ sub: "1", email: "owner@test.com", role: "member", exp: 9999999999 })),
  "fake-signature",
].join(".");

// JWT with payload: {"sub":"2","email":"viewer@test.com","role":"member","exp":9999999999}
const viewerToken = [
  btoa(JSON.stringify({ alg: "HS256", typ: "JWT" })),
  btoa(JSON.stringify({ sub: "2", email: "viewer@test.com", role: "member", exp: 9999999999 })),
  "fake-signature",
].join(".");

const ownerListDetail = {
  id: 1,
  name: "My Wishlist",
  description: "Things I want",
  owner_id: 1,
  owner_name: "Owner",
  is_archived: false,
  sections: [],
  gifts: [],
  created_at: "2026-01-01",
  updated_at: "2026-01-01",
};

// A viewer's payload always carries both claim sets; the default is a list
// shared directly, which is the 0-candidate case — nothing to ask about.
const viewerListDetail = {
  id: 1,
  name: "My Wishlist",
  description: "Things I want",
  owner_id: 1,
  owner_name: "Owner",
  is_archived: false,
  sections: [],
  gifts: [],
  claim_candidates: [],
  claim_options: [],
  created_at: "2026-01-01",
  updated_at: "2026-01-01",
};

/** The address the gift filter and sort are held in, plus a Back button. */
function Address() {
  const navigate = useNavigate();
  const location = useLocation();
  return (
    <>
      <p>{`address: ${location.pathname}${location.search}`}</p>
      <button onClick={() => navigate(-1)}>go back</button>
    </>
  );
}

/** `arriveFrom` starts the session on another page and pushes into the list from
 *  it, so the back control is at depth > 0. A deeper `entries` would not do:
 *  that is still an entry location, and still depth 0 (NEU-1302). */
function renderListDetail(
  token: string,
  { entries = ["/lists/1"], arriveFrom }: { entries?: string[]; arriveFrom?: string } = {},
) {
  // Mock the silent refresh to return the token, which sets up the auth user
  server.use(
    http.post(`${API}/auth/refresh`, () =>
      HttpResponse.json({ access_token: token, token_type: "bearer" })
    ),
  );

  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <MemoryRouter
          initialEntries={arriveFrom ? [arriveFrom] : entries}
          initialIndex={arriveFrom ? 0 : entries.length - 1}
        >
          <NavigationDepthProvider>
            <Routes>
              <Route
                path="/lists/:id"
                element={
                  <NumericId back="/lists">
                    <ListDetail />
                  </NumericId>
                }
              />
              <Route path="/folders/:id" element={<ArrivedFrom to="/lists/1" />} />
              <Route path="*" element={null} />
            </Routes>
          </NavigationDepthProvider>
          <Address />
        </MemoryRouter>
      </AuthProvider>
      <Toaster />
    </QueryClientProvider>
  );
}

describe("ListDetail sharing modal", () => {
  // The tab bar is gone: sharing is reached from the header bar's Sharing… action,
  // and that is the only way in.
  async function openSharingModal() {
    await waitFor(() => {
      expect(screen.getByText("My Wishlist")).toBeInTheDocument();
    });
    await userEvent.click(await screen.findByRole("button", { name: "Sharing…" }));
    return screen.findByRole("dialog", { name: "Who can see this list" });
  }

  it("puts people and families in one dialog for the owner", async () => {
    server.use(
      http.get(`${API}/lists/1`, () => HttpResponse.json(ownerListDetail)),
      http.get(`${API}/connections`, () =>
        HttpResponse.json([
          { id: 5, status: "accepted", user: { id: 2, name: "Alice", email: "alice@test.com" }, created_at: "2026-01-01", accepted_at: "2026-01-02" },
        ])
      ),
      http.get(`${API}/lists/1/shares`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/families`, () =>
        HttpResponse.json([
          {
            id: 7,
            name: "The Boones",
            member_ids: [1],
            occasions: [{ id: 10, name: "Christmas 2026", is_archived: false, shared: true }],
          },
        ])
      ),
      http.get(`${API}/folders`, () => HttpResponse.json([])),
      http.get(`${API}/folders/for-list/1`, () => HttpResponse.json([])),
    );

    renderListDetail(ownerToken);
    const panel = await openSharingModal();

    expect(
      await within(panel).findByRole("checkbox", { name: /share with alice/i })
    ).not.toBeChecked();
    expect(within(panel).getByRole("checkbox", { name: /share with the boones/i })).toBeChecked();
  });

  it("gives a viewer no way into sharing", async () => {
    server.use(
      http.get(`${API}/lists/1`, () => HttpResponse.json(viewerListDetail)),
      http.get(`${API}/connections`, () => HttpResponse.json([])),
      http.get(`${API}/folders`, () => HttpResponse.json([])),
      http.get(`${API}/folders/for-list/1`, () => HttpResponse.json([])),
    );

    renderListDetail(viewerToken);

    await waitFor(() => {
      expect(screen.getByText("My Wishlist")).toBeInTheDocument();
    });
    expect(screen.queryByRole("button", { name: "Sharing…" })).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Who can see this list" })).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });
});

describe("AddGiftForm URL Auto-Populate", () => {
  async function openAddGiftForm() {
    await waitFor(() => {
      expect(screen.getByText("Add a gift")).toBeInTheDocument();
    });
    await userEvent.click(screen.getByText("Add a gift"));
  }

  it("populates fields from URL metadata", async () => {
    server.use(
      http.get(`${API}/lists/1`, () => HttpResponse.json(ownerListDetail)),
      http.get(`${API}/connections`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/shares`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/families`, () => HttpResponse.json([])),
      http.get(`${API}/folders`, () => HttpResponse.json([])),
      http.get(`${API}/folders/for-list/1`, () => HttpResponse.json([])),
      http.get(`${API}/meta`, () =>
        HttpResponse.json({
          title: "Cool Gadget",
          description: "A very cool gadget",
          price: "29.99",
          image: null,
        })
      ),
    );

    renderListDetail(ownerToken);
    await openAddGiftForm();

    await userEvent.type(screen.getByLabelText("URL"), "https://example.com/product");

    // Wait for debounce (500ms) + fetch to populate fields
    await waitFor(() => {
      expect(screen.getByLabelText("Name *")).toHaveValue("Cool Gadget");
    }, { timeout: 3000 });
    expect(screen.getByLabelText("Description")).toHaveValue("A very cool gadget");
    expect(screen.getByLabelText("Price")).toHaveValue("29.99");
  });

  it("does not overwrite user-entered values", async () => {
    server.use(
      http.get(`${API}/lists/1`, () => HttpResponse.json(ownerListDetail)),
      http.get(`${API}/connections`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/shares`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/families`, () => HttpResponse.json([])),
      http.get(`${API}/folders`, () => HttpResponse.json([])),
      http.get(`${API}/folders/for-list/1`, () => HttpResponse.json([])),
      http.get(`${API}/meta`, () =>
        HttpResponse.json({
          title: "From Meta",
          description: "Meta description",
          price: "9.99",
          image: null,
        })
      ),
    );

    renderListDetail(ownerToken);
    await openAddGiftForm();

    // User types a name first
    await userEvent.type(screen.getByLabelText("Name *"), "My Custom Name");

    // Then enters a URL
    await userEvent.type(screen.getByLabelText("URL"), "https://example.com/product");

    // Wait for debounce + fetch
    await waitFor(() => {
      expect(screen.getByLabelText("Description")).toHaveValue("Meta description");
    }, { timeout: 3000 });

    // Name should NOT be overwritten
    expect(screen.getByLabelText("Name *")).toHaveValue("My Custom Name");
  });

  it("handles fetch failure gracefully", async () => {
    server.use(
      http.get(`${API}/lists/1`, () => HttpResponse.json(ownerListDetail)),
      http.get(`${API}/connections`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/shares`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/families`, () => HttpResponse.json([])),
      http.get(`${API}/folders`, () => HttpResponse.json([])),
      http.get(`${API}/folders/for-list/1`, () => HttpResponse.json([])),
      http.get(`${API}/meta`, () => HttpResponse.error()),
    );

    renderListDetail(ownerToken);
    await openAddGiftForm();

    await userEvent.type(screen.getByLabelText("URL"), "https://example.com/broken");

    // Wait for the fetch to complete (indicator disappears)
    await waitFor(() => {
      expect(screen.queryByText("Fetching details…")).not.toBeInTheDocument();
    }, { timeout: 3000 });

    // Fields should remain empty — no error shown
    expect(screen.getByLabelText("Name *")).toHaveValue("");
  });
});

describe("Gift list item responsive layout", () => {
  const ownerListWithGift = {
    ...ownerListDetail,
    gifts: [
      { id: 10, name: "Test Gift", description: "A long description that should wrap", url: "https://example.com", price: "29.99" },
    ],
  };

  const viewerListWithGift = {
    ...viewerListDetail,
    gifts: [
      { id: 10, name: "Viewer Gift", description: "Viewer description", url: null, price: "15.00", is_multiple: false, claim_count: 0, claimed_by_me: false },
    ],
  };

  it("renders gift name without truncate class", async () => {
    server.use(
      http.get(`${API}/lists/1`, () => HttpResponse.json(ownerListWithGift)),
      http.get(`${API}/connections`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/shares`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/families`, () => HttpResponse.json([])),
      http.get(`${API}/folders`, () => HttpResponse.json([])),
      http.get(`${API}/folders/for-list/1`, () => HttpResponse.json([])),
    );

    renderListDetail(ownerToken);

    const link = await screen.findByText("Test Gift");
    expect(link.className).not.toContain("truncate");
    expect(link.className).toContain("break-words");
  });

  it("renders gift name without URL using break-words", async () => {
    server.use(
      http.get(`${API}/lists/1`, () => HttpResponse.json(viewerListWithGift)),
      http.get(`${API}/connections`, () => HttpResponse.json([])),
      http.get(`${API}/folders`, () => HttpResponse.json([])),
      http.get(`${API}/folders/for-list/1`, () => HttpResponse.json([])),
    );

    renderListDetail(viewerToken);

    const name = await screen.findByText("Viewer Gift");
    expect(name.tagName).toBe("P");
    expect(name.className).toContain("break-words");
  });

  it("renders gift description without truncate class", async () => {
    server.use(
      http.get(`${API}/lists/1`, () => HttpResponse.json(ownerListWithGift)),
      http.get(`${API}/connections`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/shares`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/families`, () => HttpResponse.json([])),
      http.get(`${API}/folders`, () => HttpResponse.json([])),
      http.get(`${API}/folders/for-list/1`, () => HttpResponse.json([])),
    );

    renderListDetail(ownerToken);

    const desc = await screen.findByText("A long description that should wrap");
    expect(desc.className).not.toContain("truncate");
    expect(desc.className).toContain("break-words");
  });

  it("renders duplicate price in owner gift row for mobile", async () => {
    server.use(
      http.get(`${API}/lists/1`, () => HttpResponse.json(ownerListWithGift)),
      http.get(`${API}/connections`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/shares`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/families`, () => HttpResponse.json([])),
      http.get(`${API}/folders`, () => HttpResponse.json([])),
      http.get(`${API}/folders/for-list/1`, () => HttpResponse.json([])),
    );

    renderListDetail(ownerToken);

    // Price appears twice (once in GiftInfo for desktop, once in row for mobile)
    const prices = await screen.findAllByText("$29.99");
    expect(prices.length).toBe(2);
  });

  it("renders price in viewer gift row", async () => {
    server.use(
      http.get(`${API}/lists/1`, () => HttpResponse.json(viewerListWithGift)),
      http.get(`${API}/connections`, () => HttpResponse.json([])),
      http.get(`${API}/folders`, () => HttpResponse.json([])),
      http.get(`${API}/folders/for-list/1`, () => HttpResponse.json([])),
    );

    renderListDetail(viewerToken);

    const prices = await screen.findAllByText("$15.00");
    expect(prices.length).toBeGreaterThanOrEqual(1);
  });

  it("pads a price that arrives with fewer than two decimals", async () => {
    // The fixtures above all carry two decimals already, so they pass with or
    // without the shared formatter. This one does not: `19.5` reaching a row
    // that hardcodes a `$` reads `$19.5`, which is the whole reason
    // `formatMoney` exists (NEU-1272, project spec §14 open question 1).
    server.use(
      http.get(`${API}/lists/1`, () =>
        HttpResponse.json({
          ...viewerListDetail,
          gifts: [{ id: 10, name: "Short Price Gift", description: null, url: null, price: "19.5", is_multiple: false, claim_count: 0, claimed_by_me: false }],
        }),
      ),
      http.get(`${API}/connections`, () => HttpResponse.json([])),
      http.get(`${API}/folders`, () => HttpResponse.json([])),
      http.get(`${API}/folders/for-list/1`, () => HttpResponse.json([])),
    );

    renderListDetail(viewerToken);

    // The positive assertion is the whole guard: without the formatter the row
    // renders "$19.5", which does not match this exact-text query.
    expect(await screen.findAllByText("$19.50")).not.toHaveLength(0);
  });
});

describe("ListDetail — no tab bar", () => {
  it("renders the gifts as the page body, with no tabs", async () => {
    server.use(
      http.get(`${API}/lists/1`, () => HttpResponse.json(ownerListDetail)),
      http.get(`${API}/connections`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/shares`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/families`, () => HttpResponse.json([])),
    );

    renderListDetail(ownerToken);

    await screen.findByText("My Wishlist");
    expect(screen.getByText("Add a gift")).toBeInTheDocument();
    for (const tab of [/^gifts$/i, /^folders$/i, /^shared with$/i, /^families$/i]) {
      expect(screen.queryByRole("button", { name: tab })).not.toBeInTheDocument();
    }
  });

  it("summarises people and families on one line", async () => {
    server.use(
      http.get(`${API}/lists/1`, () => HttpResponse.json(ownerListDetail)),
      http.get(`${API}/connections`, () =>
        HttpResponse.json([
          { id: 5, status: "accepted", user: { id: 2, name: "Alice", email: "alice@test.com" }, created_at: "2026-01-01", accepted_at: "2026-01-02" },
        ])
      ),
      http.get(`${API}/lists/1/shares`, () =>
        HttpResponse.json([{ id: 1, list_id: 1, user_id: 2, created_at: "2026-01-01" }])
      ),
      http.get(`${API}/lists/1/families`, () =>
        HttpResponse.json([
          {
            id: 7,
            name: "The Boones",
            member_ids: [1],
            occasions: [{ id: 10, name: "Christmas 2026", is_archived: false, shared: true }],
          },
          {
            id: 8,
            name: "The Smiths",
            member_ids: [1],
            occasions: [{ id: 20, name: "Easter 2026", is_archived: false, shared: false }],
          },
        ])
      ),
    );

    renderListDetail(ownerToken);

    expect(
      await screen.findByText("Shared with The Boones · Christmas 2026, Alice"),
    ).toBeInTheDocument();
  });

  it("says so when a list is shared with nobody", async () => {
    server.use(
      http.get(`${API}/lists/1`, () => HttpResponse.json(ownerListDetail)),
      http.get(`${API}/connections`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/shares`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/families`, () =>
        HttpResponse.json([
          {
            id: 7,
            name: "The Boones",
            member_ids: [1],
            occasions: [{ id: 10, name: "Christmas 2026", is_archived: false, shared: false }],
          },
        ])
      ),
    );

    renderListDetail(ownerToken);

    // The whole mitigation for a list now being able to reach nobody, so the
    // wording is fixed and it says nothing about claims.
    expect(
      await screen.findByText("This list isn't shared with anyone."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sharing…" })).toBeInTheDocument();
  });

  it("does not claim a list is unshared when the sharing state failed to load", async () => {
    server.use(
      http.get(`${API}/lists/1`, () => HttpResponse.json(ownerListDetail)),
      http.get(`${API}/connections`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/shares`, () => new HttpResponse(null, { status: 500 })),
      http.get(`${API}/lists/1/families`, () => new HttpResponse(null, { status: 500 })),
    );

    renderListDetail(ownerToken);

    // An empty answer and no answer at all are different things, and only one of
    // them is the state this notice exists to report.
    expect(await screen.findByText(/couldn't load who this list/i)).toBeInTheDocument();
    expect(
      screen.queryByText("This list isn't shared with anyone."),
    ).not.toBeInTheDocument();
  });

  it("keeps the unshared notice off a viewer's copy of the list", async () => {
    server.use(
      http.get(`${API}/lists/1`, () => HttpResponse.json(viewerListDetail)),
      http.get(`${API}/connections`, () => HttpResponse.json([])),
    );

    renderListDetail(viewerToken);

    await screen.findByText("My Wishlist");
    expect(
      screen.queryByText("This list isn't shared with anyone."),
    ).not.toBeInTheDocument();
  });

  it("opens the family controls from Sharing…", async () => {
    server.use(
      http.get(`${API}/lists/1`, () => HttpResponse.json(ownerListDetail)),
      http.get(`${API}/connections`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/shares`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/families`, () =>
        HttpResponse.json([
          {
            id: 7,
            name: "The Boones",
            member_ids: [1],
            occasions: [{ id: 10, name: "Christmas 2026", is_archived: false, shared: true }],
          },
        ])
      ),
    );

    renderListDetail(ownerToken);

    await screen.findByText("My Wishlist");
    await userEvent.click(await screen.findByRole("button", { name: "Sharing…" }));

    expect(
      await screen.findByRole("checkbox", { name: /share with the boones/i })
    ).toBeChecked();
  });
});

describe("ListDetail — header actions", () => {
  afterEach(() => vi.restoreAllMocks());

  function serveOwnerList(list: object = ownerListDetail) {
    server.use(
      http.get(`${API}/lists/1`, () => HttpResponse.json(list)),
      http.get(`${API}/connections`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/shares`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/families`, () => HttpResponse.json([])),
    );
  }

  // They stood behind a `⋯` until NEU-1322 (`CONTEXT.md` rule 12, ADR 0015).
  it("shows edit, archive and delete on the header, with nothing to open first", async () => {
    serveOwnerList();
    renderListDetail(ownerToken);

    await screen.findByText("My Wishlist");

    expect(screen.getByRole("button", { name: "Add to a folder…" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Edit" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Archive" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Delete" })).toBeEnabled();
  });

  // Archiving is reversible from the "View archive" link on /lists and nobody
  // else can tell, so it asks nothing (`CONTEXT.md` rule 11, NEU-1319).
  it("archives from the header in one click, with no dialog at any point", async () => {
    serveOwnerList();
    let archived: unknown = null;
    server.use(
      http.put(`${API}/lists/1`, async ({ request }) => {
        archived = ((await request.json()) as { is_archived?: boolean }).is_archived;
        return HttpResponse.json({ ...ownerListDetail, is_archived: true });
      }),
    );
    renderListDetail(ownerToken);

    await screen.findByText("My Wishlist");
    await userEvent.click(screen.getByRole("button", { name: "Archive" }));

    await waitFor(() => expect(archived).toBe(true));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  // Unchanged behaviour, but it is the same code path as Archive now rather
  // than the other arm of a branch.
  it("unarchives from the header in one click, with no dialog at any point", async () => {
    serveOwnerList({ ...ownerListDetail, is_archived: true });
    let archived: unknown = null;
    server.use(
      http.put(`${API}/lists/1`, async ({ request }) => {
        archived = ((await request.json()) as { is_archived?: boolean }).is_archived;
        return HttpResponse.json(ownerListDetail);
      }),
    );
    renderListDetail(ownerToken);

    await screen.findByText("My Wishlist");
    await userEvent.click(screen.getByRole("button", { name: "Unarchive" }));

    await waitFor(() => expect(archived).toBe(false));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  // The path `HeaderMenu`'s focus dance existed to protect: it returned focus to
  // the `⋯` *before* running an action, because choosing a menu item unmounted
  // the trigger and the dialog captured whatever was focused at that moment.
  // A visible button is already focused when clicked, so `Modal` restores to it
  // with no help — which is worth asserting rather than assuming (ADR 0015).
  it("returns focus to the Delete button when the confirmation is dismissed", async () => {
    serveOwnerList();

    renderListDetail(ownerToken);

    await screen.findByText("My Wishlist");
    const deleteButton = screen.getByRole("button", { name: "Delete" });
    await userEvent.click(deleteButton);

    await screen.findByRole("dialog");
    await userEvent.keyboard("{Escape}");

    await waitFor(() => expect(deleteButton).toHaveFocus());
  });

  it("deletes from the header once confirmed", async () => {
    serveOwnerList();
    let deleted = false;
    server.use(
      http.delete(`${API}/lists/1`, () => {
        deleted = true;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderListDetail(ownerToken);

    await screen.findByText("My Wishlist");
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveAccessibleName("Delete this list?");
    expect(within(dialog).getByText("This cannot be undone.")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(deleted).toBe(true));
  });

  it("gives a viewer the folder action alone, on the header", async () => {
    server.use(
      http.get(`${API}/lists/1`, () => HttpResponse.json(viewerListDetail)),
      http.get(`${API}/connections`, () => HttpResponse.json([])),
    );

    renderListDetail(viewerToken);

    await screen.findByText("My Wishlist");

    expect(screen.getByRole("button", { name: "Add to a folder…" })).toBeEnabled();
    for (const owned of ["Edit", "Archive", "Delete"]) {
      expect(screen.queryByRole("button", { name: owned })).not.toBeInTheDocument();
    }
  });
});

describe("ListDetail — add to a folder", () => {
  const folders = [
    {
      id: 3,
      name: "Christmas 2026",
      description: null,
      owner_id: 2,
      is_archived: false,
      created_at: "2026-01-01",
      updated_at: "2026-01-01",
    },
  ];

  function serveFolders() {
    server.use(
      http.get(`${API}/folders`, () => HttpResponse.json(folders)),
      http.get(`${API}/folders/for-list/1`, () => HttpResponse.json([])),
    );
  }

  async function openThePicker() {
    await screen.findByText("My Wishlist");
    await userEvent.click(screen.getByRole("button", { name: "Add to a folder…" }));
    return screen.getByRole("region", { name: "Add to a folder" });
  }

  it("opens the picker from the owner's header", async () => {
    server.use(
      http.get(`${API}/lists/1`, () => HttpResponse.json(ownerListDetail)),
      http.get(`${API}/connections`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/shares`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/families`, () => HttpResponse.json([])),
    );
    serveFolders();

    renderListDetail(ownerToken);

    const panel = await openThePicker();
    expect(await within(panel).findByRole("checkbox", { name: /christmas 2026/i })).toBeInTheDocument();
  });

  // The whole point of moving this into the header: a viewer has no other way
  // in, so it has to work identically for them.
  it("opens the picker from a viewer's header too", async () => {
    server.use(
      http.get(`${API}/lists/1`, () => HttpResponse.json(viewerListDetail)),
      http.get(`${API}/connections`, () => HttpResponse.json([])),
    );
    serveFolders();

    renderListDetail(viewerToken);

    const panel = await openThePicker();
    expect(await within(panel).findByRole("checkbox", { name: /christmas 2026/i })).toBeInTheDocument();
  });

  // Sharing left the header's panel slot when it became a modal, so the
  // invariant that kept the two apart has no reason left: the modal simply
  // covers the picker, and closing returns the viewer where they were.
  it("leaves the picker standing under the sharing modal", async () => {
    server.use(
      http.get(`${API}/lists/1`, () => HttpResponse.json(ownerListDetail)),
      http.get(`${API}/connections`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/shares`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/families`, () => HttpResponse.json([])),
    );
    serveFolders();

    renderListDetail(ownerToken);

    await openThePicker();
    await userEvent.click(await screen.findByRole("button", { name: "Sharing…" }));

    expect(
      await screen.findByRole("dialog", { name: "Who can see this list" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Add to a folder" })).toBeInTheDocument();
  });
});

describe("ListDetail — list recipients", () => {
  const withRecipient = (base: object, name: string | null) => ({
    ...base,
    recipient_name: name,
  });

  function serveList(list: object) {
    server.use(
      http.get(`${API}/lists/1`, () => HttpResponse.json(list)),
      http.get(`${API}/connections`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/shares`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/families`, () => HttpResponse.json([])),
    );
  }

  /** Same, but with an accepted connection to the owner, so a profile link renders. */
  function serveListConnectedToOwner(list: object) {
    server.use(
      http.get(`${API}/lists/1`, () => HttpResponse.json(list)),
      http.get(`${API}/connections`, () =>
        HttpResponse.json([
          { id: 55, status: "accepted", user: { id: 1, name: "Owner", email: "owner@test.com" },
            created_at: "2026-01-01", accepted_at: "2026-01-02" },
        ])
      ),
    );
  }

  // --- viewer attribution ---

  it("shows the owner on a list with no recipient", async () => {
    serveList(withRecipient(viewerListDetail, null));
    renderListDetail(viewerToken);
    expect(await screen.findByText("from Owner")).toBeInTheDocument();
  });

  it("names the keeper on any list with a recipient", async () => {
    // A recipient is now always a person with no account (NEU-1241), so this is
    // the only form a named recipient takes.
    serveList(withRecipient(viewerListDetail, "Beth"));
    renderListDetail(viewerToken);
    expect(await screen.findByText(/for Beth · kept by Owner/)).toBeInTheDocument();
  });

  // Criterion 7: a blank owner name must never reach the header as a preposition
  // with nothing after it. The keeper half comes from the attribution rather
  // than from `owner_name`, so it drops instead of trailing (NEU-1324).
  it("drops the keeper half rather than trailing it when the owner has no name", async () => {
    serveList({ ...withRecipient(viewerListDetail, "Beth"), owner_name: "   " });
    renderListDetail(viewerToken);
    expect(await screen.findByText("for Beth")).toBeInTheDocument();
    expect(screen.queryByText(/kept by/)).not.toBeInTheDocument();
  });

  it("says nothing at all when a routeless list's owner has no name", async () => {
    serveList({ ...withRecipient(viewerListDetail, null), owner_name: "" });
    renderListDetail(viewerToken);
    // The page still paints; it simply carries no attribution line.
    await screen.findByRole("heading", { name: viewerListDetail.name });
    expect(screen.queryByText(/^from/)).not.toBeInTheDocument();
  });

  it("never shows the keeper's warning to a viewer", async () => {
    serveList(withRecipient(viewerListDetail, "Beth"));
    renderListDetail(viewerToken);
    await screen.findByText(/for Beth · kept by Owner/);
    expect(screen.queryByText(/Leave off anything you're buying/)).not.toBeInTheDocument();
  });

  // --- owner header ---

  it("labels the owner's own recipient list", async () => {
    serveList(withRecipient(ownerListDetail, "Beth"));
    renderListDetail(ownerToken);
    expect(await screen.findByText("for Beth")).toBeInTheDocument();
  });

  it("shows the keeper's warning to the owner of a recipient list", async () => {
    serveList(withRecipient(ownerListDetail, "Beth"));
    renderListDetail(ownerToken);
    expect(
      await screen.findByText(/You can't see or make claims on Beth's list/),
    ).toBeInTheDocument();
  });

  it("shows nothing extra on the owner's list with no recipient", async () => {
    serveList(withRecipient(ownerListDetail, null));
    renderListDetail(ownerToken);
    await screen.findByText("My Wishlist");
    expect(screen.queryByText(/^for /)).not.toBeInTheDocument();
    expect(screen.queryByText(/can't see or make claims/)).not.toBeInTheDocument();
  });

  // --- edit ---

  it("seeds the edit control from the list and can clear the recipient", async () => {
    const put = vi.fn();
    serveList(withRecipient(ownerListDetail, "Beth"));
    server.use(
      http.put(`${API}/lists/1`, async ({ request }) => {
        put(await request.json());
        return HttpResponse.json(withRecipient(ownerListDetail, null));
      }),
    );

    renderListDetail(ownerToken);

    await userEvent.click(await screen.findByRole("button", { name: "Edit" }));

    const disclosure = screen.getByRole("checkbox", {
      name: "This list is for someone else",
    });
    expect(disclosure).toBeChecked();
    expect(screen.getByRole("textbox", { name: /who is this list for/i }))
      .toHaveValue("Beth");
    // Nothing left to answer beside the name (NEU-1241).
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();

    await userEvent.click(disclosure);
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(put).toHaveBeenCalled());
    expect(put.mock.calls[0][0]).toMatchObject({ recipient_name: null });
  });

  it("can switch a self-list to a recipient list", async () => {
    const put = vi.fn();
    serveList(withRecipient(ownerListDetail, null));
    server.use(
      http.put(`${API}/lists/1`, async ({ request }) => {
        put(await request.json());
        return HttpResponse.json(withRecipient(ownerListDetail, "Jane"));
      }),
    );

    renderListDetail(ownerToken);

    await userEvent.click(await screen.findByRole("button", { name: "Edit" }));
    await userEvent.click(
      screen.getByRole("checkbox", { name: "This list is for someone else" }),
    );
    await userEvent.type(
      screen.getByRole("textbox", { name: /who is this list for/i }),
      "Jane",
    );
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(put).toHaveBeenCalled());
    expect(put.mock.calls[0][0]).toMatchObject({ recipient_name: "Jane" });
  });

  it("cannot save while the disclosure is open and the name is blank", async () => {
    serveList(withRecipient(ownerListDetail, null));
    renderListDetail(ownerToken);

    await userEvent.click(await screen.findByRole("button", { name: "Edit" }));
    await userEvent.click(
      screen.getByRole("checkbox", { name: "This list is for someone else" }),
    );

    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  // --- link placement (§2.5) ---

  it("links the owner's name on a list with no recipient", async () => {
    serveListConnectedToOwner(withRecipient(viewerListDetail, null));
    renderListDetail(viewerToken);

    const link = await screen.findByRole("link", { name: "Owner" });
    expect(link).toHaveAttribute("href", "/people/55");
  });

  it("puts the link on the keeper, leaving the absent recipient plain text", async () => {
    serveListConnectedToOwner(withRecipient(viewerListDetail, "Beth"));
    renderListDetail(viewerToken);

    const link = await screen.findByRole("link", { name: "Owner" });
    expect(link).toHaveAttribute("href", "/people/55");
    // Linking "Beth" to the keeper's profile would simply be wrong.
    expect(screen.queryByRole("link", { name: "Beth" })).not.toBeInTheDocument();
  });

});

describe("ListDetail — who is this list for (shared account)", () => {
  const sharedAccount = {
    is_shared_account: true,
    people: [
      { id: 4, name: "Gran" },
      { id: 5, name: "Grandpa" },
    ],
  };

  /** An owner's list, optionally already marked for one of the account's people. */
  const markedFor = (personId: number | null, personName: string | null) => ({
    ...ownerListDetail,
    recipient_name: null,
    account_person_id: personId,
    account_person_name: personName,
  });

  function serveSharedAccount(list: object) {
    const put = vi.fn();
    server.use(
      http.get(`${API}/lists/1`, () => HttpResponse.json(list)),
      http.get(`${API}/connections`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/shares`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/families`, () => HttpResponse.json([])),
      http.get(`${API}/account`, () => HttpResponse.json(sharedAccount)),
      http.put(`${API}/lists/1`, async ({ request }) => {
        put(await request.json());
        return HttpResponse.json(list);
      }),
    );
    return put;
  }

  async function openEditor() {
    await userEvent.click(await screen.findByRole("button", { name: "Edit" }));
    // The picker only replaces the disclosure once GET /account has answered.
    await screen.findByRole("radio", { name: "Gran" });
  }

  it("labels the header with the person the list is marked for", async () => {
    serveSharedAccount(markedFor(4, "Gran"));

    renderListDetail(ownerToken);

    expect(await screen.findByText("for Gran")).toBeInTheDocument();
  });

  it("seeds the picker from the list and can move it to the other person", async () => {
    const put = serveSharedAccount(markedFor(4, "Gran"));

    renderListDetail(ownerToken);
    await openEditor();

    expect(screen.getByRole("radio", { name: "Gran" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Grandpa" })).not.toBeChecked();

    await userEvent.click(screen.getByRole("radio", { name: "Grandpa" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(put).toHaveBeenCalled());
    expect(put.mock.calls[0][0]).toMatchObject({
      account_person_id: 5,
      recipient_name: null,
    });
  });

  it("seeds a list marked for neither as the household answer", async () => {
    const put = serveSharedAccount(markedFor(null, null));

    renderListDetail(ownerToken);
    await openEditor();

    expect(screen.getByRole("radio", { name: "Both of us" })).toBeChecked();

    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(put).toHaveBeenCalled());
    expect(put.mock.calls[0][0]).toMatchObject({
      account_person_id: null,
      recipient_name: null,
    });
  });

  it("clears the person when the list moves to someone else", async () => {
    const put = serveSharedAccount(markedFor(4, "Gran"));

    renderListDetail(ownerToken);
    await openEditor();

    await userEvent.click(screen.getByRole("radio", { name: "Someone else" }));
    await userEvent.type(screen.getByRole("textbox", { name: /their name/i }), "Beth");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(put).toHaveBeenCalled());
    expect(put.mock.calls[0][0]).toMatchObject({
      account_person_id: null,
      recipient_name: "Beth",
    });
  });
});

describe("ListDetail — the edit picker while the account is still loading", () => {
  // Until GET /account answers there is no honest way to draw a list already
  // marked for one of the account's people: the non-shared disclosure would read
  // "for no one", and one click on it would send exactly that.
  it("shows no recipient control at all, rather than an unchecked disclosure", async () => {
    let releaseAccount: (() => void) | undefined;
    const accountPending = new Promise<void>((resolve) => {
      releaseAccount = resolve;
    });

    server.use(
      http.get(`${API}/lists/1`, () =>
        HttpResponse.json({
          ...ownerListDetail,
          recipient_name: null,
          account_person_id: 4,
          account_person_name: "Gran",
        }),
      ),
      http.get(`${API}/connections`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/shares`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/families`, () => HttpResponse.json([])),
      http.get(`${API}/account`, async () => {
        await accountPending;
        return HttpResponse.json({
          is_shared_account: true,
          people: [{ id: 4, name: "Gran" }, { id: 5, name: "Grandpa" }],
        });
      }),
    );

    renderListDetail(ownerToken);

    await userEvent.click(await screen.findByRole("button", { name: "Edit" }));

    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
    expect(
      screen.queryByRole("checkbox", { name: "This list is for someone else" }),
    ).not.toBeInTheDocument();

    releaseAccount!();
    expect(await screen.findByRole("radio", { name: "Gran" })).toBeChecked();
  });
});

describe("ListDetail — recording what a purchase cost", () => {
  // The viewer (user 2) has claimed this gift; $39 is the *owner's* asking
  // price, which the prompt may hint at but must never fill in.
  const myClaim = {
    id: 10,
    name: "Cast iron skillet",
    description: null,
    url: null,
    price: "39.00",
    is_multiple: false,
    claim_count: 1,
    claimed_by_me: true,
    claimed_at: "2026-01-02",
    purchased_at: null,
    amount_paid: null,
    created_at: "2026-01-01",
    updated_at: "2026-01-01",
  };

  function serveViewerList(gift: object) {
    server.use(
      http.get(`${API}/lists/1`, () =>
        HttpResponse.json({ ...viewerListDetail, gifts: [gift] })
      ),
      http.get(`${API}/connections`, () => HttpResponse.json([])),
      http.get(`${API}/folders`, () => HttpResponse.json([])),
      http.get(`${API}/folders/for-list/1`, () => HttpResponse.json([])),
    );
  }

  /** Captures the raw purchase body: "Skip" sends none at all, which is a
   * different request from one carrying an explicit null, and `request.json()`
   * cannot tell the two apart. */
  function capturePurchase(response: object = { ...myClaim, purchased_at: "2026-01-03" }) {
    const posted = vi.fn();
    server.use(
      http.post(`${API}/lists/1/gifts/10/purchase`, async ({ request }) => {
        posted(await request.text());
        return HttpResponse.json(response);
      }),
    );
    return posted;
  }

  async function tickBought() {
    await userEvent.click(await screen.findByRole("checkbox", { name: "Bought" }));
  }

  it("opens the amount prompt empty, with the asking price as a hint only", async () => {
    serveViewerList(myClaim);
    renderListDetail(viewerToken);

    await tickBought();

    const field = screen.getByRole("textbox", { name: "What did you pay?" });
    expect(field).toHaveValue("");
    // The asking price is beside the field, not in it.
    expect(screen.getByText("listed at $39.00")).toBeInTheDocument();
  });

  it("does not record the purchase until Save or Skip", async () => {
    const posted = capturePurchase();
    serveViewerList(myClaim);
    renderListDetail(viewerToken);

    await tickBought();

    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
    expect(posted).not.toHaveBeenCalled();
  });

  it("records what was paid on Save", async () => {
    const posted = capturePurchase();
    serveViewerList(myClaim);
    renderListDetail(viewerToken);

    await tickBought();
    await userEvent.type(
      screen.getByRole("textbox", { name: "What did you pay?" }),
      "32.50"
    );
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(posted).toHaveBeenCalled());
    expect(JSON.parse(posted.mock.calls[0][0])).toEqual({ amount_paid: "32.50" });
  });

  it("records the purchase with no amount on Skip", async () => {
    const posted = capturePurchase();
    serveViewerList(myClaim);
    renderListDetail(viewerToken);

    await tickBought();
    await userEvent.click(screen.getByRole("button", { name: "Skip" }));

    await waitFor(() => expect(posted).toHaveBeenCalled());
    // No body at all: an omitted amount leaves any recorded one alone, which is
    // what makes unticking and re-ticking non-destructive.
    expect(posted.mock.calls[0][0]).toBe("");
  });

  it("shows what the claimer paid once it is recorded", async () => {
    serveViewerList({ ...myClaim, purchased_at: "2026-01-03", amount_paid: "32.50" });
    renderListDetail(viewerToken);

    expect(await screen.findByText("you paid $32.50")).toBeInTheDocument();
    expect(await screen.findByRole("checkbox", { name: "Bought" })).toBeChecked();
  });

  it("says so when a purchase has no amount recorded", async () => {
    serveViewerList({ ...myClaim, purchased_at: "2026-01-03" });
    renderListDetail(viewerToken);

    expect(await screen.findByText("no amount recorded")).toBeInTheDocument();
  });

  it("abandons an unanswered prompt when the tick is taken back", async () => {
    const posted = capturePurchase();
    serveViewerList(myClaim);
    renderListDetail(viewerToken);

    await tickBought();
    await userEvent.type(
      screen.getByRole("textbox", { name: "What did you pay?" }),
      "32.50"
    );
    // Unticking abandons it: nothing was recorded by the tick, so nothing is
    // undone on the server either.
    await userEvent.click(screen.getByRole("checkbox", { name: "Bought" }));

    expect(
      screen.queryByRole("textbox", { name: "What did you pay?" })
    ).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Bought" })).not.toBeChecked();
    expect(posted).not.toHaveBeenCalled();
  });

  it("seeds the prompt from the claimer's own retained amount on re-ticking", async () => {
    // The server keeps `amount_paid` through an untick, so re-ticking should not
    // make the claimer retype what they paid.
    serveViewerList({ ...myClaim, amount_paid: "32.50" });
    renderListDetail(viewerToken);

    await tickBought();

    expect(screen.getByRole("textbox", { name: "What did you pay?" })).toHaveValue("32.50");
  });

  it("offers no in-place edit of a recorded amount", async () => {
    // Post-hoc correction is the shopping tab's job (project spec §6.2,
    // NEU-1274); a second POST here would re-stamp the purchase date.
    serveViewerList({ ...myClaim, purchased_at: "2026-01-03", amount_paid: "32.50" });
    renderListDetail(viewerToken);

    expect(await screen.findByText("you paid $32.50")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add amount" })).not.toBeInTheDocument();
  });

  it("keeps the purchase record readable but read-only on an archived list", async () => {
    server.use(
      http.get(`${API}/lists/1`, () =>
        HttpResponse.json({
          ...viewerListDetail,
          is_archived: true,
          gifts: [{ ...myClaim, purchased_at: "2026-01-03", amount_paid: "32.50" }],
        })
      ),
      http.get(`${API}/connections`, () => HttpResponse.json([])),
      http.get(`${API}/folders`, () => HttpResponse.json([])),
      http.get(`${API}/folders/for-list/1`, () => HttpResponse.json([])),
    );
    renderListDetail(viewerToken);

    // Archiving takes the actions away, not the record.
    expect(await screen.findByText("you paid $32.50")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Bought" })).toBeDisabled();
  });

  it("unticks a purchase without discarding the amount", async () => {
    const deleted = vi.fn();
    serveViewerList({ ...myClaim, purchased_at: "2026-01-03", amount_paid: "32.50" });
    server.use(
      http.delete(`${API}/lists/1/gifts/10/purchase`, () => {
        deleted();
        return HttpResponse.json({ ...myClaim, amount_paid: "32.50" });
      }),
    );
    renderListDetail(viewerToken);

    await userEvent.click(await screen.findByRole("checkbox", { name: "Bought" }));

    await waitFor(() => expect(deleted).toHaveBeenCalled());
  });

  it("offers no purchase control on a gift somebody else claimed", async () => {
    serveViewerList({ ...myClaim, claimed_by_me: false, claimed_at: null });
    renderListDetail(viewerToken);

    expect(await screen.findByText("Taken")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: "Bought" })).not.toBeInTheDocument();
  });

  // Unclaiming is where the rule turns: `unclaim_gift` deletes the claim row,
  // so a plain claim is one click from undone and a purchased one loses the
  // record and the amount with it (`CONTEXT.md` rule 11, NEU-1319).
  it("unclaims an unpurchased gift in one click, with no dialog at any point", async () => {
    const unclaimed = vi.fn();
    serveViewerList(myClaim);
    server.use(
      http.delete(`${API}/lists/1/gifts/10/claim`, () => {
        unclaimed();
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderListDetail(viewerToken);

    await userEvent.click(await screen.findByRole("button", { name: "Never mind" }));

    await waitFor(() => expect(unclaimed).toHaveBeenCalled());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("unclaiming a purchased gift asks, and names the amount recorded", async () => {
    const unclaimed = vi.fn();
    serveViewerList({ ...myClaim, purchased_at: "2026-01-03", amount_paid: "32.50" });
    server.use(
      http.delete(`${API}/lists/1/gifts/10/claim`, () => {
        unclaimed();
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderListDetail(viewerToken);

    await userEvent.click(await screen.findByRole("button", { name: "Never mind" }));

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveAccessibleName("Are you sure you no longer want to get this gift?");
    expect(
      within(dialog).getByText("You marked this bought. That, and the $32.50 you recorded, will be forgotten.")
    ).toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(unclaimed).not.toHaveBeenCalled();
  });

  // A skipped amount is a first-class answer, not a missing value, so the
  // sentence must not imply a figure exists.
  it("asks without implying a figure when the purchase carries no amount", async () => {
    serveViewerList({ ...myClaim, purchased_at: "2026-01-03", amount_paid: null });
    renderListDetail(viewerToken);

    await userEvent.click(await screen.findByRole("button", { name: "Never mind" }));

    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText("You marked this bought. That will be forgotten.")
    ).toBeInTheDocument();
    expect(within(dialog).queryByText(/you recorded/)).not.toBeInTheDocument();
  });

  it("unclaims a purchased gift once confirmed", async () => {
    const unclaimed = vi.fn();
    serveViewerList({ ...myClaim, purchased_at: "2026-01-03", amount_paid: "32.50" });
    server.use(
      http.delete(`${API}/lists/1/gifts/10/claim`, () => {
        unclaimed();
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderListDetail(viewerToken);

    await userEvent.click(await screen.findByRole("button", { name: "Never mind" }));

    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Never mind" }));

    await waitFor(() => expect(unclaimed).toHaveBeenCalled());
  });

  it("keeps every trace of the purchase off the owner's copy of the list", async () => {
    server.use(
      http.get(`${API}/lists/1`, () =>
        HttpResponse.json({ ...ownerListDetail, gifts: [{ id: 10, name: "Cast iron skillet", description: null, url: null, price: "39.00", created_at: "2026-01-01", updated_at: "2026-01-01" }] })
      ),
      http.get(`${API}/connections`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/shares`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/families`, () => HttpResponse.json([])),
      http.get(`${API}/folders`, () => HttpResponse.json([])),
      http.get(`${API}/folders/for-list/1`, () => HttpResponse.json([])),
    );
    renderListDetail(ownerToken);

    await screen.findByText("Cast iron skillet");
    expect(screen.queryByRole("checkbox", { name: "Bought" })).not.toBeInTheDocument();
    expect(screen.queryByText(/you paid/)).not.toBeInTheDocument();
    expect(screen.queryByText(/no amount recorded/)).not.toBeInTheDocument();
  });
});

describe("ListDetail — filing a claim under an occasion", () => {
  // Unclaimed, so the viewer (user 2) can claim it.
  const unclaimed = {
    id: 10,
    name: "Cast iron skillet",
    description: null,
    url: null,
    price: "39.00",
    is_multiple: false,
    claim_count: 0,
    claimed_by_me: false,
    claimed_at: null,
    purchased_at: null,
    amount_paid: null,
    created_at: "2026-01-01",
    updated_at: "2026-01-01",
  };

  const booneChristmas = {
    id: 3,
    name: "Christmas 2026",
    is_archived: false,
    family: { id: 1, name: "Boone Family" },
  };
  // Deliberately the same *name* in another family: the picker that shows only
  // occasion names asks a question the user cannot answer.
  const smithChristmas = {
    id: 4,
    name: "Christmas 2026",
    is_archived: false,
    family: { id: 2, name: "Smith Family" },
  };
  const archivedChristmas = {
    id: 2,
    name: "Christmas 2025",
    is_archived: true,
    family: { id: 1, name: "Boone Family" },
  };

  function serveViewerList(candidates: object[], options: object[] = candidates) {
    server.use(
      http.get(`${API}/lists/1`, () =>
        HttpResponse.json({
          ...viewerListDetail,
          gifts: [unclaimed],
          claim_candidates: candidates,
          claim_options: options,
        })
      ),
      http.get(`${API}/connections`, () => HttpResponse.json([])),
      http.get(`${API}/folders`, () => HttpResponse.json([])),
      http.get(`${API}/folders/for-list/1`, () => HttpResponse.json([])),
    );
  }

  /** Captures the raw claim body: no occasion at all is a different request
   * from one naming null, and the server reads them differently. */
  function captureClaim() {
    const posted = vi.fn();
    server.use(
      http.post(`${API}/lists/1/gifts/10/claim`, async ({ request }) => {
        posted(await request.text());
        return HttpResponse.json({ ...unclaimed, claim_count: 1, claimed_by_me: true, claimed_at: "2026-01-02" });
      }),
    );
    return posted;
  }

  async function clickClaim() {
    await userEvent.click(await screen.findByRole("button", { name: "I'll get this" }));
  }

  it("claims in one click and asks nothing when there is no occasion to choose", async () => {
    const posted = captureClaim();
    serveViewerList([]);
    renderListDetail(viewerToken);

    await clickClaim();

    await waitFor(() => expect(posted).toHaveBeenCalled());
    expect(posted.mock.calls[0][0]).toBe("");
    expect(screen.queryByLabelText("Which occasion is this for?")).not.toBeInTheDocument();
  });

  it("claims in one click and asks nothing when only one occasion is suggested", async () => {
    // The overwhelmingly common path. The server files it under the single
    // candidate itself, so the client sends nothing and stays one click.
    const posted = captureClaim();
    serveViewerList([booneChristmas]);
    renderListDetail(viewerToken);

    await clickClaim();

    await waitFor(() => expect(posted).toHaveBeenCalled());
    expect(posted.mock.calls[0][0]).toBe("");
    expect(screen.queryByLabelText("Which occasion is this for?")).not.toBeInTheDocument();
  });

  it("keys the prompt off the suggested set, not the wider option set", async () => {
    // The year-three case: two Christmases archived, one active. `claim_options`
    // holds all three, but only one is suggested, so this must stay a silent
    // one-click filing. A regression to counting `claim_options` would prompt
    // on every claim forever, with the answer obvious every time.
    const posted = captureClaim();
    serveViewerList(
      [booneChristmas],
      [booneChristmas, archivedChristmas, { ...archivedChristmas, id: 1, name: "Christmas 2024" }],
    );
    renderListDetail(viewerToken);

    await clickClaim();

    await waitFor(() => expect(posted).toHaveBeenCalled());
    expect(posted.mock.calls[0][0]).toBe("");
    expect(screen.queryByLabelText("Which occasion is this for?")).not.toBeInTheDocument();
  });

  it("asks before claiming when two occasions are suggested, and does not claim yet", async () => {
    const posted = captureClaim();
    serveViewerList([booneChristmas, smithChristmas]);
    renderListDetail(viewerToken);

    await clickClaim();

    expect(await screen.findByLabelText("Which occasion is this for?")).toBeInTheDocument();
    expect(posted).not.toHaveBeenCalled();
  });

  it("names the family on every choice, because two can share an occasion name", async () => {
    serveViewerList([booneChristmas, smithChristmas]);
    renderListDetail(viewerToken);

    await clickClaim();

    const picker = await screen.findByLabelText("Which occasion is this for?");
    expect(within(picker).getByRole("option", { name: "Boone Family · Christmas 2026" })).toBeInTheDocument();
    expect(within(picker).getByRole("option", { name: "Smith Family · Christmas 2026" })).toBeInTheDocument();
  });

  it("nothing is pre-selected, and saving is refused until an occasion is chosen", async () => {
    // Picking for the user would record a guess as a fact.
    serveViewerList([booneChristmas, smithChristmas]);
    renderListDetail(viewerToken);

    await clickClaim();

    expect(await screen.findByLabelText("Which occasion is this for?")).toHaveValue("");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("sends the chosen occasion with the claim", async () => {
    const posted = captureClaim();
    serveViewerList([booneChristmas, smithChristmas]);
    renderListDetail(viewerToken);

    await clickClaim();
    await userEvent.selectOptions(
      await screen.findByLabelText("Which occasion is this for?"),
      "4",
    );
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(posted).toHaveBeenCalled());
    expect(JSON.parse(posted.mock.calls[0][0])).toEqual({ occasion_id: 4 });
  });

  it("abandons the claim entirely on Cancel", async () => {
    const posted = captureClaim();
    serveViewerList([booneChristmas, smithChristmas]);
    renderListDetail(viewerToken);

    await clickClaim();
    await userEvent.click(await screen.findByRole("button", { name: "Cancel" }));

    expect(screen.queryByLabelText("Which occasion is this for?")).not.toBeInTheDocument();
    expect(posted).not.toHaveBeenCalled();
  });

  it("marks an archived occasion as archived", async () => {
    // Every candidate is archived, so `suggested` falls back to all of
    // `allowed` — the late-January shopper, still choosing between two.
    serveViewerList([archivedChristmas, { ...smithChristmas, is_archived: true }]);
    renderListDetail(viewerToken);

    await clickClaim();

    const picker = await screen.findByLabelText("Which occasion is this for?");
    expect(within(picker).getByRole("option", { name: "Boone Family · Christmas 2025 — archived" })).toBeInTheDocument();
  });

  it("offers past occasions from the wider option set, and files under one", async () => {
    // Christmas 2025 is archived, so it is not suggested — but a January claim
    // for it must still be filable, which is the whole reason `claim_options`
    // is wider than `claim_candidates`.
    const posted = captureClaim();
    serveViewerList(
      [booneChristmas, smithChristmas],
      [booneChristmas, smithChristmas, archivedChristmas],
    );
    renderListDetail(viewerToken);

    await clickClaim();

    const picker = await screen.findByLabelText("Which occasion is this for?");
    expect(within(picker).queryByRole("option", { name: /Christmas 2025/ })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Show past occasions" }));
    await userEvent.selectOptions(picker, "2");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(posted).toHaveBeenCalled());
    expect(JSON.parse(posted.mock.calls[0][0])).toEqual({ occasion_id: 2 });
  });

  it("offers no past occasions when the option set holds none", async () => {
    serveViewerList([booneChristmas, smithChristmas]);
    renderListDetail(viewerToken);

    await clickClaim();

    await screen.findByLabelText("Which occasion is this for?");
    expect(screen.queryByRole("button", { name: "Show past occasions" })).not.toBeInTheDocument();
  });

  it("refetches and explains when a share added meanwhile makes the claim ambiguous", async () => {
    // The client held one candidate and rightly sent no id; a share landed in
    // between and made it two. One refetch, one more click.
    let reads = 0;
    server.use(
      http.get(`${API}/lists/1`, () => {
        reads += 1;
        return HttpResponse.json({
          ...viewerListDetail,
          gifts: [unclaimed],
          claim_candidates: reads === 1 ? [booneChristmas] : [booneChristmas, smithChristmas],
          claim_options: reads === 1 ? [booneChristmas] : [booneChristmas, smithChristmas],
        });
      }),
      http.get(`${API}/connections`, () => HttpResponse.json([])),
      http.get(`${API}/folders`, () => HttpResponse.json([])),
      http.get(`${API}/folders/for-list/1`, () => HttpResponse.json([])),
      http.post(`${API}/lists/1/gifts/10/claim`, () =>
        HttpResponse.json({ detail: "ambiguous_occasion" }, { status: 400 })
      ),
    );
    renderListDetail(viewerToken);

    await clickClaim();

    // The refetched candidates now make the row ask, which is the way through.
    await userEvent.click(await screen.findByRole("button", { name: "I'll get this" }));
    expect(await screen.findByLabelText("Which occasion is this for?")).toBeInTheDocument();
  });
});

describe("ListDetail — the gift filter and sort live in the URL", () => {
  const priced = (overrides: Record<string, unknown>) => ({
    id: 10, name: "A gift", description: null, url: null, price: "10.00", is_multiple: false, claim_count: 0, claimed_by_me: false, ...overrides,
  });

  function serveList(list: Record<string, unknown>) {
    server.use(
      http.get(`${API}/lists/1`, () => HttpResponse.json(list)),
      http.get(`${API}/connections`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/shares`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/families`, () => HttpResponse.json([])),
      http.get(`${API}/folders`, () => HttpResponse.json([])),
      http.get(`${API}/folders/for-list/1`, () => HttpResponse.json([])),
    );
  }

  // Criterion 4, viewer branch.
  it("hides claimed gifts on load at ?filter=available", async () => {
    serveList({
      ...viewerListDetail,
      gifts: [
        priced({ id: 10, name: "Still free" }),
        priced({ id: 11, name: "Already taken", claim_count: 1 }),
      ],
    });

    renderListDetail(viewerToken, { entries: ["/lists/1?filter=available"] });

    expect(await screen.findByText("Still free")).toBeInTheDocument();
    expect(screen.queryByText("Already taken")).not.toBeInTheDocument();
  });

  // The owner's page always shows the arrangement, so it has no sort, and an
  // old link's `?sort=` is stripped with a replace (NEU-2671, ADR 0019).
  it("gives the owner no sort control, and strips ?sort= without adding history", async () => {
    serveList({
      ...ownerListDetail,
      gifts: [
        { id: 10, name: "Dear thing", description: null, url: null, price: "90.00" },
        { id: 11, name: "Cheap thing", description: null, url: null, price: "5.00" },
      ],
    });

    renderListDetail(ownerToken, { entries: ["/lists", "/lists/1?sort=price_asc"] });

    expect(await screen.findByText("address: /lists/1")).toBeInTheDocument();
    const grips = screen.getAllByRole("button", { name: /^Reorder / });
    expect(grips.map((grip) => grip.getAttribute("aria-label"))).toEqual([
      "Reorder Dear thing",
      "Reorder Cheap thing",
    ]);
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();

    // Replaced, not pushed: one Back press leaves the list.
    await userEvent.click(screen.getByRole("button", { name: "go back" }));
    expect(await screen.findByText("address: /lists")).toBeInTheDocument();
  });

  it("offers a viewer \"List order\" as the default sort", async () => {
    serveList({ ...viewerListDetail, gifts: [priced({ id: 10, name: "A gift" })] });

    renderListDetail(viewerToken);

    const sort = await screen.findByDisplayValue("List order");
    expect(within(sort).getAllByRole("option").map((option) => option.textContent)).toEqual([
      "List order",
      "Price: low → high",
      "Price: high → low",
    ]);
  });

  // `added` was the default's old URL value. It is no longer one of the
  // values, so rule 8 heals it to the default and takes it off the address.
  it("heals a viewer's old ?sort=added to List order", async () => {
    serveList({ ...viewerListDetail, gifts: [priced({ id: 10, name: "A gift" })] });

    renderListDetail(viewerToken, { entries: ["/lists/1?sort=added"] });

    expect(await screen.findByDisplayValue("List order")).toBeInTheDocument();
    expect(await screen.findByText("address: /lists/1")).toBeInTheDocument();
  });

  it("orders a viewer's gifts on load at ?sort=price_asc", async () => {
    serveList({
      ...viewerListDetail,
      gifts: [
        priced({ id: 10, name: "Dear thing", price: "90.00" }),
        priced({ id: 11, name: "Cheap thing", price: "5.00" }),
      ],
    });

    renderListDetail(viewerToken, { entries: ["/lists/1?sort=price_asc"] });

    const rows = await screen.findAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Cheap thing");
  });

  // Criterion 2: a sort is a preference, so Back leaves the list rather than
  // undoing the dropdown.
  it("does not grow history when the gift sort changes", async () => {
    serveList({ ...viewerListDetail, gifts: [priced({ id: 10, name: "A gift" })] });

    renderListDetail(viewerToken, { entries: ["/lists", "/lists/1"] });

    await userEvent.selectOptions(await screen.findByDisplayValue("List order"), "price_desc");
    expect(await screen.findByText("address: /lists/1?sort=price_desc")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "go back" }));
    expect(await screen.findByText("address: /lists")).toBeInTheDocument();
  });

  // Criterion 5. The counter ignores REPLACE, and a sort is a replace — so a
  // viewer who reorders a list they were deep-linked into still gets the named
  // parent, not a `← Back` pointing at an entry that was never pushed.
  it("leaves the back control alone, since the sort pushed nothing", async () => {
    serveList({ ...viewerListDetail, gifts: [priced({ id: 10, name: "A gift" })] });

    renderListDetail(viewerToken);

    await userEvent.selectOptions(await screen.findByDisplayValue("List order"), "price_desc");
    expect(await screen.findByText("address: /lists/1?sort=price_desc")).toBeInTheDocument();

    expect(screen.getByRole("link", { name: "\u2190 Back to Lists" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "\u2190 Back" })).not.toBeInTheDocument();
  });
});

describe("ListDetail — dragging gifts into order (NEU-2671)", () => {
  const gift = (id: number, name: string) => ({
    id, name, description: null, url: null, price: null, is_multiple: false,
    created_at: "2026-01-01", updated_at: "2026-01-01",
  });
  const alpha = gift(10, "Alpha");
  const bravo = gift(11, "Bravo");
  const charlie = gift(12, "Charlie");

  beforeEach(() => {
    toast.remove();
    installDragLayout();
  });
  afterEach(() => vi.restoreAllMocks());

  /** Serves the list, answering each GET with the next of `reads` (the last
   *  one repeats), and counts the reads. */
  function serveReads(reads: Record<string, unknown>[]) {
    let count = 0;
    server.use(
      http.get(`${API}/lists/1`, () => HttpResponse.json(reads[Math.min(count++, reads.length - 1)])),
      http.get(`${API}/connections`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/shares`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/families`, () => HttpResponse.json([])),
      http.get(`${API}/folders`, () => HttpResponse.json([])),
      http.get(`${API}/folders/for-list/1`, () => HttpResponse.json([])),
    );
    return () => count;
  }

  /** Answers the arrangement write only once `release` is called, so a test can
   *  look at the page while the request is still out. */
  function holdArrangement(answer: () => Response) {
    const bodies: unknown[] = [];
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    server.use(
      http.put(`${API}/lists/1/arrangement`, async ({ request }) => {
        bodies.push(await request.json());
        await released;
        return answer();
      }),
    );
    return { bodies, release };
  }

  const order = () =>
    screen.getAllByRole("button", { name: /^Reorder / }).map((grip) => grip.getAttribute("aria-label"));

  /** Space picks the gift up, ArrowDown moves it one place, Space drops it. */
  async function moveDownOne(name: string) {
    const user = userEvent.setup();
    screen.getByRole("button", { name: `Reorder ${name}` }).focus();
    await user.keyboard(" ");
    await user.keyboard("{ArrowDown}");
    await user.keyboard(" ");
  }

  it("gives every gift a grip named for it", async () => {
    serveReads([{ ...ownerListDetail, gifts: [alpha, bravo] }]);
    renderListDetail(ownerToken);

    await screen.findByText("Alpha");
    expect(order()).toEqual(["Reorder Alpha", "Reorder Bravo"]);
  });

  it("moves a gift from the keyboard, shows the new order at once and saves it", async () => {
    serveReads([{ ...ownerListDetail, gifts: [alpha, bravo, charlie] }]);
    const put = holdArrangement(() =>
      HttpResponse.json({ ...ownerListDetail, gifts: [bravo, alpha, charlie] }),
    );
    renderListDetail(ownerToken);
    await screen.findByText("Alpha");

    await moveDownOne("Alpha");

    await waitFor(() => expect(put.bodies).toEqual([{ unsectioned: [11, 10, 12], sections: [] }]));
    // The request is still out, and the page already reads in the new order.
    expect(order()).toEqual(["Reorder Bravo", "Reorder Alpha", "Reorder Charlie"]);

    put.release();
    await waitFor(() => expect(order()).toEqual(["Reorder Bravo", "Reorder Alpha", "Reorder Charlie"]));
  });

  it("puts the old order back and says so when the save fails", async () => {
    serveReads([{ ...ownerListDetail, gifts: [alpha, bravo, charlie] }]);
    const put = holdArrangement(() => HttpResponse.json({ detail: "boom" }, { status: 500 }));
    renderListDetail(ownerToken);
    await screen.findByText("Alpha");

    await moveDownOne("Alpha");
    await waitFor(() => expect(put.bodies).toHaveLength(1));
    expect(order()).toEqual(["Reorder Bravo", "Reorder Alpha", "Reorder Charlie"]);

    put.release();
    expect(
      await screen.findByText("Your move was not saved. Something went wrong on our end. Try again in a moment."),
    ).toBeInTheDocument();
    expect(order()).toEqual(["Reorder Alpha", "Reorder Bravo", "Reorder Charlie"]);
  });

  it("refetches the list and says it changed elsewhere on a 409", async () => {
    const delta = gift(13, "Delta");
    const reads = serveReads([
      { ...ownerListDetail, gifts: [alpha, bravo, charlie] },
      // Someone added Delta on another device while this page sat open.
      { ...ownerListDetail, gifts: [alpha, bravo, charlie, delta] },
    ]);
    const put = holdArrangement(() =>
      HttpResponse.json({ detail: "This list has changed." }, { status: 409 }),
    );
    renderListDetail(ownerToken);
    await screen.findByText("Alpha");

    await moveDownOne("Alpha");
    await waitFor(() => expect(put.bodies).toHaveLength(1));
    put.release();

    expect(
      await screen.findByText("This list changed somewhere else. Your move was not saved."),
    ).toBeInTheDocument();
    expect(await screen.findByText("Delta")).toBeInTheDocument();
    expect(reads()).toBe(2);
    expect(order()).toEqual(["Reorder Alpha", "Reorder Bravo", "Reorder Charlie", "Reorder Delta"]);
  });

  // Each drop is built on the order the last one left, so a second drop waits
  // for the first to be saved rather than stacking on an unconfirmed order.
  it("takes no second drop while the first is still saving", async () => {
    serveReads([{ ...ownerListDetail, gifts: [alpha, bravo, charlie] }]);
    const put = holdArrangement(() =>
      HttpResponse.json({ ...ownerListDetail, gifts: [bravo, alpha, charlie] }),
    );
    renderListDetail(ownerToken);
    await screen.findByText("Alpha");

    await moveDownOne("Alpha");
    await waitFor(() => expect(put.bodies).toHaveLength(1));
    await moveDownOne("Bravo");

    expect(order()).toEqual(["Reorder Bravo", "Reorder Alpha", "Reorder Charlie"]);
    expect(put.bodies).toHaveLength(1);
    put.release();
  });

  // Arranging is a change to the list's content, like adding a gift, which an
  // archived list still allows (project spec §5.1).
  it("arranges an archived list", async () => {
    serveReads([{ ...ownerListDetail, is_archived: true, gifts: [alpha, bravo] }]);
    const put = holdArrangement(() =>
      HttpResponse.json({ ...ownerListDetail, is_archived: true, gifts: [bravo, alpha] }),
    );
    renderListDetail(ownerToken);
    await screen.findByText("Alpha");

    await moveDownOne("Alpha");

    await waitFor(() => expect(put.bodies).toEqual([{ unsectioned: [11, 10], sections: [] }]));
    put.release();
  });

  it("puts a gift back and saves nothing when Escape cancels the move", async () => {
    serveReads([{ ...ownerListDetail, gifts: [alpha, bravo, charlie] }]);
    const put = holdArrangement(() => HttpResponse.json({ ...ownerListDetail, gifts: [alpha, bravo, charlie] }));
    renderListDetail(ownerToken);
    await screen.findByText("Alpha");

    const user = userEvent.setup();
    screen.getByRole("button", { name: "Reorder Alpha" }).focus();
    await user.keyboard(" ");
    await user.keyboard("{ArrowDown}");
    // Mid-drag, Alpha has passed Bravo.
    await waitFor(() => expect(order()).toEqual(["Reorder Bravo", "Reorder Alpha", "Reorder Charlie"]));
    await user.keyboard("{Escape}");

    await waitFor(() => expect(order()).toEqual(["Reorder Alpha", "Reorder Bravo", "Reorder Charlie"]));
    expect(put.bodies).toEqual([]);
  });
});

describe("ListDetail back control", () => {
  // Deep-linked — from an email, a new tab, a reload — so there is nothing
  // behind the page and the control says where it actually goes.
  it("names the lists when nothing is behind the page", async () => {
    server.use(http.get(`${API}/lists/1`, () => HttpResponse.json(ownerListDetail)));

    renderListDetail(ownerToken);

    expect(await screen.findByRole("link", { name: "\u2190 Back to Lists" })).toHaveAttribute(
      "href",
      "/lists",
    );
  });

  // Opened from a folder: `/lists` would be a lie, so Back means the folder.
  it("returns to the folder it was opened from, and says only Back", async () => {
    server.use(http.get(`${API}/lists/1`, () => HttpResponse.json(ownerListDetail)));

    renderListDetail(ownerToken, { arriveFrom: "/folders/5" });
    await userEvent.click(screen.getByRole("button", { name: "arrive" }));

    await userEvent.click(await screen.findByRole("button", { name: "\u2190 Back" }));

    expect(await screen.findByText("address: /folders/5")).toBeInTheDocument();
  });

  // NEU-2663 criterion 12: a list opened from a My shopping tab goes back to
  // that tab, because the tab is pushed URL state and the link is a push.
  it("returns to the shopping tab it was opened from", async () => {
    server.use(http.get(`${API}/lists/1`, () => HttpResponse.json(viewerListDetail)));

    renderListDetail(viewerToken, { arriveFrom: "/folders/5?tab=shopping" });
    await userEvent.click(screen.getByRole("button", { name: "arrive" }));

    await userEvent.click(await screen.findByRole("button", { name: "\u2190 Back" }));

    expect(await screen.findByText("address: /folders/5?tab=shopping")).toBeInTheDocument();
  });
});

describe("ListDetail when the list can't be read", () => {
  // NEU-2663 criterion 13: a refused or missing list reads the same, and offers
  // a way back rather than a retry that can never succeed.
  it.each([403, 404])("says the list isn't there or isn't shared on a %i", async (status) => {
    server.use(
      http.get(`${API}/lists/1`, () => HttpResponse.json({ detail: "Nope" }, { status })),
    );

    renderListDetail(viewerToken);

    expect(
      await screen.findByText("This list doesn't exist, or it isn't shared with you."),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "\u2190 Back to Lists" })).toHaveAttribute(
      "href",
      "/lists",
    );
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
    expect(screen.queryByText("Failed to load list.")).not.toBeInTheDocument();
  });

  // Criterion 14: anything else may pass, so it keeps the retry.
  it("offers a retry on a server error", async () => {
    server.use(
      http.get(`${API}/lists/1`, () => HttpResponse.json({ detail: "Boom" }, { status: 500 })),
    );

    renderListDetail(viewerToken);

    expect(await screen.findByText("Failed to load list.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(
      screen.queryByText("This list doesn't exist, or it isn't shared with you."),
    ).not.toBeInTheDocument();
  });

  // No response at all is not a refusal: retrying can work.
  it("offers a retry when no response comes back", async () => {
    server.use(http.get(`${API}/lists/1`, () => HttpResponse.error()));

    renderListDetail(viewerToken);

    expect(await screen.findByText("Failed to load list.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});

describe("ListDetail — the sharing modal lives at ?share=open", () => {
  function serveSharing(list: Record<string, unknown> = ownerListDetail) {
    server.use(
      http.get(`${API}/lists/1`, () => HttpResponse.json(list)),
      http.get(`${API}/connections`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/shares`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/families`, () =>
        HttpResponse.json([
          {
            id: 7,
            name: "The Boones",
            member_ids: [1],
            occasions: [{ id: 10, name: "Christmas 2026", is_archived: false, shared: true }],
          },
        ])
      ),
    );
  }

  const sharingModal = () => screen.queryByRole("dialog", { name: "Who can see this list" });

  // Criterion 2. An open modal is a place you can be, so it is linkable and
  // Back closes it (CONTEXT.md rule 8).
  it("pushes ?share=open when Sharing… is pressed, and Back closes it", async () => {
    serveSharing();

    renderListDetail(ownerToken, { entries: ["/lists", "/lists/1"] });

    await screen.findByText("My Wishlist");
    await userEvent.click(screen.getByRole("button", { name: "Sharing…" }));

    expect(await screen.findByText("address: /lists/1?share=open")).toBeInTheDocument();
    expect(sharingModal()).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "go back" }));

    expect(await screen.findByText("address: /lists/1")).toBeInTheDocument();
    expect(sharingModal()).not.toBeInTheDocument();
  });

  it("opens straight from a deep link", async () => {
    serveSharing();

    renderListDetail(ownerToken, { entries: ["/lists/1?share=open"] });

    expect(
      await screen.findByRole("dialog", { name: "Who can see this list" }),
    ).toBeInTheDocument();
  });

  // Criterion 3, depth > 0. Done pops the entry the app pushed, so the next
  // Back leaves the page rather than reopening the modal — which is what a
  // close written through the push-mode hook would have done.
  it("pops on Done, and the next Back leaves the page", async () => {
    serveSharing();

    renderListDetail(ownerToken, { arriveFrom: "/folders/5" });
    await userEvent.click(screen.getByRole("button", { name: "arrive" }));

    await screen.findByText("My Wishlist");
    await userEvent.click(screen.getByRole("button", { name: "Sharing…" }));
    await screen.findByText("address: /lists/1?share=open");

    await userEvent.click(screen.getByRole("button", { name: /^done$/i }));
    expect(await screen.findByText("address: /lists/1")).toBeInTheDocument();
    expect(sharingModal()).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "go back" }));
    expect(await screen.findByText("address: /folders/5")).toBeInTheDocument();
  });

  // Criterion 3, depth 0. Nothing of ours is behind a deep link, so closing
  // replace-strips instead — and the entry before it is untouched.
  it("strips ?share without navigating when nothing was pushed", async () => {
    serveSharing();

    renderListDetail(ownerToken, { entries: ["/lists", "/lists/1?share=open"] });

    await screen.findByText("My Wishlist");
    await userEvent.click(await screen.findByRole("button", { name: /^done$/i }));

    expect(await screen.findByText("address: /lists/1")).toBeInTheDocument();
    expect(sharingModal()).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "go back" }));
    expect(await screen.findByText("address: /lists")).toBeInTheDocument();
  });

  it("heals a value it does not recognise out of the address", async () => {
    serveSharing();

    renderListDetail(ownerToken, { entries: ["/lists/1?share=banana"] });

    expect(await screen.findByText("address: /lists/1")).toBeInTheDocument();
    expect(sharingModal()).not.toBeInTheDocument();
  });

  // The modal is owner-only, but the address can be pasted by anyone — and
  // ownership is not known until the list resolves.
  it("strips a non-owner's ?share=open and mounts no dialog", async () => {
    serveSharing(viewerListDetail);

    renderListDetail(viewerToken, { entries: ["/lists/1?share=open"] });

    await screen.findByText("My Wishlist");
    expect(await screen.findByText("address: /lists/1")).toBeInTheDocument();
    expect(sharingModal()).not.toBeInTheDocument();
  });
});

describe("ListDetail — multiple gifts (NEU-2662)", () => {
  const LINE = "More than one person can give this";

  const gift = (overrides: Record<string, unknown>) => ({
    id: 10, name: "Gift card", description: null, url: null, price: null,
    is_multiple: true, claim_count: 0, claimed_by_me: false,
    claimed_at: null, purchased_at: null, amount_paid: null,
    created_at: "2026-01-01", updated_at: "2026-01-01",
    ...overrides,
  });

  function serveList(list: Record<string, unknown>) {
    server.use(
      http.get(`${API}/lists/1`, () => HttpResponse.json(list)),
      http.get(`${API}/connections`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/shares`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/families`, () => HttpResponse.json([])),
      http.get(`${API}/folders`, () => HttpResponse.json([])),
      http.get(`${API}/folders/for-list/1`, () => HttpResponse.json([])),
    );
  }

  async function rowFor(name: string) {
    return (await screen.findByText(name)).closest("li") as HTMLElement;
  }

  it("lets the owner mark a new gift as multiple", async () => {
    serveList(ownerListDetail);
    const posted = vi.fn();
    server.use(
      http.post(`${API}/lists/1/gifts`, async ({ request }) => {
        posted(await request.json());
        return HttpResponse.json({ id: 10 }, { status: 201 });
      }),
    );
    renderListDetail(ownerToken);

    await userEvent.click(await screen.findByText("Add a gift"));
    await userEvent.type(screen.getByLabelText("Name *"), "Gift card");
    await userEvent.click(screen.getByRole("checkbox", { name: LINE }));
    await userEvent.click(screen.getByRole("button", { name: "Add" }));

    await waitFor(() => expect(posted).toHaveBeenCalled());
    expect(posted.mock.calls[0][0]).toMatchObject({ name: "Gift card", is_multiple: true });
  });

  it("shows the owner the line, and sends an untick on edit as an explicit false", async () => {
    serveList({
      ...ownerListDetail,
      gifts: [{ id: 10, name: "Gift card", description: null, url: null, price: null, is_multiple: true }],
    });
    const put = vi.fn();
    server.use(
      http.put(`${API}/lists/1/gifts/10`, async ({ request }) => {
        put(await request.json());
        return HttpResponse.json({ id: 10 });
      }),
    );
    renderListDetail(ownerToken);

    const row = await rowFor("Gift card");
    expect(within(row).getByText(LINE)).toBeInTheDocument();
    // Nothing about claims, ever, on the owner's row.
    expect(within(row).queryByText(/Claimed/)).not.toBeInTheDocument();

    await userEvent.click(within(row).getByRole("button", { name: "Edit" }));
    const checkbox = screen.getByRole("checkbox", { name: LINE });
    expect(checkbox).toBeChecked();
    await userEvent.click(checkbox);
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(put).toHaveBeenCalled());
    expect(put.mock.calls[0][0]).toMatchObject({ is_multiple: false });
  });

  it("keeps offering a multiple gift others have claimed, with its count", async () => {
    serveList({ ...viewerListDetail, gifts: [gift({ claim_count: 2 })] });
    renderListDetail(viewerToken);

    const row = await rowFor("Gift card");
    expect(within(row).getByText(LINE)).toBeInTheDocument();
    expect(within(row).getByText("Claimed 2 times")).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "I'll get this" })).toBeInTheDocument();
    expect(within(row).queryByText("Taken")).not.toBeInTheDocument();
  });

  it("offers a multiple gift someone else claimed once, counted once", async () => {
    serveList({ ...viewerListDetail, gifts: [gift({ claim_count: 1 })] });
    renderListDetail(viewerToken);

    const row = await rowFor("Gift card");
    expect(within(row).getByText("Claimed 1 time")).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "I'll get this" })).toBeInTheDocument();
  });

  it("shows my own claim on a multiple gift as mine, counted", async () => {
    serveList({
      ...viewerListDetail,
      gifts: [gift({ claim_count: 1, claimed_by_me: true, claimed_at: "2026-01-02" })],
    });
    renderListDetail(viewerToken);

    const row = await rowFor("Gift card");
    expect(within(row).getByText("✓ Yours")).toBeInTheDocument();
    expect(within(row).getByText("Claimed 1 time")).toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: "I'll get this" })).not.toBeInTheDocument();
  });

  it("shows an unclaimed multiple gift with the line and no count", async () => {
    serveList({ ...viewerListDetail, gifts: [gift({})] });
    renderListDetail(viewerToken);

    const row = await rowFor("Gift card");
    expect(within(row).getByText(LINE)).toBeInTheDocument();
    expect(within(row).queryByText(/Claimed/)).not.toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "I'll get this" })).toBeInTheDocument();
  });

  it("shows an unmarked gift holding two claims as taken, still counted", async () => {
    serveList({ ...viewerListDetail, gifts: [gift({ is_multiple: false, claim_count: 2 })] });
    renderListDetail(viewerToken);

    const row = await rowFor("Gift card");
    expect(within(row).getByText("Taken")).toBeInTheDocument();
    expect(within(row).getByText("Claimed 2 times")).toBeInTheDocument();
    expect(within(row).queryByText(LINE)).not.toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: "I'll get this" })).not.toBeInTheDocument();
  });

  it("shows a claimed ordinary gift as taken, with no count", async () => {
    serveList({ ...viewerListDetail, gifts: [gift({ is_multiple: false, claim_count: 1 })] });
    renderListDetail(viewerToken);

    const row = await rowFor("Gift card");
    expect(within(row).getByText("Taken")).toBeInTheDocument();
    expect(within(row).queryByText(/Claimed/)).not.toBeInTheDocument();
  });

  // Criterion 12.
  it("keeps a multiple gift others claimed under Still available until I claim it", async () => {
    serveList({
      ...viewerListDetail,
      gifts: [
        gift({ id: 10, name: "Open card", claim_count: 2 }),
        gift({ id: 11, name: "My card", claim_count: 2, claimed_by_me: true, claimed_at: "2026-01-02" }),
        gift({ id: 12, name: "Closed kettle", is_multiple: false, claim_count: 1 }),
      ],
    });
    renderListDetail(viewerToken, { entries: ["/lists/1?filter=available"] });

    expect(await screen.findByText("Open card")).toBeInTheDocument();
    expect(screen.queryByText("My card")).not.toBeInTheDocument();
    expect(screen.queryByText("Closed kettle")).not.toBeInTheDocument();
  });

  it("lists a multiple gift I claimed under I'm getting", async () => {
    serveList({
      ...viewerListDetail,
      gifts: [
        gift({ id: 10, name: "Open card", claim_count: 2 }),
        gift({ id: 11, name: "My card", claim_count: 2, claimed_by_me: true, claimed_at: "2026-01-02" }),
      ],
    });
    renderListDetail(viewerToken, { entries: ["/lists/1?filter=mine"] });

    expect(await screen.findByText("My card")).toBeInTheDocument();
    expect(screen.queryByText("Open card")).not.toBeInTheDocument();
  });
});

describe("ListDetail — my budget for the list's person (NEU-2664)", () => {
  const christmas = {
    id: 3,
    name: "Christmas 2026",
    is_archived: false,
    family: { id: 1, name: "Boone Family" },
  };
  const christmasFolder = {
    id: 5,
    name: "Christmas shopping",
    description: null,
    owner_id: 2,
    is_archived: false,
    created_at: "2026-01-01",
    updated_at: "2026-01-01",
  };

  /** What the server knows about the viewer's one claim, moved by the page's
   *  own controls so the shopping payload answers with the figures they made. */
  function shoppingWorld() {
    const state = { claimed: false, bought: false, paid: null as string | null };

    function rollup() {
      return {
        amount: null,
        spent: state.bought && state.paid !== null ? state.paid : "0.00",
        remaining: null,
        bought_count: state.bought ? 1 : 0,
        total_count: state.claimed ? 1 : 0,
        unpriced_count: state.bought && state.paid === null ? 1 : 0,
        allocated: "0.00",
        unallocated: null,
        target: null,
        allocation_count: 0,
      };
    }

    function gift() {
      return {
        id: 10,
        name: "Cast iron skillet",
        description: null,
        url: null,
        price: "39.00",
        is_multiple: false,
        claim_count: state.claimed ? 1 : 0,
        claimed_by_me: state.claimed,
        claimed_at: state.claimed ? "2026-01-02" : null,
        purchased_at: state.bought ? "2026-01-03" : null,
        amount_paid: state.paid,
        created_at: "2026-01-01",
        updated_at: "2026-01-01",
      };
    }

    const shopping = () =>
      HttpResponse.json({
        budget: rollup(),
        giftees: [
          {
            key: "owner:1",
            kind: "owner",
            name: "Owner",
            keeper: null,
            list_count: 1,
            lists: [{ id: 1, name: "My Wishlist" }],
            budget: rollup(),
          },
        ],
        items: [],
      });

    server.use(
      http.get(`${API}/lists/1`, () =>
        HttpResponse.json({
          ...viewerListDetail,
          gifts: [gift()],
          claim_candidates: [christmas],
          claim_options: [christmas],
        }),
      ),
      http.get(`${API}/connections`, () => HttpResponse.json([])),
      http.get(`${API}/occasions/3/shopping`, shopping),
      http.get(`${API}/folders/5/shopping`, shopping),
      http.post(`${API}/lists/1/gifts/10/claim`, () => {
        state.claimed = true;
        return HttpResponse.json(gift());
      }),
      http.post(`${API}/lists/1/gifts/10/purchase`, async ({ request }) => {
        const body = await request.text();
        state.bought = true;
        if (body) state.paid = JSON.parse(body).amount_paid;
        return HttpResponse.json(gift());
      }),
      http.delete(`${API}/lists/1/gifts/10/purchase`, () => {
        state.bought = false;
        return HttpResponse.json(gift());
      }),
    );
    return state;
  }

  async function findCard() {
    const heading = await screen.findByRole("heading", { name: "Your budget for Owner" });
    return heading.closest("section") as HTMLElement;
  }

  it("moves the line's figures as the page claims, buys and unticks", async () => {
    shoppingWorld();
    renderListDetail(viewerToken);

    const card = await findCard();
    expect(within(card).getByRole("link", { name: "Boone Family · Christmas 2026" })).toBeInTheDocument();
    expect(await within(card).findByText("0 of 0 bought")).toBeInTheDocument();

    await userEvent.click(await screen.findByRole("button", { name: "I'll get this" }));
    expect(await within(card).findByText("0 of 1 bought")).toBeInTheDocument();

    await userEvent.click(await screen.findByRole("checkbox", { name: "Bought" }));
    await userEvent.type(screen.getByRole("textbox", { name: "What did you pay?" }), "25");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await within(card).findByText("$25.00 spent · no budget set")).toBeInTheDocument();
    expect(within(card).getByText("1 of 1 bought")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("checkbox", { name: "Bought" }));
    expect(await within(card).findByText("$0.00 spent · no budget set")).toBeInTheDocument();
    expect(within(card).getByText("0 of 1 bought")).toBeInTheDocument();
  });

  it("adds a folder's line when the list joins it, and drops it when it leaves", async () => {
    shoppingWorld();
    let memberOf: number[] = [];
    server.use(
      http.get(`${API}/folders`, () => HttpResponse.json([christmasFolder])),
      http.get(`${API}/folders/for-list/1`, () => HttpResponse.json(memberOf)),
      http.post(`${API}/folders/5/items`, () => {
        memberOf = [5];
        return HttpResponse.json({}, { status: 201 });
      }),
      http.delete(`${API}/folders/5/items/1`, () => {
        memberOf = [];
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderListDetail(viewerToken);

    const card = await findCard();
    expect(within(card).queryByRole("link", { name: "Christmas shopping" })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Add to a folder…" }));
    const picker = screen.getByRole("region", { name: "Add to a folder" });
    await userEvent.click(await within(picker).findByRole("checkbox", { name: /christmas shopping/i }));
    expect(await within(card).findByRole("link", { name: "Christmas shopping" })).toHaveAttribute(
      "href",
      "/folders/5?tab=shopping",
    );

    await userEvent.click(within(picker).getByRole("checkbox", { name: /christmas shopping/i }));
    await waitFor(() =>
      expect(within(card).queryByRole("link", { name: "Christmas shopping" })).not.toBeInTheDocument(),
    );
  });

  it("gives the owner no budget card, and asks for no shopping payload", async () => {
    const requested = vi.fn();
    server.use(
      http.get(`${API}/lists/1`, () => HttpResponse.json(ownerListDetail)),
      http.get(`${API}/connections`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/shares`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/families`, () => HttpResponse.json([])),
      // A folder of the owner's holds the list: still no card.
      http.get(`${API}/folders`, () => HttpResponse.json([{ ...christmasFolder, owner_id: 1 }])),
      http.get(`${API}/folders/for-list/1`, () => HttpResponse.json([5])),
      http.get(`${API}/occasions/:id/shopping`, () => {
        requested();
        return HttpResponse.json({});
      }),
      http.get(`${API}/folders/:id/shopping`, () => {
        requested();
        return HttpResponse.json({});
      }),
    );
    renderListDetail(ownerToken);

    await screen.findByText("My Wishlist");
    // The owner's gifts — the page body, below where the card would sit.
    await screen.findByText("Add a gift");
    expect(screen.queryByRole("heading", { name: /Your budget/ })).not.toBeInTheDocument();
    expect(requested).not.toHaveBeenCalled();
  });
});

describe("ListDetail — the list total (NEU-2665)", () => {
  const gift = (id: number, price: string | null, overrides: Record<string, unknown> = {}) => ({
    id, name: `Gift ${id}`, description: null, url: null, price, is_multiple: false,
    created_at: "2026-01-01", updated_at: "2026-01-01", ...overrides,
  });

  function serveList(list: Record<string, unknown>) {
    server.use(
      http.get(`${API}/lists/1`, () => HttpResponse.json(list)),
      http.get(`${API}/connections`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/shares`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/families`, () => HttpResponse.json([])),
      http.get(`${API}/folders`, () => HttpResponse.json([])),
      http.get(`${API}/folders/for-list/1`, () => HttpResponse.json([])),
    );
  }

  function serveOwnerGifts(gifts: Record<string, unknown>[]) {
    serveList({ ...ownerListDetail, gifts });
  }

  // Criterion 1, 3.
  it("shows the owner the sum of every priced gift, with no fine print", async () => {
    serveOwnerGifts([gift(10, "19.99"), gift(11, "5.01"), gift(12, "100")]);
    renderListDetail(ownerToken);

    expect(await screen.findByText("Total: $125.00")).toBeInTheDocument();
    expect(screen.queryByText(/without a price/)).not.toBeInTheDocument();
  });

  // Criterion 2.
  it("counts the gifts with no price beneath the total", async () => {
    serveOwnerGifts([gift(10, "19.99"), gift(11, "5.01"), gift(12, "100"), gift(13, null), gift(14, null)]);
    renderListDetail(ownerToken);

    expect(await screen.findByText("Total: $125.00")).toBeInTheDocument();
    expect(screen.getByText("2 gifts without a price aren't included.")).toBeInTheDocument();
  });

  it("says it in the singular for one gift with no price", async () => {
    serveOwnerGifts([gift(10, "100"), gift(11, null)]);
    renderListDetail(ownerToken);

    expect(await screen.findByText("Total: $100.00")).toBeInTheDocument();
    expect(screen.getByText("1 gift without a price isn't included.")).toBeInTheDocument();
  });

  // Criterion 4.
  it("shows no total when no gift has a price", async () => {
    serveOwnerGifts([gift(10, null), gift(11, null)]);
    renderListDetail(ownerToken);

    expect(await screen.findByText("Gift 10")).toBeInTheDocument();
    expect(screen.queryByText(/Total:/)).not.toBeInTheDocument();
    expect(screen.queryByText(/without a price/)).not.toBeInTheDocument();
  });

  it("shows no total on a list with no gifts", async () => {
    serveOwnerGifts([]);
    renderListDetail(ownerToken);

    expect(await screen.findByText("No gifts yet. Add one above.")).toBeInTheDocument();
    expect(screen.queryByText(/Total:/)).not.toBeInTheDocument();
  });

  // Criterion 5.
  it("counts a zero price as a price", async () => {
    serveOwnerGifts([gift(10, "0"), gift(11, "10")]);
    renderListDetail(ownerToken);

    expect(await screen.findByText("Total: $10.00")).toBeInTheDocument();
    expect(screen.queryByText(/without a price/)).not.toBeInTheDocument();
  });

  // Criterion 7.
  it("adds a multiple gift once", async () => {
    serveOwnerGifts([gift(10, "25", { is_multiple: true }), gift(11, "10")]);
    renderListDetail(ownerToken);

    expect(await screen.findByText("Total: $35.00")).toBeInTheDocument();
  });

  // Criterion 8: every mutation invalidates the list, and the total is derived
  // from the refetched payload — so a server that records each write is enough.
  it("moves with adding, editing, clearing and deleting a price, without a reload", async () => {
    let gifts: Record<string, unknown>[] = [gift(10, "10.00"), gift(11, null)];
    serveList(ownerListDetail);
    server.use(
      http.get(`${API}/lists/1`, () => HttpResponse.json({ ...ownerListDetail, gifts })),
      http.post(`${API}/lists/1/gifts`, async ({ request }) => {
        const body = (await request.json()) as { name: string; price?: string };
        const created = gift(12, body.price ?? null, { name: body.name });
        gifts = [...gifts, created];
        return HttpResponse.json(created, { status: 201 });
      }),
      http.put(`${API}/lists/1/gifts/:giftId`, async ({ params, request }) => {
        // As the server does: an omitted field is left alone, a null clears it.
        const body = (await request.json()) as { price?: string | null };
        gifts = gifts.map((g) =>
          g.id === Number(params.giftId) && "price" in body ? { ...g, price: body.price } : g,
        );
        return HttpResponse.json(gifts.find((g) => g.id === Number(params.giftId)));
      }),
      http.delete(`${API}/lists/1/gifts/:giftId`, ({ params }) => {
        gifts = gifts.filter((g) => g.id !== Number(params.giftId));
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderListDetail(ownerToken);

    expect(await screen.findByText("Total: $10.00")).toBeInTheDocument();
    expect(screen.getByText("1 gift without a price isn't included.")).toBeInTheDocument();

    // Add a priced gift.
    await userEvent.click(screen.getByText("Add a gift"));
    await userEvent.type(screen.getByLabelText("Name *"), "Kettle");
    await userEvent.type(screen.getByLabelText("Price"), "15.50");
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(await screen.findByText("Total: $25.50")).toBeInTheDocument();

    // Price the unpriced gift: the fine print goes.
    const unpriced = (await screen.findByText("Gift 11")).closest("li") as HTMLElement;
    await userEvent.click(within(unpriced).getByRole("button", { name: "Edit" }));
    await userEvent.type(screen.getByLabelText("Price"), "4.50");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Total: $30.00")).toBeInTheDocument();
    expect(screen.queryByText(/without a price/)).not.toBeInTheDocument();

    // Clear a price: the gift leaves the total and joins the fine print.
    const priced = (await screen.findByText("Gift 11")).closest("li") as HTMLElement;
    await userEvent.click(within(priced).getByRole("button", { name: "Edit" }));
    await userEvent.clear(screen.getByLabelText("Price"));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Total: $25.50")).toBeInTheDocument();
    expect(screen.getByText("1 gift without a price isn't included.")).toBeInTheDocument();

    // Delete a gift.
    const first = (await screen.findByText("Gift 10")).closest("li") as HTMLElement;
    await userEvent.click(within(first).getByRole("button", { name: "Delete" }));
    expect(await screen.findByText("Total: $15.50")).toBeInTheDocument();
  });

  // Criterion 9.
  it("shows a viewer no total on the same list", async () => {
    serveList({
      ...viewerListDetail,
      gifts: [
        { ...gift(10, "100"), claim_count: 0, claimed_by_me: false },
        { ...gift(11, null), claim_count: 0, claimed_by_me: false },
      ],
    });
    renderListDetail(viewerToken);

    expect(await screen.findByText("Gift 10")).toBeInTheDocument();
    expect(screen.queryByText(/Total:/)).not.toBeInTheDocument();
    expect(screen.queryByText(/without a price/)).not.toBeInTheDocument();
  });
});

describe("ListDetail — editing a gift clears what the owner empties", () => {
  // The server leaves an omitted field alone, so an emptied field has to be
  // sent as null, or the old value survives the save.
  function serveGift(overrides: Record<string, unknown>) {
    server.use(
      http.get(`${API}/lists/1`, () =>
        HttpResponse.json({
          ...ownerListDetail,
          gifts: [{
            id: 10, name: "Kettle", description: "Stovetop, not electric", url: "https://example.com/kettle",
            price: "30.00", is_multiple: false, created_at: "2026-01-01", updated_at: "2026-01-01", ...overrides,
          }],
        }),
      ),
      http.get(`${API}/connections`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/shares`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/families`, () => HttpResponse.json([])),
      http.get(`${API}/folders`, () => HttpResponse.json([])),
      http.get(`${API}/folders/for-list/1`, () => HttpResponse.json([])),
    );
  }

  async function editKettle() {
    const put = vi.fn();
    server.use(
      http.put(`${API}/lists/1/gifts/10`, async ({ request }) => {
        put(await request.json());
        return HttpResponse.json({ id: 10 });
      }),
    );
    const row = (await screen.findByText("Kettle")).closest("li") as HTMLElement;
    await userEvent.click(within(row).getByRole("button", { name: "Edit" }));
    return put;
  }

  it("sends an emptied description and URL as null", async () => {
    serveGift({});
    renderListDetail(ownerToken);
    const put = await editKettle();

    await userEvent.clear(screen.getByLabelText("Description"));
    await userEvent.clear(screen.getByLabelText("URL"));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(put).toHaveBeenCalled());
    expect(put.mock.calls[0][0]).toMatchObject({ description: null, url: null });
  });

  it("sends a whitespace-only description as null", async () => {
    serveGift({});
    renderListDetail(ownerToken);
    const put = await editKettle();

    await userEvent.clear(screen.getByLabelText("Description"));
    await userEvent.type(screen.getByLabelText("Description"), "   ");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(put).toHaveBeenCalled());
    expect(put.mock.calls[0][0]).toMatchObject({ description: null });
  });

  it("sends what the owner kept as it stands", async () => {
    serveGift({});
    renderListDetail(ownerToken);
    const put = await editKettle();

    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(put).toHaveBeenCalled());
    expect(put.mock.calls[0][0]).toMatchObject({
      description: "Stovetop, not electric",
      url: "https://example.com/kettle",
    });
  });
});

describe("ListDetail — sections (NEU-2673)", () => {
  const books = { id: 3, name: "Books" };
  const garden = { id: 8, name: "Garden" };
  const kitchen = { id: 5, name: "Kitchen" };

  const ownerGift = (id: number, name: string, section_id: number | null = null) => ({
    id, name, description: null, url: null, price: null, is_multiple: false, section_id,
    created_at: "2026-01-01", updated_at: "2026-01-01",
  });
  const viewerGift = (
    id: number,
    name: string,
    section_id: number | null,
    overrides: Record<string, unknown> = {},
  ) => ({
    ...ownerGift(id, name, section_id),
    claim_count: 0, claimed_by_me: false, claimed_at: null, purchased_at: null, amount_paid: null,
    ...overrides,
  });

  beforeEach(() => toast.remove());

  /** Serves `read()` for every GET of the list, so a test can change what the
   *  server holds between reads. */
  function serveList(read: () => Record<string, unknown>) {
    server.use(
      http.get(`${API}/lists/1`, () => HttpResponse.json(read())),
      http.get(`${API}/connections`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/shares`, () => HttpResponse.json([])),
      http.get(`${API}/lists/1/families`, () => HttpResponse.json([])),
      http.get(`${API}/folders`, () => HttpResponse.json([])),
      http.get(`${API}/folders/for-list/1`, () => HttpResponse.json([])),
    );
  }

  const headings = () => screen.queryAllByRole("heading", { level: 2 }).map((h) => h.textContent);

  /** The gift grips in `scope`, in the order they read; a section's own grip
   *  ("Reorder section Books") is left out. */
  const giftGrips = (scope: Pick<typeof screen, "getAllByRole"> = screen) =>
    scope.getAllByRole("button", { name: /^Reorder (?!section )/ }).map((b) => b.getAttribute("aria-label"));

  it("adds a section from the list page, last, with Rename and Delete in view", async () => {
    let held = { ...ownerListDetail, sections: [kitchen] };
    const posted: unknown[] = [];
    serveList(() => held);
    server.use(
      http.post(`${API}/lists/1/sections`, async ({ request }) => {
        posted.push(await request.json());
        held = { ...held, sections: [kitchen, books] };
        return HttpResponse.json(books, { status: 201 });
      }),
    );
    renderListDetail(ownerToken);
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Add section" }));
    await user.type(screen.getByLabelText("Section name"), "  Books ");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(headings()).toEqual(["Kitchen", "Books"]));
    expect(posted).toEqual([{ name: "Books" }]);
    expect(screen.getByRole("button", { name: "Rename section Books" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Delete section Books" })).toBeVisible();
  });

  it("shows the server's sentence when the name is taken, and creates nothing", async () => {
    serveList(() => ({ ...ownerListDetail, sections: [books] }));
    let posts = 0;
    server.use(
      http.post(`${API}/lists/1/sections`, () => {
        posts += 1;
        return HttpResponse.json({ detail: "This list already has a section called Books." }, { status: 409 });
      }),
    );
    renderListDetail(ownerToken);
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Add section" }));
    await user.type(screen.getByLabelText("Section name"), "books");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("This list already has a section called Books.")).toBeInTheDocument();
    expect(posts).toBe(1);
    expect(headings()).toEqual(["Books"]);
  });

  it("renames a section in place", async () => {
    let held = { ...ownerListDetail, sections: [books] };
    const bodies: unknown[] = [];
    serveList(() => held);
    server.use(
      http.put(`${API}/lists/1/sections/3`, async ({ request }) => {
        bodies.push(await request.json());
        held = { ...held, sections: [{ id: 3, name: "Reading" }] };
        return HttpResponse.json({ id: 3, name: "Reading" });
      }),
    );
    renderListDetail(ownerToken);
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Rename section Books" }));
    const field = screen.getByLabelText("Section name");
    expect(field).toHaveValue("Books");
    await user.clear(field);
    await user.type(field, "Reading");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(headings()).toEqual(["Reading"]));
    expect(bodies).toEqual([{ name: "Reading" }]);
  });

  it("deletes a section holding gifts in one request, asking nothing, and says where they went", async () => {
    let held = {
      ...ownerListDetail,
      sections: [books],
      gifts: [ownerGift(20, "Doormat"), ownerGift(30, "Novel", 3)],
    };
    let deletes = 0;
    serveList(() => held);
    server.use(
      http.delete(`${API}/lists/1/sections/3`, () => {
        deletes += 1;
        held = {
          ...held,
          sections: [],
          gifts: [ownerGift(20, "Doormat"), ownerGift(30, "Novel")],
        };
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderListDetail(ownerToken);

    await userEvent.click(await screen.findByRole("button", { name: "Delete section Books" }));

    expect(await screen.findByText("Books deleted. Its gifts are no longer in a section.")).toBeInTheDocument();
    expect(deletes).toBe(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => expect(headings()).toEqual([]));
    expect(screen.getByText("Novel")).toBeInTheDocument();
  });

  it("shows an empty section to the owner, heading and all", async () => {
    serveList(() => ({ ...ownerListDetail, sections: [books, garden], gifts: [ownerGift(30, "Novel", 3)] }));
    renderListDetail(ownerToken);

    await waitFor(() => expect(headings()).toEqual(["Books", "Garden"]));
    expect(within(screen.getByRole("region", { name: "Garden" })).getByText("No gifts in this section yet."))
      .toBeInTheDocument();
  });

  it("groups the owner's gifts under their headings, each with its own grip", async () => {
    serveList(() => ({
      ...ownerListDetail,
      sections: [books],
      gifts: [ownerGift(20, "Doormat"), ownerGift(30, "Novel", 3), ownerGift(31, "Atlas", 3)],
    }));
    renderListDetail(ownerToken);

    const region = await screen.findByRole("region", { name: "Books" });
    expect(giftGrips(within(region))).toEqual(["Reorder Novel", "Reorder Atlas"]);
    expect(within(region).queryByRole("button", { name: "Reorder Doormat" })).not.toBeInTheDocument();
    expect(within(region).getByRole("button", { name: "Reorder section Books" })).toBeVisible();
  });

  // A list with a section always has somewhere to drop a gift taken out of it
  // (project spec §5.1); a list without one has no groups to drag between.
  const NO_UNSECTIONED = "No gifts outside a section. Drag one here to take it out of its section.";

  it("keeps a drop target for the unsectioned gifts while the list has a section", async () => {
    serveList(() => ({ ...ownerListDetail, sections: [books], gifts: [ownerGift(30, "Novel", 3)] }));
    renderListDetail(ownerToken);

    expect(await screen.findByText(NO_UNSECTIONED)).toBeInTheDocument();
  });

  it("shows no unsectioned drop target on a list with no sections", async () => {
    serveList(() => ({ ...ownerListDetail, gifts: [ownerGift(20, "Doormat")] }));
    renderListDetail(ownerToken);

    await screen.findByText("Doormat");
    expect(screen.queryByText(NO_UNSECTIONED)).not.toBeInTheDocument();
    expect(screen.queryByText("No gifts in this section yet.")).not.toBeInTheDocument();
  });

  describe("dragging between groups and sections", () => {
    beforeEach(() => installDragLayout());
    afterEach(() => vi.restoreAllMocks());

    it("reorders a gift inside its section from the keyboard and saves the whole arrangement", async () => {
      serveList(() => ({
        ...ownerListDetail,
        sections: [books, garden],
        gifts: [ownerGift(20, "Doormat"), ownerGift(30, "Novel", 3), ownerGift(31, "Atlas", 3)],
      }));
      const bodies: unknown[] = [];
      server.use(
        http.put(`${API}/lists/1/arrangement`, async ({ request }) => {
          bodies.push(await request.json());
          return HttpResponse.json({
            ...ownerListDetail,
            sections: [books, garden],
            gifts: [ownerGift(20, "Doormat"), ownerGift(31, "Atlas", 3), ownerGift(30, "Novel", 3)],
          });
        }),
      );
      renderListDetail(ownerToken);
      const user = userEvent.setup();

      const grip = await screen.findByRole("button", { name: "Reorder Novel" });
      grip.focus();
      await user.keyboard(" ");
      await user.keyboard("{ArrowDown}");
      await user.keyboard(" ");

      await waitFor(() =>
        expect(bodies).toEqual([
          {
            unsectioned: [20],
            sections: [
              { id: 3, gift_ids: [31, 30] },
              { id: 8, gift_ids: [] },
            ],
          },
        ]),
      );
      const region = screen.getByRole("region", { name: "Books" });
      expect(giftGrips(within(region))).toEqual(["Reorder Atlas", "Reorder Novel"]);
    });

    /** Picks up what `grip` names, presses `arrow` once and drops it. */
    async function carry(grip: string, arrow: "{ArrowDown}" | "{ArrowUp}") {
      const user = userEvent.setup();
      (await screen.findByRole("button", { name: grip })).focus();
      await user.keyboard(" ");
      await user.keyboard(arrow);
      await user.keyboard(" ");
    }

    it("carries a gift from the unsectioned group into the first section from the keyboard", async () => {
      serveList(() => ({
        ...ownerListDetail,
        sections: [books, garden],
        gifts: [ownerGift(20, "Doormat"), ownerGift(30, "Novel", 3), ownerGift(31, "Atlas", 3)],
      }));
      const bodies: unknown[] = [];
      let release!: () => void;
      const released = new Promise<void>((resolve) => (release = resolve));
      server.use(
        http.put(`${API}/lists/1/arrangement`, async ({ request }) => {
          bodies.push(await request.json());
          await released;
          return HttpResponse.json({
            ...ownerListDetail,
            sections: [books, garden],
            gifts: [ownerGift(20, "Doormat", 3), ownerGift(30, "Novel", 3), ownerGift(31, "Atlas", 3)],
          });
        }),
      );
      renderListDetail(ownerToken);

      await carry("Reorder Doormat", "{ArrowDown}");

      await waitFor(() =>
        expect(bodies).toEqual([
          {
            unsectioned: [],
            sections: [
              { id: 3, gift_ids: [20, 30, 31] },
              { id: 8, gift_ids: [] },
            ],
          },
        ]),
      );
      expect(giftGrips(within(screen.getByRole("region", { name: "Books" })))).toEqual([
        "Reorder Doormat",
        "Reorder Novel",
        "Reorder Atlas",
      ]);
      expect(screen.getByText(NO_UNSECTIONED)).toBeInTheDocument();
      // The row is a new one in its new group; the keyboard is not left
      // stranded. The library hands focus back after the drop, not at once.
      await waitFor(() => expect(screen.getByRole("button", { name: "Reorder Doormat" })).toHaveFocus());

      // All of that was before the server answered.
      release();
      await waitFor(() =>
        expect(giftGrips(within(screen.getByRole("region", { name: "Books" })))).toEqual([
          "Reorder Doormat",
          "Reorder Novel",
          "Reorder Atlas",
        ]),
      );
    });

    it("carries a gift into an empty section from the keyboard", async () => {
      serveList(() => ({
        ...ownerListDetail,
        sections: [books, garden, kitchen],
        gifts: [ownerGift(30, "Novel", 3), ownerGift(40, "Kettle", 5)],
      }));
      const bodies: unknown[] = [];
      server.use(
        http.put(`${API}/lists/1/arrangement`, async ({ request }) => {
          bodies.push(await request.json());
          return HttpResponse.json({
            ...ownerListDetail,
            sections: [books, garden, kitchen],
            gifts: [ownerGift(30, "Novel", 8), ownerGift(40, "Kettle", 5)],
          });
        }),
      );
      renderListDetail(ownerToken);

      await carry("Reorder Novel", "{ArrowDown}");

      await waitFor(() =>
        expect(bodies).toEqual([
          {
            unsectioned: [],
            sections: [
              { id: 3, gift_ids: [] },
              { id: 8, gift_ids: [30] },
              { id: 5, gift_ids: [40] },
            ],
          },
        ]),
      );
      expect(giftGrips(within(screen.getByRole("region", { name: "Garden" })))).toEqual(["Reorder Novel"]);
    });

    it("puts a gift back in its own group and saves nothing when Escape cancels a move between groups", async () => {
      serveList(() => ({
        ...ownerListDetail,
        sections: [books],
        gifts: [ownerGift(20, "Doormat"), ownerGift(30, "Novel", 3)],
      }));
      const bodies: unknown[] = [];
      server.use(
        http.put(`${API}/lists/1/arrangement`, async ({ request }) => {
          bodies.push(await request.json());
          return HttpResponse.json(ownerListDetail);
        }),
      );
      renderListDetail(ownerToken);
      const user = userEvent.setup();

      (await screen.findByRole("button", { name: "Reorder Doormat" })).focus();
      await user.keyboard(" ");
      await user.keyboard("{ArrowDown}");
      // Mid-drag, Doormat has crossed into Books.
      await waitFor(() =>
        expect(giftGrips(within(screen.getByRole("region", { name: "Books" })))).toEqual([
          "Reorder Doormat",
          "Reorder Novel",
        ]),
      );
      await user.keyboard("{Escape}");

      await waitFor(() =>
        expect(giftGrips(within(screen.getByRole("region", { name: "Books" })))).toEqual(["Reorder Novel"]),
      );
      expect(giftGrips()).toEqual(["Reorder Doormat", "Reorder Novel"]);
      expect(bodies).toEqual([]);
    });

    it("moves the second section above the first from the keyboard, gifts and all", async () => {
      serveList(() => ({
        ...ownerListDetail,
        sections: [books, kitchen],
        gifts: [ownerGift(20, "Doormat"), ownerGift(30, "Novel", 3), ownerGift(40, "Kettle", 5)],
      }));
      const bodies: unknown[] = [];
      server.use(
        http.put(`${API}/lists/1/arrangement`, async ({ request }) => {
          bodies.push(await request.json());
          return HttpResponse.json({
            ...ownerListDetail,
            sections: [kitchen, books],
            gifts: [ownerGift(20, "Doormat"), ownerGift(40, "Kettle", 5), ownerGift(30, "Novel", 3)],
          });
        }),
      );
      renderListDetail(ownerToken);

      await carry("Reorder section Kitchen", "{ArrowUp}");

      await waitFor(() =>
        expect(bodies).toEqual([
          {
            unsectioned: [20],
            sections: [
              { id: 5, gift_ids: [40] },
              { id: 3, gift_ids: [30] },
            ],
          },
        ]),
      );
      expect(headings()).toEqual(["Kitchen", "Books"]);
      expect(giftGrips()).toEqual(["Reorder Doormat", "Reorder Kettle", "Reorder Novel"]);
    });

    it("refetches the list and says it changed elsewhere when a move between sections is refused", async () => {
      let held: Record<string, unknown> = {
        ...ownerListDetail,
        sections: [books, garden],
        gifts: [ownerGift(20, "Doormat"), ownerGift(30, "Novel", 3)],
      };
      let reads = 0;
      serveList(() => {
        reads += 1;
        return held;
      });
      server.use(
        http.put(`${API}/lists/1/arrangement`, () => {
          // Someone added a gift on another device while this page sat open.
          held = { ...held, gifts: [ownerGift(20, "Doormat"), ownerGift(30, "Novel", 3), ownerGift(31, "Atlas", 3)] };
          return HttpResponse.json({ detail: "This list has changed." }, { status: 409 });
        }),
      );
      renderListDetail(ownerToken);

      await carry("Reorder Doormat", "{ArrowDown}");

      expect(
        await screen.findByText("This list changed somewhere else. Your move was not saved."),
      ).toBeInTheDocument();
      expect(await screen.findByText("Atlas")).toBeInTheDocument();
      expect(reads).toBe(2);
      expect(giftGrips()).toEqual(["Reorder Doormat", "Reorder Novel", "Reorder Atlas"]);
      expect(screen.queryByText(NO_UNSECTIONED)).not.toBeInTheDocument();
    });
  });

  it("creates a new section from the add form, then the gift in it", async () => {
    const calls: { url: string; body: unknown }[] = [];
    serveList(() => ({ ...ownerListDetail, sections: [books] }));
    server.use(
      http.post(`${API}/lists/1/sections`, async ({ request }) => {
        calls.push({ url: "sections", body: await request.json() });
        return HttpResponse.json(garden, { status: 201 });
      }),
      http.post(`${API}/lists/1/gifts`, async ({ request }) => {
        calls.push({ url: "gifts", body: await request.json() });
        return HttpResponse.json(ownerGift(40, "Trowel", 8), { status: 201 });
      }),
    );
    renderListDetail(ownerToken);
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: /Add a gift/ }));
    await user.type(screen.getByRole("textbox", { name: "Name *" }), "Trowel");
    const picker = screen.getByRole("combobox", { name: "Section" });
    expect(within(picker).getAllByRole("option").map((o) => o.textContent)).toEqual([
      "No section",
      "Books",
      "New section…",
    ]);
    await user.selectOptions(picker, "New section…");
    await user.type(screen.getByRole("textbox", { name: "New section name *" }), "Garden");
    await user.click(screen.getByRole("button", { name: "Add" }));

    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[0]).toEqual({ url: "sections", body: { name: "Garden" } });
    expect(calls[1].url).toBe("gifts");
    expect(calls[1].body).toMatchObject({ name: "Trowel", section_id: 8 });
  });

  it("resets the add form's section to No section after a gift is added", async () => {
    serveList(() => ({ ...ownerListDetail, sections: [books] }));
    server.use(
      http.post(`${API}/lists/1/gifts`, () => HttpResponse.json(ownerGift(40, "Novel", 3), { status: 201 })),
    );
    renderListDetail(ownerToken);
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: /Add a gift/ }));
    await user.type(screen.getByRole("textbox", { name: "Name *" }), "Novel");
    await user.selectOptions(screen.getByRole("combobox", { name: "Section" }), "Books");
    await user.click(screen.getByRole("button", { name: "Add" }));

    await user.click(await screen.findByRole("button", { name: /Add a gift/ }));
    expect(screen.getByRole("combobox", { name: "Section" })).toHaveDisplayValue("No section");
  });

  it("sends section_id: null when a gift's section is changed to No section", async () => {
    const bodies: Record<string, unknown>[] = [];
    serveList(() => ({ ...ownerListDetail, sections: [books], gifts: [ownerGift(30, "Novel", 3)] }));
    server.use(
      http.put(`${API}/lists/1/gifts/30`, async ({ request }) => {
        bodies.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json(ownerGift(30, "Novel"));
      }),
    );
    renderListDetail(ownerToken);
    const user = userEvent.setup();

    const region = await screen.findByRole("region", { name: "Books" });
    await user.click(within(region).getByRole("button", { name: "Edit" }));
    const picker = screen.getByRole("combobox", { name: "Section" });
    expect(picker).toHaveDisplayValue("Books");
    await user.selectOptions(picker, "No section");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toHaveProperty("section_id", null);
  });

  // --- the viewer ---

  const viewerSectioned = {
    ...viewerListDetail,
    sections: [books, garden, kitchen],
    gifts: [
      viewerGift(20, "Doormat", null, { price: "15.00" }),
      viewerGift(30, "Novel", 3, { price: "20.00", claim_count: 1, claimed_by_me: true, claimed_at: "2026-01-02" }),
      viewerGift(31, "Atlas", 3, { price: "8.00" }),
      viewerGift(40, "Kettle", 5, { price: "30.00" }),
      viewerGift(41, "Whisk", 5, { price: "4.00" }),
    ],
  };

  const viewerRows = () =>
    screen.getAllByRole("listitem").map((row) => within(row).getByText(/^(Doormat|Novel|Atlas|Kettle|Whisk)$/).textContent);

  it("shows a viewer the gifts under plain headings, in the arrangement, without an empty one", async () => {
    serveList(() => viewerSectioned);
    renderListDetail(viewerToken);

    await screen.findByText("Doormat");
    expect(headings()).toEqual(["Books", "Kitchen"]);
    expect(viewerRows()).toEqual(["Doormat", "Novel", "Atlas", "Kettle", "Whisk"]);
    expect(screen.queryByRole("button", { name: /Rename|Delete section/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Reorder / })).not.toBeInTheDocument();
  });

  it("drops a heading the viewer's filter has emptied", async () => {
    serveList(() => viewerSectioned);
    renderListDetail(viewerToken, { entries: ["/lists/1?filter=mine"] });

    await screen.findByText("Novel");
    expect(headings()).toEqual(["Books"]);
    expect(viewerRows()).toEqual(["Novel"]);
  });

  it("sorts by price inside each section and keeps the sections where the owner put them", async () => {
    serveList(() => viewerSectioned);
    renderListDetail(viewerToken, { entries: ["/lists/1?sort=price_asc"] });

    await screen.findByText("Doormat");
    expect(headings()).toEqual(["Books", "Kitchen"]);
    expect(viewerRows()).toEqual(["Doormat", "Atlas", "Novel", "Whisk", "Kettle"]);
  });
});
