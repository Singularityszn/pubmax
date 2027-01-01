// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import PlanNightPresentation, { MysteryStopTitle, PlanMysteryControls } from "@/components/plan/PlanNightPresentation";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const id = "11111111-1111-4111-8111-111111111111";
let enabled: boolean;
let revision: number;
let canEdit: boolean;
let root: Root;
let container: HTMLDivElement;
let fetchMock: ReturnType<typeof vi.fn>;
const response = () => Response.json({ memberId: "member-a", canEdit, mysteryEnabled: enabled, routeRevision: revision });
const render = (node: ReactNode) => act(async () => root.render(node));
const buttons = (name: string) => [...container.querySelectorAll("button")].filter((node) => node.textContent?.trim() === name);
function button(name: string) { const found = buttons(name)[0]; if (!found) throw new Error(`Missing button: ${name}`); return found; }
const click = (name: string) => act(async () => button(name).click());

function Night({ ownerKey = "account-a:1", rev = 1 }: { ownerKey?: string; rev?: number }) {
  return <PlanNightPresentation planId={id} memberToken="test-capability" ownerKey={ownerKey} revision={rev}
    stops={["first", "second", "third"].map((venueId, position) => ({ venueId, position }))}>
    <PlanMysteryControls />
    <MysteryStopTitle venueId="first" name="First pub" position={0} />
    <MysteryStopTitle venueId="second" name="Second pub" position={1} />
    <MysteryStopTitle venueId="third" name="Third pub" position={2} />
  </PlanNightPresentation>;
}

beforeEach(() => {
  sessionStorage.clear();
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  enabled = true; revision = 1; canEdit = true;
  fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "PUT") enabled = JSON.parse(String(init.body)).mysteryEnabled;
    return response();
  });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.useRealTimers(); });

it("reveals stops and the full route without changing the Plan or recording arrivals", async () => {
  await render(<Night />);
  expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ cache: "no-store" });
  expect(new Headers(fetchMock.mock.calls[0]?.[1]?.headers).get("authorization")).toBe("Bearer test-capability");
  expect(buttons("Open stop 3")).toHaveLength(0);
  expect(container.textContent).not.toContain("Third pub");
  await click("Open stop 2");
  expect(container.textContent).toContain("Second pub");
  expect(buttons("Open stop 3")).toHaveLength(1);
  expect(container.textContent).not.toContain("Third pub");
  await click("Show full route");
  expect(container.textContent).toContain("Third pub");
  expect(fetchMock.mock.calls.every(([, options]) => !options?.method)).toBe(true);
  expect(Object.keys(sessionStorage).some((key) => key.startsWith("pubmax.surface."))).toBe(false);
});

it("withholds future names until the current member's setting has loaded", async () => {
  const next = Promise.withResolvers<Response>();
  fetchMock.mockReturnValueOnce(next.promise);
  await render(<Night />);
  expect(container.textContent).toContain("First pub");
  expect(container.textContent).not.toContain("Second pub");
  expect(buttons("Open stop 2")).toHaveLength(0);
  enabled = false;
  await act(async () => next.resolve(response()));
  expect(container.textContent).toContain("Second pub");
});

it("requires a deliberate reveal if settings fail, and keeps that choice local to the seat", async () => {
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await render(<Night />);
  expect(container.textContent).not.toContain("Second pub");
  await click("Show full route");
  expect(container.textContent).toContain("Third pub");
  await render(<Night ownerKey="guest-b:2" />);
  expect(container.textContent).not.toContain("Second pub");
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await click("Show stops");
  expect(container.textContent).not.toContain("Second pub");
  await click("Open stop 2");
  expect(container.textContent).not.toContain("Third pub");
});
