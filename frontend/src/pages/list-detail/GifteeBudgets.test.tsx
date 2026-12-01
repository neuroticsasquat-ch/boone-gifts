import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import { http, HttpResponse } from "msw";
import { server } from "../../test/mocks/server";
import { shoppingKey } from "../../lib/shopping";
import { GifteeBudgets } from "./GifteeBudgets";
import type {
  BudgetRollup,
  ClaimOccasion,
  Folder,
  Giftee,
  GiftListDetailViewer,
  ShoppingPayload,
} from "../../types";

const API = "https://boone-gifts-api.localhost";

/** The list on the page: list 1, for Jane. Shared directly by default. */
function viewerList(claimOptions: ClaimOccasion[] = []): GiftListDetailViewer {
  return {
    id: 1,
    name: "Jane's Wishlist",
    description: null,
    owner_id: 1,
    owner_name: "Jane",
    recipient_name: null,
    account_person_id: null,
    account_person_name: null,
    is_archived: false,
    sections: [],
    gifts: [],
    claim_candidates: claimOptions.filter((o) => !o.is_archived),
    claim_options: claimOptions,
    created_at: "2026-01-01",
    updated_at: "2026-01-01",
  };
}

function occasion(id: number, name: string, overrides: Partial<ClaimOccasion> = {}): ClaimOccasion {
  return { id, name, is_archived: false, family: { id: 1, name: "Boone Family" }, ...overrides };
}

function folder(id: number, name: string, overrides: Partial<Folder> = {}): Folder {
  return {
    id,
    name,
    description: null,
    owner_id: 2,
    is_archived: false,
    created_at: "2026-01-01",
    updated_at: "2026-01-01",
    ...overrides,
  };
}

function budget(overrides: Partial<BudgetRollup> = {}): BudgetRollup {
  const amount = overrides.amount === undefined ? null : overrides.amount;
  return {
    amount,
    spent: "0.00",
    remaining: null,
    bought_count: 0,
    total_count: 0,
    unpriced_count: 0,
    allocated: "0.00",
    unallocated: amount,
    target: amount,
    allocation_count: 0,
    ...overrides,
  };
}

/** Jane, whose lists in scope include the one on the page. */
function jane(overrides: Partial<Giftee> = {}): Giftee {
  return {
    key: "owner:1",
    kind: "owner",
    name: "Jane",
    keeper: null,
    list_count: 1,
    lists: [{ id: 1, name: "Jane's Wishlist" }],
    budget: budget(),
    ...overrides,
  };
}

function payload(giftees: Giftee[] = [jane()]): ShoppingPayload {
  return { budget: budget(), giftees, items: [] };
}

function serveFolders(folders: Folder[], memberOf: number[]) {
  server.use(
    http.get(`${API}/folders`, () => HttpResponse.json(folders)),
    http.get(`${API}/folders/for-list/1`, () => HttpResponse.json(memberOf)),
  );
}

function renderCard(list: GiftListDetailViewer) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <GifteeBudgets list={list} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return queryClient;
}

/** Until both folder lookups have answered, the card cannot know it has no
 *  folder line to show — so a test that it shows nothing waits for them. */
async function folderLookupsSettled(queryClient: QueryClient) {
  await waitFor(() => {
    expect(queryClient.getQueryState(["folders"])?.status).toBe("success");
    expect(queryClient.getQueryState(["folders-for-list", 1])?.status).toBe("success");
  });
}

/** The card, once its heading names the person — i.e. once a payload is in. */
async function findCard(name = "Jane") {
  const heading = await screen.findByRole("heading", { name: `Your budget for ${name}` });
  return heading.closest("section") as HTMLElement;
}

