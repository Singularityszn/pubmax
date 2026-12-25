// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) =>
    createElement("a", { href, ...props }, children),
}));
vi.mock("next/image", () => ({
  default: (props: Record<string, unknown>) => createElement("img", props),
}));
vi.mock("@/components/drink-wall/DrinkWallComposer", () => ({ default: () => null }));
vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => ({ user: { id: "user-alice" }, handle: "alice", configured: true }),
}));

type Pending = { url: URL; init?: RequestInit; resolve: (response: Response) => void };
const net = vi.hoisted(() => ({ pending: [] as Pending[] }));

function send(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return new Promise((resolve) => {
    net.pending.push({ url: new URL(String(input), "http://localhost"), init, resolve });
  });
}

vi.mock("@/lib/venuesSlim", () => ({
  loadSlimVenues: async () => [
    { id: "venue-far", name: "Far", lat: 51.6, lng: -0.3, cheapestPrice: null, borough: "Barnet" },
    { id: "venue-near", name: "Near", lat: 51.5081, lng: -0.0981, cheapestPrice: null, borough: "Southwark" },
  ],
}));

vi.mock("@/lib/authedFetch", () => ({
  authedFetch: (input: RequestInfo | URL, init?: RequestInit) => send(input, init),
  authedActionFetch: (input: RequestInfo | URL, init?: RequestInit) => send(input, init),
}));

import DrinkWall from "@/components/drink-wall/DrinkWall";
import type { DrinkWallPhotoDTO } from "@/lib/drinkWall";
import { defined } from "@/__tests__/helpers/defined";

function photo(overrides: Partial<DrinkWallPhotoDTO> = {}): DrinkWallPhotoDTO {
  return {
    id: "photo-1",
    venueId: null,
    venueName: null,
    wallCategory: "london",
    placeLabel: null,
    url: "/api/drink-wall-photo/photo-1",
    drinkCategory: null,
    caption: "",
    width: 1080,
    height: 1350,
    createdAt: "2026-09-26T18:00:00.000Z",
    author: { handle: "bob" },
    ownedByViewer: false,
    ...overrides,
  };
}

function page(photos: DrinkWallPhotoDTO[]): Response {
  return new Response(JSON.stringify({ status: "ready", photos, nextCursor: null }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

let host: HTMLDivElement;
let root: Root;

async function flush(): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function take(match: (request: Pending) => boolean): Pending {
  const index = net.pending.findIndex(match);
  if (index < 0) throw new Error("no matching request is pending");
  return defined(net.pending.splice(index, 1)[0]);
}

function wallRead(category: string | null): (request: Pending) => boolean {
  return (request) =>
    request.url.pathname === "/api/drink-wall" && request.url.searchParams.get("category") === category;
}

function button(label: string): HTMLButtonElement {
  const found = [...host.querySelectorAll("button")].find((node) => node.textContent === label);
  if (!found) throw new Error(`no ${label} button`);
  return found as HTMLButtonElement;
}

beforeEach(async () => {
  net.pending = [];
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root.render(createElement(DrinkWall));
  });
  await flush();
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

describe("reporting a photo", () => {
  it("sends the photo id and confirms a successful report", async () => {
    await act(async () => take(wallRead(null)).resolve(page([photo()])));
    await flush();
    await act(async () => button("Report").click());
    const request = take((entry) => entry.url.pathname === "/api/venue-photos");
    expect(JSON.parse(String(request.init?.body))).toEqual({ action: "report", id: "photo-1" });
    const response = new Response("{}", { status: 200 });
    await act(async () => request.resolve(response));
    await flush();
    expect(host.textContent).toContain("Photo reported");
    expect(response.bodyUsed).toBe(true);
  });
});

describe("Near me with the location granted", () => {
  it("reads the wall for the pubs nearest the reader, nearest first", async () => {
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: {
        getCurrentPosition: (ok: PositionCallback) =>
          ok({ coords: { latitude: 51.508, longitude: -0.098 } } as GeolocationPosition),
      },
    });
    try {
      take(wallRead(null)).resolve(page([]));
      await flush();
      await act(async () => button("Near me").click());
      await flush();

      const near = take((request) => request.url.searchParams.get("scope") === "near");
      expect(near.url.searchParams.get("nearVenueIds")).toBe("venue-near,venue-far");
    } finally {
      Reflect.deleteProperty(navigator, "geolocation");
    }
  });
});

describe("a tile", () => {
  it("lets its author remove it through the venue-photos delete action", async () => {
    take(wallRead(null)).resolve(
      page([photo({ id: "mine", ownedByViewer: true }), photo({ id: "theirs" })]),
    );
    await flush();
    expect(host.querySelectorAll(".drinkWallRemove")).toHaveLength(1);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);

    await act(async () => button("Remove").click());
    expect(confirm).toHaveBeenCalledWith("Delete this photo for good? It comes off the photo wall.");
    const deletion = take((request) => request.url.pathname === "/api/venue-photos");
    expect(JSON.parse(String(deletion.init?.body))).toEqual({ action: "delete", id: "mine" });
    const response = new Response(JSON.stringify({ ok: true }), { status: 200 });
    await act(async () => deletion.resolve(response));
    await flush();

    expect(host.querySelectorAll(".drinkWallTile")).toHaveLength(1);
    expect(host.querySelector(".drinkWallRemove")).toBeNull();
    expect(response.bodyUsed).toBe(true);
  });
});
