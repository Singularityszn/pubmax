// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import SaveToListControl from "@/components/savedpubs/SaveToListControl";

// An in-place account switch leaves the save-to-list control mounted with its
// picker open. It must not keep showing the previous account's pressed chips,
// and it must read the new account's membership once that account's handle has
// been read. Until then, or if that read never lands, it writes nothing and
// holds its chips, offering to read the account again after a short wait.
// The inspector also reuses the control from pub to pub, so a pub it returns to
// is read from the server again before a chip can be pressed.

const authedFetch = vi.hoisted(() => vi.fn());
const authedActionFetch = vi.hoisted(() => vi.fn());
type Session = {
  user: { id: string } | null;
  loading: boolean;
  identityResolved: boolean;
  handle: string | null;
  retryIdentity: () => void;
};
const session = vi.hoisted(() => ({}) as Session);
vi.mock("@/lib/authedFetch", () => ({ authedFetch, authedActionFetch }));
vi.mock("@/components/auth/authContext", () => ({ useAuth: () => session }));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

const row = (listType: string) => ({
  venueId: "venue-1",
  venueName: "The Lamb",
  venueMapUrl: "/map?sel=venue-1",
  listType,
  savedAt: "2026-10-06T10:00:00.000Z",
});

// The ranking card is fetched after a check-in. These tests are about the account, not the wait.
beforeAll(() => import("@/components/pubs/RankAfterVisitCard"));