describe("GifteeBudgets — which lines appear", () => {
  it("shows one line for the one active occasion, with the spend and Set budget", async () => {
    serveFolders([], []);
    server.use(
      http.get(`${API}/occasions/3/shopping`, () =>
        HttpResponse.json(payload([jane({ budget: budget({ spent: "42.00", total_count: 2, bought_count: 1 }) })])),
      ),
    );
    renderCard(viewerList([occasion(3, "Christmas 2026")]));

    const card = await findCard();
    const link = within(card).getByRole("link", { name: "Boone Family · Christmas 2026" });
    expect(link).toHaveAttribute("href", "/occasions/3?tab=shopping");
    expect(within(card).getByText("$42.00 spent · no budget set")).toBeInTheDocument();
    expect(within(card).getByText("1 of 2 bought")).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Set budget" })).toBeInTheDocument();
    expect(within(card).getAllByRole("listitem")).toHaveLength(1);
  });

  it("offers Edit budget when one is set", async () => {
    serveFolders([], []);
    server.use(
      http.get(`${API}/occasions/3/shopping`, () =>
        HttpResponse.json(payload([jane({ budget: budget({ amount: "100.00", remaining: "100.00" }) })])),
      ),
    );
    renderCard(viewerList([occasion(3, "Christmas 2026")]));

    const card = await findCard();
    expect(within(card).getByText("$0.00 of $100.00 spent · $100.00 left")).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Edit budget" })).toBeInTheDocument();
  });

  it("shows a line per active occasion, each with its own figures", async () => {
    serveFolders([], []);
    server.use(
      http.get(`${API}/occasions/3/shopping`, () =>
        HttpResponse.json(payload([jane({ budget: budget({ spent: "10.00" }) })])),
      ),
      http.get(`${API}/occasions/4/shopping`, () =>
        HttpResponse.json(payload([jane({ budget: budget({ spent: "20.00" }) })])),
      ),
    );
    renderCard(
      viewerList([
        occasion(3, "Christmas 2026"),
        occasion(4, "Birthday 2026", { family: { id: 2, name: "Smith Family" } }),
      ]),
    );

    const card = await findCard();
    const [first, second] = within(card).getAllByRole("listitem");
    expect(within(first).getByRole("link", { name: "Boone Family · Christmas 2026" })).toBeInTheDocument();
    expect(await within(first).findByText("$10.00 spent · no budget set")).toBeInTheDocument();
    expect(within(second).getByRole("link", { name: "Smith Family · Birthday 2026" })).toBeInTheDocument();
    expect(await within(second).findByText("$20.00 spent · no budget set")).toBeInTheDocument();
  });

  it("puts a folder of mine holding the list after the occasion, linked to its tab", async () => {
    serveFolders([folder(5, "Christmas shopping"), folder(6, "Not this one")], [5]);
    server.use(
      http.get(`${API}/occasions/3/shopping`, () => HttpResponse.json(payload())),
      http.get(`${API}/folders/5/shopping`, () => HttpResponse.json(payload())),
    );
    renderCard(viewerList([occasion(3, "Christmas 2026")]));

    const card = await findCard();
    await waitFor(() => expect(within(card).getAllByRole("listitem")).toHaveLength(2));
    const [first, second] = within(card).getAllByRole("listitem");
    expect(within(first).getByRole("link")).toHaveTextContent("Boone Family · Christmas 2026");
    expect(within(second).getByRole("link", { name: "Christmas shopping" })).toHaveAttribute(
      "href",
      "/folders/5?tab=shopping",
    );
  });

  it("orders several folders by name, ignoring case", async () => {
    serveFolders([folder(7, "zebra"), folder(5, "Apples"), folder(6, "banana")], [5, 6, 7]);
    server.use(http.get(`${API}/folders/:id/shopping`, () => HttpResponse.json(payload())));
    renderCard(viewerList());

    const card = await findCard();
    await waitFor(() => expect(within(card).getAllByRole("link")).toHaveLength(3));
    expect(within(card).getAllByRole("link").map((link) => link.textContent)).toEqual([
      "Apples",
      "banana",
      "zebra",
    ]);
  });

  it("shows no card when every occasion is archived and no folder holds the list", async () => {
    const requested = vi.fn();
    serveFolders([folder(5, "Old", { is_archived: true })], [5]);
    server.use(
      http.get(`${API}/occasions/:id/shopping`, () => {
        requested();
        return HttpResponse.json(payload());
      }),
      http.get(`${API}/folders/:id/shopping`, () => {
        requested();
        return HttpResponse.json(payload());
      }),
    );
    const queryClient = renderCard(viewerList([occasion(2, "Christmas 2025", { is_archived: true })]));

    await folderLookupsSettled(queryClient);
    expect(screen.queryByRole("heading", { name: /Your budget/ })).not.toBeInTheDocument();
    expect(requested).not.toHaveBeenCalled();
  });

  it("shows no card for a list shared directly and in no folder", async () => {
    serveFolders([folder(5, "Christmas shopping")], []);
    const queryClient = renderCard(viewerList());

    await folderLookupsSettled(queryClient);
    expect(screen.queryByRole("heading", { name: /Your budget/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/budget/i)).not.toBeInTheDocument();
  });

  it("omits a line whose payload holds nobody for this list", async () => {
    serveFolders([folder(5, "Christmas shopping")], [5]);
    server.use(
      http.get(`${API}/occasions/3/shopping`, () => HttpResponse.json(payload())),
      // The share was withdrawn a moment ago: Jane's list is no longer here.
      http.get(`${API}/folders/5/shopping`, () =>
        HttpResponse.json(payload([jane({ lists: [{ id: 9, name: "Another list" }] })])),
      ),
    );
    renderCard(viewerList([occasion(3, "Christmas 2026")]));

    const card = await findCard();
    await waitFor(() =>
      expect(within(card).queryByRole("link", { name: "Christmas shopping" })).not.toBeInTheDocument(),
    );
    expect(within(card).getAllByRole("listitem")).toHaveLength(1);
  });
});

describe("GifteeBudgets — who the card is about", () => {
  it("is headed with the recipient on a list kept for someone else", async () => {
    serveFolders([], []);
    server.use(
      http.get(`${API}/occasions/3/shopping`, () =>
        HttpResponse.json(payload([jane({ key: "absent:9", kind: "absent", name: "Beth", keeper: "Tom" })])),
      ),
    );
    renderCard({ ...viewerList([occasion(3, "Christmas 2026")]), recipient_name: "Beth" });

    expect(await findCard("Beth")).toBeInTheDocument();
  });

  it("is headed with the account person a list is marked for", async () => {
    serveFolders([], []);
    server.use(
      http.get(`${API}/occasions/3/shopping`, () =>
        HttpResponse.json(payload([jane({ key: "person:4", kind: "person", name: "Gran", keeper: "Tom" })])),
      ),
    );
    renderCard({
      ...viewerList([occasion(3, "Christmas 2026")]),
      account_person_id: 4,
      account_person_name: "Gran",
    });

    expect(await findCard("Gran")).toBeInTheDocument();
  });
});

describe("GifteeBudgets — loading and failure", () => {
  it("names the place with a spinner, under a plain heading, until its payload arrives", async () => {
    serveFolders([], []);
    let release: () => void = () => {};
    const arrived = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get(`${API}/occasions/3/shopping`, async () => {
        await arrived;
        return HttpResponse.json(payload());
      }),
    );
    renderCard(viewerList([occasion(3, "Christmas 2026")]));

    expect(await screen.findByRole("heading", { name: "Your budget" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Boone Family · Christmas 2026" })).toBeInTheDocument();
    expect(screen.getByRole("status", { name: /Loading your budget/ })).toBeInTheDocument();

    release();
    expect(await findCard()).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("keeps the figures it has when a refetch fails", async () => {
    serveFolders([], []);
    let fail = false;
    server.use(
      http.get(`${API}/occasions/3/shopping`, () =>
        fail
          ? HttpResponse.json({ detail: "boom" }, { status: 500 })
          : HttpResponse.json(payload([jane({ budget: budget({ spent: "12.00" }) })])),
      ),
    );
    const queryClient = renderCard(viewerList([occasion(3, "Christmas 2026")]));

    const card = await findCard();
    expect(await within(card).findByText("$12.00 spent · no budget set")).toBeInTheDocument();

    fail = true;
    await queryClient.refetchQueries({ queryKey: ["shopping"] });
    await waitFor(() =>
      expect(queryClient.getQueryState(["shopping", "occasion", 3])?.status).toBe("error"),
    );
    expect(within(card).getByText("$12.00 spent · no budget set")).toBeInTheDocument();
    expect(within(card).queryByText(/Couldn't load/)).not.toBeInTheDocument();
  });

  it("fails one line alone, and Try again reloads it", async () => {
    serveFolders([], []);
    let fail = true;
    server.use(
      http.get(`${API}/occasions/3/shopping`, () => HttpResponse.json(payload())),
      http.get(`${API}/occasions/4/shopping`, () =>
        fail ? HttpResponse.json({ detail: "boom" }, { status: 500 }) : HttpResponse.json(payload()),
      ),
    );
    renderCard(viewerList([occasion(3, "Christmas 2026"), occasion(4, "Birthday 2026")]));

    const card = await findCard();
    const [first, second] = within(card).getAllByRole("listitem");
    expect(await within(second).findByText(/Couldn't load this budget\./)).toBeInTheDocument();
    expect(within(first).getByRole("button", { name: "Set budget" })).toBeInTheDocument();
    expect(within(first).queryByText(/Couldn't load/)).not.toBeInTheDocument();

    fail = false;
    await userEvent.click(within(second).getByRole("button", { name: "Try again" }));
    expect(await within(second).findByRole("button", { name: "Set budget" })).toBeInTheDocument();
  });
});

describe("GifteeBudgets — the tab's cache entry", () => {
  it("writes a budget set here into the entry My shopping reads, and removing it offers Set again", async () => {
    serveFolders([], []);
    const set = budget({ amount: "150.00", remaining: "150.00" });
    const putBody = vi.fn();
    server.use(
      http.get(`${API}/occasions/3/shopping`, () => HttpResponse.json(payload())),
      http.put(`${API}/occasions/3/giftees/owner:1/budget`, async ({ request }) => {
        putBody(await request.json());
        return HttpResponse.json({ budget: budget(), giftees: [jane({ budget: set })] });
      }),
      http.delete(`${API}/occasions/3/giftees/owner:1/budget`, () =>
        HttpResponse.json({ budget: budget(), giftees: [jane()] }),
      ),
    );
    const queryClient = renderCard(viewerList([occasion(3, "Christmas 2026")]));

    const card = await findCard();
    await userEvent.click(within(card).getByRole("button", { name: "Set budget" }));
    await userEvent.type(within(card).getByLabelText("Budget for Jane"), "150");
    await userEvent.click(within(card).getByRole("button", { name: "Save" }));

    expect(await within(card).findByRole("button", { name: "Edit budget" })).toBeInTheDocument();
    expect(putBody).toHaveBeenCalledWith({ amount: "150" });
    const cached = queryClient.getQueryData<ShoppingPayload>(shoppingKey({ kind: "occasion", id: 3 }));
    expect(cached?.giftees[0].budget.amount).toBe("150.00");

    await userEvent.click(within(card).getByRole("button", { name: "Edit budget" }));
    await userEvent.click(within(card).getByRole("button", { name: "Remove budget" }));
    expect(await within(card).findByRole("button", { name: "Set budget" })).toBeInTheDocument();
  });

  it("shows a budget the tab already wrote into the entry, with no request of its own", async () => {
    serveFolders([], []);
    const requested = vi.fn();
    server.use(
      http.get(`${API}/occasions/3/shopping`, () => {
        requested();
        return HttpResponse.json(payload());
      }),
    );
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    queryClient.setQueryData(
      shoppingKey({ kind: "occasion", id: 3 }),
      payload([jane({ budget: budget({ amount: "80.00", remaining: "80.00" }) })]),
    );
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <GifteeBudgets list={viewerList([occasion(3, "Christmas 2026")])} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const card = await findCard();
    expect(within(card).getByText("$0.00 of $80.00 spent · $80.00 left")).toBeInTheDocument();
    expect(requested).not.toHaveBeenCalled();
  });
});
