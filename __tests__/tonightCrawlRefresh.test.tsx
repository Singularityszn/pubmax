// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { useVibesSocial } from "@/app/tonight/useVibesSocial";
import { useVibesNights } from "@/app/tonight/useVibesNights";
import VibesNightRow from "@/app/tonight/VibesNightRow";
import { OPEN_TO_NEW_PEOPLE_CHANGED } from "@/lib/openToNewPeople";

vi.mock("@/lib/authedFetch", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/authedFetch")>(),
  authedActionFetch: (url: string, init: RequestInit) => fetch(url, init),
}));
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
it("keeps the current person's nights during a retry and drops them on account change", async () => {
  const pending: ((answer: Response) => void)[] = [];
  vi.stubGlobal("fetch", () => new Promise<Response>((resolve) => pending.push(resolve)));
  let read!: ReturnType<typeof useVibesNights>;
  function Reader({ id }: { id: string | null }) {
    read = useVibesNights(id, null, false, 0);
    return null;
  }
  container = document.createElement("div");
  root = createRoot(container);
  const show = (id: string | null) => act(async () => root?.render(createElement(Reader, { id })));
  const answer = (title: string) => act(async () => pending.shift()!(Response.json({ nights: [{ id: title, title }] })));
  await show("one");
  await answer("First");
  expect(read.status).toBe("ready");
  // Coming back to the open page reads again.
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  expect(read.refreshing).toBe(true);
  expect(read.nights[0]?.title).toBe("First");
  await answer("Updated");
  expect(read.refreshing).toBe(false);
  expect(read.status).toBe("ready");
  expect(read.nights[0]?.title).toBe("Updated");

  await act(async () => read.retry());
  await act(async () => pending.shift()!(new Response(null, { status: 503 })));
  expect(read.status).toBe("error");
  expect(read.nights[0]?.title).toBe("Updated");
  expect(read.refreshing).toBe(false);

  await act(async () => read.retry());
  await show("two");
  expect(read.nights).toEqual([]);
  expect(read.refreshing).toBe(false);
  await answer("Late reply from the first account");
  expect(read.nights).toEqual([]);
  await answer("Second");
  expect(read.nights[0]?.title).toBe("Second");
  await show(null);
  expect(read.nights).toEqual([]);
  await show("two");
  expect(read.nights).toEqual([]);
});
it("keeps previous group nights when only that read fails", async () => {
  let fail = false;
  vi.stubGlobal("fetch", async (url: string) => {
    if (url.startsWith("/api/vibes/nights?")) return Response.json({ nights: [{ id: fail ? "new" : "old", startsAt: "2026-12-10T16:00:00Z" }] });
    if (url.startsWith("/api/social/crews?")) return fail ? new Response(null, { status: 503 }) : Response.json({ items: [], nextCursor: null });
    if (url.startsWith("/api/notifications?")) return Response.json({ crewInvitations: [{ crewId: "group", invitationId: "invite" }] });
    return Response.json({ kind: "preview", canDecideInvitation: true, title: "Pub quiz", phase: "planning", nightArea: null, startsAt: crawl.startTime, joinRequestState: "none" });
  });
  let read!: ReturnType<typeof useVibesNights>;
  function Reader() { read = useVibesNights("one", "host", false, 0); return null; }
  container = document.createElement("div");
  root = createRoot(container);
  await act(async () => root?.render(createElement(Reader)));
  await act(async () => { await vi.dynamicImportSettled(); });
  expect(read.nights.map((night) => night.id)).toEqual(["old", "group"]);
  fail = true;
  await act(async () => read.retry());
  expect(read.crewError).toBe(true);
  expect(read.nights.map((night) => night.id)).toEqual(["new", "group"]);
});
it("keeps each reply locked until its own refresh finishes, even if that read fails", async () => {
  const pending: ((response: Response) => void)[] = [];
  const requests = vi.fn(() => new Promise<Response>((resolve) => pending.push(resolve)));
  vi.stubGlobal("fetch", requests);
  const answer = (body: unknown) => act(async () => pending.shift()!(Response.json(body)));
  let read!: ReturnType<typeof useVibesNights>;
  function List() {
    read = useVibesNights("one", null, false, 0);
    const { nights, completed, retry } = read;
    return nights.map((night) => createElement(VibesNightRow, {
      key: night.id, night, featured: true, past: false, now: 0, mates: new Set<string>(), completed, lastSuccess: read.lastSuccess(night), onChange: retry,
    }));
  }
  const invited = ["x", "y"].map((id) => ({
    id, title: id, status: "invited", startsAt: "2026-12-13T14:00:00Z", host: "",
    venueId: null, venueName: null, inviteToken: id, coverUrl: null, mates: [],
  }));
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root?.render(createElement(List)));
  await answer({ nights: invited });
  const cards = () => container!.querySelectorAll(".vibesNightCard");
  const buttons = (index: number) => [...cards()[index]!.querySelectorAll<HTMLButtonElement>(".vibesNightActions button")];
  await act(async () => buttons(0)[0]!.click());
  await answer({ ok: true });
  expect(cards()[0]?.querySelector(".vibesWho")?.textContent).toContain("Going");
  expect(buttons(0).map((b) => b.disabled)).toEqual([true, true]);
  await act(async () => buttons(1)[1]!.click());

  // X's refresh replaces Y's object before the server confirms Y's reply.
  const going = { ...invited[0], status: "going" };
  await answer({ nights: [going, invited[1]] });
  await answer({ ok: true });
  expect(cards()[1]?.querySelector(".vibesWho")?.textContent).toContain("Can’t go");
  expect(buttons(1).map((b) => b.disabled)).toEqual([true, true]);
  await act(async () => buttons(1).forEach((b) => b.click()));
  expect(requests).toHaveBeenCalledTimes(5);
  await act(async () => pending.shift()!(new Response(null, { status: 503 })));
  expect(read.status).toBe("error");
  expect(cards()).toHaveLength(2);
  expect(cards()[1]?.querySelector(".vibesWho")?.textContent).toContain("Can’t go");
  expect(buttons(1).map((b) => b.disabled)).toEqual([false, false]);
  await act(async () => read.retry());
  await answer({ nights: [going] });
  expect(cards()).toHaveLength(1);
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
