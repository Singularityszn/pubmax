// @vitest-environment jsdom

import { act, Component, useState, type ComponentType, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { createNearPriceEvidencePanel } from "@/components/nearme/NearPriceEvidencePanel";
import * as missionRequests from "@/lib/authedFetch";
import type { NearMeCard } from "@/lib/nearMeAnswer";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const auth = vi.hoisted(() => ({ identityResolved: true, user: { id: "owner-one" } as { id: string } | null }));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => auth }));
beforeEach(() => { auth.identityResolved = true; auth.user = { id: "owner-one" }; });

type MissionProps = { cards: readonly NearMeCard[]; enabled: boolean };
type MissionModule = { default: ComponentType<MissionProps> };
const cards = [{ id: "pub-one", name: "The First Pub", borough: "Camden", lat: 51.52, lng: -0.13, cheapestPrice: 5 }] as const satisfies readonly NearMeCard[];
const laterCards = [{ id: "pub-two", name: "The Second Pub", borough: "Westminster", lat: 51.52, lng: -0.13, cheapestPrice: 6 }] as const satisfies readonly NearMeCard[];
let root: Root | undefined;
let host: HTMLDivElement | undefined;

class PageBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <p>Whole page failed</p> : this.props.children; }
}

async function settle() {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
  vi.restoreAllMocks();
});

it("contains a rejected chunk and requests fresh code on retry while keeping the Pint answer", async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  function Mission(props: MissionProps) { return <p>Price check for {props.cards[0]?.name}</p>; }
  const load = vi.fn<() => Promise<MissionModule>>()
    .mockRejectedValueOnce(new Error("ChunkLoadError"))
    .mockResolvedValue({ default: Mission });
  const Panel = createNearPriceEvidencePanel(load);
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
  await act(async () => root!.render(<PageBoundary><h1>Primary Pint answer</h1><Panel cards={cards} enabled /></PageBoundary>));
  await settle();

  expect(host.querySelector("h1")?.textContent).toBe("Primary Pint answer");
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Price check could not load.");
  const retry = host.querySelector<HTMLButtonElement>("button")!;
  expect(retry.textContent).toBe("Try again");
  expect(retry.type).toBe("button");
  await act(async () => root!.render(<PageBoundary><h1>Primary Pint answer</h1><Panel cards={laterCards} enabled /></PageBoundary>));
  retry.focus();
  expect(document.activeElement).toBe(retry);
  act(() => retry.click());
  await settle();

  expect(load).toHaveBeenCalledTimes(2);
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(host.textContent).toContain("Price check for The Second Pub");
  expect(host.textContent).not.toContain("Price check for The First Pub");
  expect(host.querySelector("h1")?.textContent).toBe("Primary Pint answer");
});

