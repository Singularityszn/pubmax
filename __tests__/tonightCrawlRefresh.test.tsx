// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { useVibesSocial } from "@/app/tonight/useVibesSocial";
import { OPEN_TO_NEW_PEOPLE_CHANGED } from "@/lib/openToNewPeople";

vi.mock("@/lib/authedFetch", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/authedFetch")>(),
  authedActionFetch: (url: string, init: RequestInit) => fetch(url, init),
}));
vi.mock("@/app/tonight/useVibesNights", () => ({ vibesRead: () => Promise.resolve(null) }));
const crawl = {
  crewId: "50000000-0000-4000-8000-000000000001", title: "A night out", hostHandle: "host",
  capacity: 4, memberCount: 1, meetingVenueId: "venue-pub", meetingVenueName: "The Pub",
  description: "A night out", startTime: "2026-12-10T19:00:00Z", tags: [], newFacesWelcome: true,
};
let root: Root | undefined;
let container: HTMLDivElement | undefined;
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  vi.unstubAllGlobals();
});
it("clears newcomer framing and rejects an older response after preference changes", async () => {
  const requests: { signal: AbortSignal; resolve: (response: Response) => void }[] = [];
  vi.stubGlobal("fetch", vi.fn((_url: string, init: RequestInit) => new Promise<Response>((resolve) => {
    requests.push({ signal: init.signal as AbortSignal, resolve });
  })));
  let read: ReturnType<typeof useVibesSocial> | undefined;
  function Reader() { read = useVibesSocial(null); return null; }
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root?.render(createElement(Reader)));
  const answer = (welcome: boolean) => Response.json({ status: "ready", crawls: [{ ...crawl, newFacesWelcome: welcome }] });
  await act(async () => requests[0]?.resolve(answer(true)));
  expect(read?.social?.crawls[0]?.newFacesWelcome).toBe(true);
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(requests).toHaveLength(1);
  expect(read?.social?.crawls[0]?.newFacesWelcome).toBe(true);
  await act(async () => window.dispatchEvent(new Event(OPEN_TO_NEW_PEOPLE_CHANGED)));
  expect(read?.social).toBeNull();
  expect(requests[0]?.signal.aborted).toBe(true);
  await act(async () => window.dispatchEvent(new Event(OPEN_TO_NEW_PEOPLE_CHANGED)));
  expect(requests[1]?.signal.aborted).toBe(true);
  await act(async () => requests[2]?.resolve(answer(false)));
  expect(read?.social?.crawls[0]?.newFacesWelcome).toBe(false);
  await act(async () => requests[1]?.resolve(answer(true)));
  expect(read?.social?.crawls[0]?.newFacesWelcome).toBe(false);
});