beforeEach(() => {
  window.localStorage.clear();
  authedFetch.mockReset();
  authedActionFetch.mockReset();
  Object.assign(session, {
    user: { id: "user-1" },
    loading: false,
    identityResolved: true,
    handle: "mia",
    retryIdentity: vi.fn(),
  } satisfies Session);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

function chip(name: string): HTMLButtonElement {
  return [...container.querySelectorAll<HTMLButtonElement>("button.saveToListChip")].find(
    (candidate) => candidate.textContent?.trim() === name,
  )!;
}

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

describe("SaveToListControl nearby check-in mutations", () => {
  let priorLocation: PropertyDescriptor | undefined;
  let deliver: PositionCallback;
  let refuse: PositionErrorCallback;
  const fix = {
    coords: { latitude: 51.5, longitude: -0.1, accuracy: 20 },
    timestamp: Date.now(),
  } as GeolocationPosition;
  const json = (body: unknown) => new Response(JSON.stringify(body));

  beforeEach(() => {
    priorLocation = Object.getOwnPropertyDescriptor(navigator, "geolocation");
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: {
        getCurrentPosition(success: PositionCallback, error: PositionErrorCallback) {
          deliver = success;
          refuse = error;
        },
      },
    });
    authedFetch.mockImplementation(async (input: string) => json(
      input.includes("lists=1") ? { lists: [] } : { saved: [] },
    ));
  });

  afterEach(() => {
    if (priorLocation) Object.defineProperty(navigator, "geolocation", priorLocation);
    else Reflect.deleteProperty(navigator, "geolocation");
  });

  async function show(venueId = "venue-1") {
    await act(async () => {
      root.render(createElement(SaveToListControl, { venueId, venueName: "The Lamb" }));
    });
    const toggle = container.querySelector<HTMLButtonElement>("button.saveToListToggle");
    if (toggle) await act(async () => { toggle.click(); });
  }

  async function close() {
    await act(async () => {
      container.querySelector<HTMLButtonElement>("button.saveToListClose")!.click();
    });
  }

  it("keeps confirmed Been membership when an older refresh answers after a check-in", async () => {
    const refresh = deferred<Response>();
    const checkIn = deferred<Response>();
    let reads = 0;
    let saved = false;
    authedFetch.mockImplementation(async (input: string, init?: RequestInit) => {
      if (input.includes("lists=1")) return json({ lists: [] });
      if (init?.method === "POST") {
        saved = !saved;
        return json({ saved: saved ? [row("Been here")] : [] });
      }
      reads += 1;
      return reads === 2 ? refresh.promise : json({ saved: [] });
    });
    authedActionFetch.mockImplementation(() => checkIn.promise);
    await show();
    await close();
    await show();
    expect(reads).toBe(2);
    await act(async () => {
      const input = container.querySelector<HTMLInputElement>("input[aria-label='New list name']")!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Friday route");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(container.querySelector<HTMLButtonElement>("button.saveToListCreate")!.disabled).toBe(false);

    await act(async () => { chip("Check in nearby").click(); });
    expect(chip("Been here").disabled).toBe(true);
    expect(chip("Date Night").disabled).toBe(true);
    expect(container.querySelector<HTMLButtonElement>("button.saveToListCreate")!.disabled).toBe(true);
    await act(async () => { deliver(fix); });
    await act(async () => {
      chip("Been here").click();
      chip("Date Night").click();
    });
    expect(saved).toBe(false);
    await act(async () => {
      saved = true;
      checkIn.resolve(json({ checkedIn: true }));
    });
    expect(chip("Been here").getAttribute("aria-pressed")).toBe("true");

    await act(async () => { refresh.resolve(json({ saved: [] })); });
    expect(chip("Been here").getAttribute("aria-pressed")).toBe("true");
    expect(chip("Date Night").getAttribute("aria-pressed")).toBe("false");
    expect(chip("Been here").disabled).toBe(false);
    await act(async () => { chip("Been here").click(); });
    expect(saved).toBe(false);
    expect(chip("Been here").getAttribute("aria-pressed")).toBe("false");
  });

  it.each([200, 503])("keeps a submitted check-in locked across close and reopen until HTTP %s settles", async (status) => {
    const refresh = deferred<Response>();
    const checkIn = deferred<Response>();
    let reads = 0;
    let saved = false;
    authedFetch.mockImplementation(async (input: string, init?: RequestInit) => {
      if (input.includes("lists=1")) return json({ lists: [] });
      if (init?.method === "POST") {
        saved = !saved;
        return json({ saved: saved ? [row("Been here")] : [] });
      }
      reads += 1;
      return reads === 2 ? refresh.promise : json({ saved: saved ? [row("Been here")] : [] });
    });
    authedActionFetch.mockImplementation(() => checkIn.promise);
    await show();
    await close();
    await show();
    expect(reads).toBe(2);
    await act(async () => { chip("Check in nearby").click(); });
    await act(async () => { deliver(fix); });
    expect(authedActionFetch).toHaveBeenCalledTimes(1);

    await close();
    await show();
    expect(chip("Been here").disabled).toBe(true);
    expect(chip("Date Night").disabled).toBe(true);
    expect(chip("Check in nearby").disabled).toBe(true);
    await act(async () => {
      chip("Been here").click();
      chip("Date Night").click();
    });
    expect(saved).toBe(false);
    await act(async () => {
      saved = status === 200;
      checkIn.resolve(new Response(JSON.stringify({ checkedIn: saved }), { status }));
    });
    await act(async () => { refresh.resolve(json({ saved: [] })); });
    expect(chip("Been here").getAttribute("aria-pressed")).toBe(String(status === 200));
    expect(chip("Been here").disabled).toBe(false);
    expect(chip("Date Night").disabled).toBe(false);
    expect(chip("Check in nearby").disabled).toBe(false);
    await act(async () => { chip("Been here").click(); });
    expect(saved).toBe(status !== 200);
    expect(chip("Been here").getAttribute("aria-pressed")).toBe(String(saved));
  });

  it.each(["account", "venue"])("reconciles the current %s after a superseded check-in", async (change) => {
    const checkIn = deferred<Response>();
    let saved = false;
    authedActionFetch.mockImplementation(() => checkIn.promise);
    authedFetch.mockImplementation(async (input: string) => json(
      input.includes("lists=1") ? { lists: [] } : { saved: saved && input.includes("handle=mia") ? [row("Been here")] : [] },
    ));
    await show();
    await act(async () => { chip("Check in nearby").click(); });
    await act(async () => { deliver(fix); });
    if (change === "account") Object.assign(session, { user: { id: "user-2" }, handle: "zed" });
    await show(change === "venue" ? "venue-2" : "venue-1");
    expect(chip("Been here").disabled).toBe(true);
    await act(async () => {
      saved = true;
      checkIn.resolve(json({ checkedIn: true }));
    });
    expect(chip("Been here").getAttribute("aria-pressed")).toBe("false");
    expect(chip("Been here").disabled).toBe(false);
  });

  it.each(["account", "venue"])("waits for a fresh membership read after returning to the submitting %s", async (change) => {
    const checkIn = deferred<Response>();
    const membership = deferred<Response>();
    let submitted = false;
    let saved = false;
    authedActionFetch.mockImplementation(() => { submitted = true; return checkIn.promise; });
    authedFetch.mockImplementation(async (input: string, init?: RequestInit) => {
      if (input.includes("lists=1")) return json({ lists: [] });
      if (init?.method === "POST") {
        saved = !saved;
        return json({ saved: saved ? [row("Been here")] : [] });
      }
      return submitted ? membership.promise : json({ saved: [] });
    });
    await show();
    await act(async () => { chip("Check in nearby").click(); });
    await act(async () => { deliver(fix); });
    if (change === "account") Object.assign(session, { user: { id: "user-2" }, handle: "zed" });
    await show(change === "venue" ? "venue-2" : "venue-1");
    if (change === "account") Object.assign(session, { user: { id: "user-1" }, handle: "mia" });
    await show();
    expect(chip("Been here").disabled).toBe(true);
    await act(async () => {
      saved = true;
      checkIn.resolve(json({ checkedIn: true }));
    });
    expect(chip("Been here").disabled).toBe(true);
    await act(async () => { membership.resolve(json({ saved: [row("Been here")] })); });
    expect(chip("Been here").getAttribute("aria-pressed")).toBe("true");
    expect(chip("Been here").disabled).toBe(false);
    await act(async () => { chip("Been here").click(); });
    expect(saved).toBe(false);
  });

  it.each(["http", "network", "body", "unconfirmed"])("reconciles persisted membership after a failed %s response", async (failure) => {
    const membership = deferred<Response>();
    let submitted = false;
    let saved = false;
    authedFetch.mockImplementation(async (input: string, init?: RequestInit) => {
      if (input.includes("lists=1")) return json({ lists: [] });
      if (init?.method === "POST") {
        saved = !saved;
        return json({ saved: saved ? [row("Been here")] : [] });
      }
      return submitted ? membership.promise : json({ saved: [] });
    });
    authedActionFetch.mockImplementation(async () => {
      submitted = true;
      saved = true;
      if (failure === "network") throw new Error("Connection lost");
      if (failure === "body") return new Response("invalid JSON");
      if (failure === "unconfirmed") return json({ checkedIn: false });
      return new Response(JSON.stringify({ error: "Save unavailable" }), { status: 503 });
    });
    await show();
    await act(async () => { chip("Check in nearby").click(); });
    await act(async () => { deliver(fix); });
    expect(chip("Been here").disabled).toBe(true);
    expect(chip("Date Night").disabled).toBe(true);
    await act(async () => { membership.resolve(json({ saved: [row("Been here")] })); });
    expect(chip("Been here").getAttribute("aria-pressed")).toBe("true");
    expect(chip("Been here").disabled).toBe(false);
    await act(async () => { chip("Been here").click(); });
    expect(saved).toBe(false);
  });

  it("opens a private comparison for the pub after a confirmed nearby visit", async () => {
    const subject = { venueId: "venue-1", venueName: "QA Test Pub", listedPrice: null };
    const other = { venueId: "fake-qa-pub", venueName: "QA Other Pub", listedPrice: null,
      band: "loved", place: 1, score: 10 };
    authedFetch.mockImplementation(async (url: string) =>
      url.includes("/api/social/rankings") ? json({ subject, entries: [other] }) : json({ lists: [], saved: [] }));
    authedActionFetch.mockResolvedValue(json({ checkedIn: true }));

    await show();
    await act(async () => { chip("Check in nearby").click(); });
    expect(container.querySelector(".rankAfterVisit")).toBeNull();
    await act(async () => { deliver(fix); });
    const band = container.querySelector<HTMLButtonElement>(".rankAfterVisit button[data-band=loved]");
    expect(band).not.toBeNull();
    await act(async () => { band!.click(); });
    expect(container.querySelector(".rankAfterVisit__pair")?.textContent).toContain(other.venueName);
    expect(container.querySelector<HTMLInputElement>(".rankAfterVisit input")?.checked).toBe(false);
  });

  it("releases pending membership after a location error or a closed picker", async () => {
    authedActionFetch.mockImplementation(async () => json({ checkedIn: true }));
    await show();
    await act(async () => { chip("Check in nearby").click(); });
    await act(async () => { refuse({ message: "Location refused" } as GeolocationPositionError); });
    expect(chip("Been here").disabled).toBe(false);
    expect(chip("Been here").getAttribute("aria-pressed")).toBe("false");

    await act(async () => { chip("Check in nearby").click(); });
    const oldFix = deliver;
    await close();
    await show();
    expect(chip("Been here").disabled).toBe(false);
    await act(async () => { oldFix(fix); });
    expect(authedActionFetch).not.toHaveBeenCalled();
    await act(async () => { chip("Check in nearby").click(); });
    await act(async () => { deliver(fix); });
    expect(chip("Been here").getAttribute("aria-pressed")).toBe("true");
  });
});

describe("SaveToListControl across an account change", () => {
  it("requests location only after a press and discards a fix from the previous account", async () => {
    const prior = Object.getOwnPropertyDescriptor(navigator, "geolocation");
    let deliver: PositionCallback = () => {};
    const locate = vi.fn((success: PositionCallback) => { deliver = success; });
    Object.defineProperty(navigator, "geolocation", { configurable: true, value: { getCurrentPosition: locate } });
    authedFetch.mockImplementation(async (input: string) => new Response(JSON.stringify(
      input.includes("lists=1") ? { lists: [] } : { saved: [] },
    )));
    authedActionFetch.mockImplementation(async () => new Response(JSON.stringify({ checkedIn: true })));
    const render = () => root.render(createElement(SaveToListControl, { venueId: "venue-1", venueName: "The Lamb", open: true }));
    const fix = { coords: { latitude: 51.5, longitude: -0.1, accuracy: 20 }, timestamp: Date.now() } as GeolocationPosition;
    try {
      await act(async () => { render(); });
      expect(locate).not.toHaveBeenCalled();
      await act(async () => { chip("Check in nearby").click(); });
      expect(locate).toHaveBeenCalledTimes(1);
      const oldFix = deliver;
      Object.assign(session, { user: { id: "user-2" }, handle: "zed" });
      await act(async () => { render(); });
      await act(async () => { oldFix(fix); });
      expect(authedActionFetch).not.toHaveBeenCalled();
      await act(async () => { chip("Check in nearby").click(); });
      await act(async () => { deliver(fix); });
      const [, options] = authedActionFetch.mock.calls[0]!;
      expect(JSON.parse(options.body)).toMatchObject({ handle: "zed", venueId: "venue-1", action: "nearbyCheckIn" });
      expect(chip("Been here").getAttribute("aria-pressed")).toBe("true");
    } finally {
      if (prior) Object.defineProperty(navigator, "geolocation", prior);
      else Reflect.deleteProperty(navigator, "geolocation");
    }
  });

  it("drops the previous account's pressed chips and reads the next account's membership", async () => {
    const reads: string[] = [];
    authedFetch.mockImplementation(async (input: string) => {
      if (input.includes("lists=1")) return new Response(JSON.stringify({ lists: [] }), { status: 200 });
      reads.push(input);
      return new Response(
        JSON.stringify({ saved: input.includes("handle=mia") ? [row("Date Night")] : [] }),
        { status: 200 },
      );
    });

    await act(async () => {
      root.render(createElement(SaveToListControl, { venueId: "venue-1", venueName: "The Lamb" }));
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>("button.saveToListToggle")!.click();
    });
    await settle();
    await settle();
    expect(chip("Date Night").getAttribute("aria-pressed")).toBe("true");

    // Another account signs in on this device and the picker is still open.
    // The switch publishes the new user first; its own handle is read after.
    Object.assign(session, { user: { id: "user-2" }, identityResolved: false, handle: null });
    await act(async () => {
      root.render(createElement(SaveToListControl, { venueId: "venue-1", venueName: "The Lamb" }));
    });
    await settle();
    expect(chip("Date Night").getAttribute("aria-pressed")).toBe("false");

    Object.assign(session, { identityResolved: true, handle: "zed" });
    await act(async () => {
      root.render(createElement(SaveToListControl, { venueId: "venue-1", venueName: "The Lamb" }));
    });
    await settle();
    await settle();

    expect(reads.some((url) => url.includes("handle=zed"))).toBe(true);
    expect(chip("Date Night").getAttribute("aria-pressed")).toBe("false");
    expect(chip("Date Night").disabled).toBe(false);
  });
});

describe("SaveToListControl while the account's handle is unknown", () => {
  it("holds every write and offers to read the account again", async () => {
    vi.useFakeTimers();
    try {
      window.localStorage.setItem("pubmax_handle", "mia");
      Object.assign(session, { identityResolved: false, handle: null });

      await act(async () => {
        root.render(createElement(SaveToListControl, { venueId: "venue-1", venueName: "The Lamb" }));
      });
      await act(async () => {
        container.querySelector<HTMLButtonElement>("button.saveToListToggle")!.click();
      });
      expect(chip("Date Night").disabled).toBe(true);
      expect(container.querySelector(".saveToListToast")?.textContent).toBe("Checking your account.");

      await act(async () => {
        chip("Date Night").click();
      });
      expect(window.localStorage.getItem("pubmax:savedPubs:v1")).toBeNull();
      expect(authedFetch).not.toHaveBeenCalled();
      expect(authedActionFetch).not.toHaveBeenCalled();

      await act(async () => {
        vi.advanceTimersByTime(4_000);
      });
      const retry = container.querySelector<HTMLButtonElement>("button.saveToListRetry")!;
      await act(async () => {
        retry.click();
      });
      expect(session.retryIdentity).toHaveBeenCalledTimes(1);
      expect(chip("Date Night").disabled).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("SaveToListControl across a venue change", () => {
  it("waits for the server again when the inspector returns to a pub", async () => {
    window.localStorage.setItem(
      "pubmax:savedPubs:v1",
      JSON.stringify([{ venueId: "venue-1", listType: "Date Night", savedAt: "2026-10-06T10:00:00.000Z" }]),
    );
    const held: Array<() => void> = [];
    let membershipReads = 0;
    authedFetch.mockImplementation(async (input: string) => {
      if (input.includes("lists=1")) return new Response(JSON.stringify({ lists: [] }), { status: 200 });
      membershipReads += 1;
      const answer = () => new Response(JSON.stringify({ saved: [] }), { status: 200 });
      if (membershipReads === 1) return answer();
      return new Promise<Response>((resolve) => held.push(() => resolve(answer())));
    });
    const show = (venueId: string) =>
      act(async () => {
        root.render(createElement(SaveToListControl, { venueId, venueName: "The Lamb" }));
      });

    await show("venue-1");
    await act(async () => {
      container.querySelector<HTMLButtonElement>("button.saveToListToggle")!.click();
    });
    await settle();
    await settle();
    expect(chip("Date Night").getAttribute("aria-pressed")).toBe("false");
    expect(chip("Date Night").disabled).toBe(false);

    // Another pub, then back before that pub's read has answered.
    await show("venue-2");
    await settle();
    await show("venue-1");
    await settle();
    expect(chip("Date Night").disabled).toBe(true);

    await act(async () => {
      for (const release of held) release();
    });
    await settle();
    await settle();
    expect(chip("Date Night").getAttribute("aria-pressed")).toBe("false");
    expect(chip("Date Night").disabled).toBe(false);
  });
});