it("preserves a loaded receipt draft and focus through an ordinary prop update", async () => {
  const submitted = vi.fn();
  function Mission(props: MissionProps) {
    const [note, setNote] = useState("");
    return <form onSubmit={(event) => { event.preventDefault(); submitted(props.cards[0]?.id, note); }}>
      <input aria-label="Receipt note" value={note} onChange={(event) => setNote(event.target.value)} />
      <button type="button" onClick={() => setNote("Held receipt draft")}>Add receipt draft</button>
      <button type="submit">Submit receipt</button>
    </form>;
  }
  const Panel = createNearPriceEvidencePanel(() => Promise.resolve({ default: Mission }));
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
  await act(async () => root!.render(<Panel cards={cards} enabled />));
  await settle();
  act(() => host!.querySelector<HTMLButtonElement>('button[type="button"]')!.click());
  const input = host.querySelector<HTMLInputElement>("input")!;
  input.focus();
  await act(async () => root!.render(<Panel cards={[{ ...cards[0], cheapestPrice: 5.5 }]} enabled />));

  expect(host.querySelector("input")).toBe(input);
  expect(document.activeElement).toBe(input);
  expect(input.value).toBe("Held receipt draft");
  act(() => host!.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(submitted).toHaveBeenCalledWith("pub-one", "Held receipt draft");
});

it("hides a held mission immediately on sign-out and resets a loaded receipt for another owner", async () => {
  function Mission() { const [draft, setDraft] = useState(""); return <button onClick={() => setDraft("Private draft")}>{draft || "New receipt"}</button>; }
  let resolve!: (module: MissionModule) => void;
  const Panel = createNearPriceEvidencePanel(() => new Promise<MissionModule>((done) => { resolve = done; }));
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
  await act(async () => root!.render(<Panel cards={cards} enabled />));
  auth.user = null;
  await act(async () => root!.render(<Panel cards={cards} enabled />));
  expect(host.textContent).toBe("");
  await act(async () => resolve({ default: Mission }));
  expect(host.textContent).toBe("");
  auth.user = { id: "owner-one" };
  await act(async () => root!.render(<Panel cards={cards} enabled />));
  act(() => host!.querySelector<HTMLButtonElement>("button")!.click());
  expect(host.querySelector("button")?.textContent).toBe("Private draft");
  auth.user = { id: "owner-two" };
  await act(async () => root!.render(<Panel cards={laterCards} enabled />));
  expect(host.querySelector("button")?.textContent).toBe("New receipt");
  expect(host.textContent).not.toContain("Private draft");
});

async function retryWithPendingMissionRead() {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  sessionStorage.clear();
  localStorage.clear();
  const missionModule = await import("@/components/nearme/NearPriceEvidenceMission");
  let resolveRead!: (response: Response) => void;
  let rejectRead!: (error: Error) => void;
  const request = vi.spyOn(missionRequests, "authedActionFetch")
    .mockImplementation(() => new Promise<Response>((resolve, reject) => { resolveRead = resolve; rejectRead = reject; }));
  let resolveImport!: (module: MissionModule) => void;
  const load = vi.fn<() => Promise<MissionModule>>()
    .mockRejectedValueOnce(new Error("ChunkLoadError"))
    .mockImplementation(() => new Promise<MissionModule>((resolve) => { resolveImport = resolve; }));
  const Panel = createNearPriceEvidencePanel(load);
  let failRender = false;
  function Mission(props: MissionProps) {
    if (failRender) throw new Error("Mission render failed");
    return <missionModule.default {...props} />;
  }
  const view = (currentCards: readonly NearMeCard[] = cards, enabled = true) => <>
    <h1>Primary Pint answer</h1>
    <button type="button" id="outside">Change area</button>
    <Panel cards={currentCards} enabled={enabled} />
  </>;
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
  await act(async () => root!.render(view()));
  await settle();
  const retry = host.querySelector<HTMLButtonElement>('[role="alert"] button')!;
  retry.focus();
  act(() => retry.click());
  await settle();
  expect(load).toHaveBeenCalledTimes(2);
  expect(document.activeElement?.textContent).toBe("Price check");
  await act(async () => resolveImport({ default: Mission }));
  await settle();
  expect(request).toHaveBeenCalledTimes(1);
  expect(host.querySelector('[role="status"]')).toBeNull();
  expect(host.querySelector(".pemSlot")).toBeNull();
  expect(document.activeElement?.textContent).toBe("Price check");
  return {
    view,
    request,
    succeed: () => resolveRead(Response.json({ status: "ready", mission: { venueId: "pub-one", reason: "missing" } })),
    fail: () => rejectRead(new Error("Mission read failed")),
    failRender: () => { failRender = true; },
  };
}

it("retains the named retry position when real mission controls arrive after their data read", async () => {
  const pending = await retryWithPendingMissionRead();
  const anchor = document.activeElement;
  await act(async () => pending.succeed());
  await settle();
  const log = host!.querySelector<HTMLButtonElement>(".pemOpen")!;
  expect(log?.textContent).toBe("Log it");
  expect(document.activeElement).toBe(anchor);
  expect(document.activeElement).not.toBe(document.body);
  expect(document.activeElement?.textContent).toBe("Price check");
  const skip = host!.querySelector<HTMLButtonElement>(".pemSkip")!;
  skip.focus();
  await act(async () => root!.render(pending.view([{ ...cards[0], cheapestPrice: 5.5 }])));
  expect(host!.querySelector(".pemSkip")).toBe(skip);
  expect(document.activeElement).toBe(skip);
  pending.failRender();
  await act(async () => root!.render(pending.view()));
  await settle();
  expect(document.activeElement).toBe(host!.querySelector('[role="alert"] button'));
  expect(document.activeElement?.textContent).toBe("Try again");
  expect(host!.querySelector("h1")?.textContent).toBe("Primary Pint answer");
});
