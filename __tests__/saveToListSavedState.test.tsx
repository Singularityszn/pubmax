// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const viewer = vi.hoisted(() => ({ signedIn: true, push: vi.fn() }));
vi.mock("@/lib/planSignIn", async (original) => ({ ...await original<typeof import("@/lib/planSignIn")>(), openPlanSignIn: viewer.push }));

import SaveToListControl from "@/components/savedpubs/SaveToListControl";
import { BEEN_HERE_LIST, subscribeBeenHere } from "@/lib/beenHere";
import { getSaved, subscribeSavedPubs } from "@/lib/savedPubs";

// A list chip is a switch: the first press saves, the second removes. It used
// to look the same both ways and the removal said nothing, so a person who
// pressed "Want to Visit" twice lost the save without being told.

const authedFetch = vi.hoisted(() => vi.fn());
const authedActionFetch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/authedFetch", () => ({ authedFetch, authedActionFetch }));
// A settled account supplies its canonical handle.
vi.mock("@/components/auth/authContext", () => ({
  useAuth: () => ({ user: viewer.signedIn ? { id: "new-account" } : null, providerAuthState: "signed-out", loading: false, identityResolved: true, handle: localStorage.getItem("pubmax_handle") }),
}));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  viewer.signedIn = true;
  viewer.push.mockClear();
  window.localStorage.clear();
  authedFetch.mockReset();
  authedActionFetch.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
});

async function open(): Promise<void> {
  await act(async () => {
    root.render(createElement(SaveToListControl, { venueId: "venue-1", venueName: "The Lamb" }));
  });
  await act(async () => {
    container.querySelector<HTMLButtonElement>("button.saveToListToggle")!.click();
  });
}

function chip(name: string): HTMLButtonElement {
  const match = [...container.querySelectorAll<HTMLButtonElement>("button.saveToListChip")].find(
    (candidate) => candidate.textContent?.trim() === name,
  );
  if (!match) throw new Error(`no chip "${name}"`);
  return match;
}

describe("SaveToListControl chips", () => {
  it("lets a guest choose a list and asks for sign-in at the save press", async () => {
    viewer.signedIn = false;
    await open();
    expect(viewer.push).not.toHaveBeenCalled();
    await act(async () => { chip("Want to Visit").click(); });
    expect(viewer.push).toHaveBeenCalledWith(expect.stringContaining("/login?from="));
    expect(getSaved()).toEqual([]);
    expect(authedActionFetch).not.toHaveBeenCalled();
  });
  it.each(["", "mia"])("keeps uncommitted Been here changes on the device for handle %j", async (handle) => {
    if (handle) window.localStorage.setItem("pubmax_handle", handle);
    authedFetch.mockImplementation(async (_input: string, init?: { method?: string }) =>
      init?.method === "POST"
        ? new Response(null, { status: 503 })
        : new Response(JSON.stringify({ lists: [], saved: [] }), { status: 200 }),
    );
    await open();
    const accountChanges = vi.fn();
    const observed: string[][] = [];
    const unsubscribeAccount = subscribeBeenHere(accountChanges);
    const unsubscribeDevice = subscribeSavedPubs(() => {
      observed.push(getSaved().filter((row) => row.listType === BEEN_HERE_LIST).map((row) => row.venueId));
    });
    try {
      expect(chip(BEEN_HERE_LIST).disabled).toBe(false);
      await act(async () => { chip(BEEN_HERE_LIST).click(); });
      expect(observed).toEqual([["venue-1"]]);
      expect(accountChanges).not.toHaveBeenCalled();
      if (!handle) {
        expect(chip(BEEN_HERE_LIST).getAttribute("aria-pressed")).toBe("true");
        await act(async () => { chip(BEEN_HERE_LIST).click(); });
        expect(observed).toEqual([["venue-1"], []]);
        expect(chip(BEEN_HERE_LIST).getAttribute("aria-pressed")).toBe("false");
        expect(accountChanges).not.toHaveBeenCalled();
      }
    } finally {
      unsubscribeAccount();
      unsubscribeDevice();
    }
  });

  it("shows the saved state, announces it, and says so when a second press removes the save", async () => {
    await open();
    expect(chip("Want to Visit").getAttribute("aria-pressed")).toBe("false");

    await act(async () => {
      chip("Want to Visit").click();
    });
    expect(chip("Want to Visit").getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelector(".saveToList > .saveToListToast")?.textContent).toBe('Saved to "Want to Visit" on this device');
    // A neighbouring chip is untouched.
    expect(chip("Date Night").getAttribute("aria-pressed")).toBe("false");

    await act(async () => {
      chip("Want to Visit").click();
    });
    expect(chip("Want to Visit").getAttribute("aria-pressed")).toBe("false");
    expect(container.querySelector(".saveToList > .saveToListToast")?.textContent).toBe(
      'Removed from "Want to Visit"',
    );
  });

  it("keeps each new receipt visible for its full two seconds", async () => {
    vi.useFakeTimers();
    await open();
    await act(async () => { chip("Want to Visit").click(); });
    await act(async () => { vi.advanceTimersByTime(1000); });
    await act(async () => { chip("Date Night").click(); });
    const receipt = 'Saved to "Date Night" on this device';
    expect(container.querySelector(".saveToList > .saveToListToast")?.textContent).toBe(receipt);
    await act(async () => { vi.advanceTimersByTime(1999); });
    expect(container.querySelector(".saveToList > .saveToListToast")?.textContent).toBe(receipt);
    await act(async () => { vi.advanceTimersByTime(1); });
    expect(container.querySelector(".saveToList > .saveToListToast")).toBeNull();
  });

  it("cancels the receipt clock when the control unmounts", async () => {
    vi.useFakeTimers();
    await open();
    await act(async () => { chip("Want to Visit").click(); });
    expect(vi.getTimerCount()).toBe(1);
    await act(async () => { root.render(null); });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("opens with the lists this pub is already in pressed", async () => {
    window.localStorage.setItem(
      "pubmax:savedPubs:v1",
      JSON.stringify([
        { venueId: "venue-1", listType: "Date Night", savedAt: "2026-10-06T10:00:00.000Z" },
        { venueId: "venue-2", listType: "Want to Visit", savedAt: "2026-10-06T10:00:00.000Z" },
      ]),
    );
    await open();

    expect(chip("Date Night").getAttribute("aria-pressed")).toBe("true");
    expect(chip("Want to Visit").getAttribute("aria-pressed")).toBe("false");
  });
});

describe("SaveToListControl new list", () => {
  it("leaves the save in place when the typed name already holds this pub", async () => {
    window.localStorage.setItem(
      "pubmax:savedPubs:v1",
      JSON.stringify([
        { venueId: "venue-1", listType: "Date Night", savedAt: "2026-10-06T10:00:00.000Z" },
      ]),
    );
    await open();
    const input = container.querySelector<HTMLInputElement>("input[aria-label='New list name']")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Date Night");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>("button.saveToListCreate")!.click();
    });

    expect(chip("Date Night").getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelector(".saveToList > .saveToListToast")?.textContent).toBe('Saved to "Date Night" on this device');
    expect(JSON.parse(window.localStorage.getItem("pubmax:savedPubs:v1") ?? "[]")).toHaveLength(1);
  });

  it("matches the name as it is stored, so stray spaces neither mislabel nor remove the save", async () => {
    await open();
    const input = container.querySelector<HTMLInputElement>("input[aria-label='New list name']")!;
    const create = async (value: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => {
        container.querySelector<HTMLButtonElement>("button.saveToListCreate")!.click();
      });
    };

    await create("Quiz  nights ");
    expect(container.querySelector(".saveToList > .saveToListToast")?.textContent).toBe('Saved to "Quiz nights" on this device');

    await create(" Quiz nights");
    expect(container.querySelector(".saveToList > .saveToListToast")?.textContent).toBe('Saved to "Quiz nights" on this device');
    const stored = JSON.parse(window.localStorage.getItem("pubmax:savedPubs:v1") ?? "[]") as {
      listType: string;
    }[];
    expect(stored.map((row) => row.listType)).toEqual(["Quiz nights"]);
  });
});

describe("SaveToListControl chips for a signed-in handle", () => {
  const row = (listType: string) => ({
    venueId: "venue-1",
    venueName: "The Lamb",
    venueMapUrl: "/map?sel=venue-1",
    listType,
    savedAt: "2026-10-06T10:00:00.000Z",
  });
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

  it("takes the state from the server's answer, and from what it already holds on open", async () => {
    window.localStorage.setItem("pubmax_handle", "mia");
    let held: string[] = ["Date Night"];
    authedFetch.mockImplementation(async (input: string, init?: { method?: string }) => {
      if (input.includes("lists=1")) return json({ lists: [] });
      if (init?.method === "POST") {
        held = held.includes("Want to Visit")
          ? held.filter((name) => name !== "Want to Visit")
          : [...held, "Want to Visit"];
        return json({ saved: held.map(row) });
      }
      return json({ saved: held.map(row) });
    });

    await open();
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    // The pub is already on a list the server holds, so that chip opens pressed.
    expect(chip("Date Night").getAttribute("aria-pressed")).toBe("true");
    expect(chip("Want to Visit").getAttribute("aria-pressed")).toBe("false");

    await act(async () => {
      chip("Want to Visit").click();
    });
    expect(chip("Want to Visit").getAttribute("aria-pressed")).toBe("true");
    expect(chip("Date Night").getAttribute("aria-pressed")).toBe("true");

    await act(async () => {
      chip("Want to Visit").click();
    });
    expect(chip("Want to Visit").getAttribute("aria-pressed")).toBe("false");
    expect(container.querySelector(".saveToList > .saveToListToast")?.textContent).toBe(
      'Removed from "Want to Visit"',
    );
  });
});

describe("SaveToListControl as the inspector moves between pubs", () => {
  async function rerenderWith(venueId: string): Promise<void> {
    await act(async () => {
      root.render(createElement(SaveToListControl, { venueId, venueName: "Next pub" }));
    });
  }

  it("starts the next pub from its own membership, not the last pub's", async () => {
    await open();
    await act(async () => {
      chip("Date Night").click();
    });
    expect(chip("Date Night").getAttribute("aria-pressed")).toBe("true");

    await rerenderWith("venue-2");

    // venue-2 is in no list, so nothing is pressed, and "Create & save" with the
    // name venue-1 holds would write for venue-2 rather than skip it.
    expect(
      [...container.querySelectorAll(".saveToListChips > button.saveToListChip")].every(
        (c) => c.getAttribute("aria-pressed") === "false",
      ),
    ).toBe(true);
  });

  it("drops a membership answer that was asked before a press", async () => {
    window.localStorage.setItem("pubmax_handle", "mia");
    const row = (listType: string) => ({
      venueId: "venue-1",
      venueName: "The Lamb",
      venueMapUrl: "/map?sel=venue-1",
      listType,
      savedAt: "2026-10-06T10:00:00.000Z",
    });
    let release: (value: Response) => void = () => undefined;
    let reads = 0;
    authedFetch.mockImplementation(async (input: string, init?: { method?: string }) => {
      if (input.includes("lists=1")) return new Response(JSON.stringify({ lists: [] }), { status: 200 });
      if (init?.method === "POST") return new Response(JSON.stringify({ saved: [row("Date Night")] }), { status: 200 });
      reads += 1;
      if (reads === 1) return new Response(JSON.stringify({ saved: [] }), { status: 200 });
      return new Promise<Response>((resolve) => {
        release = resolve;
      });
    });

    await open();
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    // Close and open again: the server's membership is known, and a second read
    // is now in flight while the person presses.
    await act(async () => {
      container.querySelector<HTMLButtonElement>("button.saveToListClose")!.click();
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>("button.saveToListToggle")!.click();
    });
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    expect(reads).toBe(2);

    await act(async () => {
      chip("Date Night").click();
    });
    expect(chip("Date Night").getAttribute("aria-pressed")).toBe("true");

    // The second read finally answers with the OLD membership (nothing saved).
    await act(async () => {
      release(new Response(JSON.stringify({ saved: [] }), { status: 200 }));
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });

    expect(chip("Date Night").getAttribute("aria-pressed")).toBe("true");
  });

  it("keeps the chips shut until the server's membership lands, so a save made elsewhere is not judged from this device", async () => {
    window.localStorage.setItem("pubmax_handle", "mia");
    let release: (value: Response) => void = () => undefined;
    authedFetch.mockImplementation(async (input: string) => {
      if (input.includes("lists=1")) return new Response(JSON.stringify({ lists: [] }), { status: 200 });
      return new Promise<Response>((resolve) => {
        release = resolve;
      });
    });
    await open();
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });

    expect(chip("Date Night").disabled).toBe(true);
    expect(container.querySelector<HTMLButtonElement>("button.saveToListCreate")!.disabled).toBe(true);

    await act(async () => {
      release(
        new Response(
          JSON.stringify({
            saved: [
              {
                venueId: "venue-1",
                venueName: "The Lamb",
                venueMapUrl: "/map?sel=venue-1",
                listType: "Date Night",
                savedAt: "2026-10-06T10:00:00.000Z",
              },
            ],
          }),
          { status: 200 },
        ),
      );
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });

    expect(chip("Date Night").disabled).toBe(false);
    expect(chip("Date Night").getAttribute("aria-pressed")).toBe("true");
  });

  it("says so, and keeps the chips shut, when the server's membership cannot be read", async () => {
    window.localStorage.setItem("pubmax_handle", "mia");
    authedFetch.mockImplementation(async (input: string) => {
      if (input.includes("lists=1")) return new Response(JSON.stringify({ lists: [] }), { status: 200 });
      return new Response("no", { status: 500 });
    });
    await open();
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });

    expect(chip("Date Night").disabled).toBe(true);
    expect(container.textContent).toContain("We couldn't check your lists.");
  });

  it("shuts the chips again when a read fails after the picker reopens", async () => {
    window.localStorage.setItem("pubmax_handle", "mia");
    let serverUp = true;
    authedFetch.mockImplementation(async (input: string) => {
      if (!serverUp) return new Response("no", { status: 503 });
      if (input.includes("lists=1")) return new Response(JSON.stringify({ lists: [] }), { status: 200 });
      return new Response(JSON.stringify({ saved: [] }), { status: 200 });
    });
    await open();
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    expect(chip("Date Night").disabled).toBe(false);

    await act(async () => {
      container.querySelector<HTMLButtonElement>("button.saveToListClose")!.click();
    });
    serverUp = false;
    await act(async () => {
      container.querySelector<HTMLButtonElement>("button.saveToListToggle")!.click();
    });
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });

    expect(container.textContent).toContain("We couldn't check your lists.");
    expect(chip("Date Night").disabled).toBe(true);
    expect(container.querySelector<HTMLButtonElement>("button.saveToListCreate")!.disabled).toBe(true);
  });

  it("says it could not check the custom lists, and a retry brings them back", async () => {
    window.localStorage.setItem("pubmax_handle", "mia");
    let registryUp = false;
    authedFetch.mockImplementation(async (input: string) => {
      if (input.includes("lists=1")) {
        return registryUp
          ? new Response(JSON.stringify({ lists: ["Friday pubs"] }), { status: 200 })
          : new Response("no", { status: 503 });
      }
      return new Response(
        JSON.stringify({
          saved: [
            {
              venueId: "venue-1",
              venueName: "The Lamb",
              venueMapUrl: "/map?sel=venue-1",
              listType: "Date Night",
              savedAt: "2026-10-06T10:00:00.000Z",
            },
          ],
        }),
        { status: 200 },
      );
    });

    await open();
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });

    expect(chip("Date Night").disabled).toBe(true);
    expect(() => chip("Friday pubs")).toThrow();
    expect(container.textContent).toContain("We couldn't check your lists.");

    registryUp = true;
    await act(async () => {
      [...container.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Retry")!.click();
    });
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });

    expect(container.textContent).not.toContain("We couldn't check");
    expect(chip("Friday pubs").disabled).toBe(false);
    expect(chip("Date Night").getAttribute("aria-pressed")).toBe("true");
  });

  it("does not call a failed save a removal, and keeps this device's save, when the server answers the list unchanged", async () => {
    // An answer that leaves the list as it was does not confirm the press.
    window.localStorage.setItem("pubmax_handle", "mia");
    authedFetch.mockImplementation(async (input: string) => {
      if (input.includes("lists=1")) return new Response(JSON.stringify({ lists: [] }), { status: 200 });
      return new Response(JSON.stringify({ saved: [] }), { status: 200 });
    });
    await open();
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    await act(async () => {
      chip("Date Night").click();
    });

    expect(container.querySelector(".saveToList > .saveToListToast")?.textContent).toBe(
      "Could not confirm that just now.",
    );
    expect(chip("Date Night").getAttribute("aria-pressed")).toBe("false");
    const stored = JSON.parse(window.localStorage.getItem("pubmax:savedPubs:v1") ?? "[]") as {
      venueId: string;
      listType: string;
    }[];
    expect(stored.some((row) => row.venueId === "venue-1" && row.listType === "Date Night")).toBe(true);
  });

  it("does not call a failed removal a save when the server answers the list unchanged", async () => {
    window.localStorage.setItem("pubmax_handle", "mia");
    const held = {
      venueId: "venue-1",
      venueName: "The Lamb",
      venueMapUrl: "/map?sel=venue-1",
      listType: "Date Night",
      savedAt: "2026-10-06T10:00:00.000Z",
    };
    authedFetch.mockImplementation(async (input: string) => {
      if (input.includes("lists=1")) return new Response(JSON.stringify({ lists: [] }), { status: 200 });
      return new Response(JSON.stringify({ saved: [held] }), { status: 200 });
    });
    await open();
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    expect(chip("Date Night").getAttribute("aria-pressed")).toBe("true");
    await act(async () => {
      chip("Date Night").click();
    });

    expect(container.querySelector(".saveToList > .saveToListToast")?.textContent).toBe(
      "Could not confirm that just now.",
    );
    expect(chip("Date Night").getAttribute("aria-pressed")).toBe("true");
  });

  const lambRow = (listType: string) => ({
    venueId: "venue-1",
    venueName: "The Lamb",
    venueMapUrl: "/map?sel=venue-1",
    listType,
    savedAt: "2026-10-06T10:00:00.000Z",
  });
  async function openSignedIn(
    serverHolds: string[],
    answerPost: () => Response,
  ): Promise<void> {
    window.localStorage.setItem("pubmax_handle", "mia");
    authedFetch.mockImplementation(async (input: string, init?: { method?: string }) => {
      if (input.includes("lists=1")) return new Response(JSON.stringify({ lists: [] }), { status: 200 });
      if (init?.method === "POST") return answerPost();
      return new Response(JSON.stringify({ saved: serverHolds.map(lambRow) }), { status: 200 });
    });
    await open();
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
  }

  it("lets a person unsave their only save, though the server then answers an empty list", async () => {
    await openSignedIn(["Date Night"], () => new Response(JSON.stringify({ saved: [] }), { status: 200 }));
    expect(chip("Date Night").getAttribute("aria-pressed")).toBe("true");
    await act(async () => {
      chip("Date Night").click();
    });

    expect(container.querySelector(".saveToList > .saveToListToast")?.textContent).toBe(
      'Removed from "Date Night"',
    );
    expect(chip("Date Night").getAttribute("aria-pressed")).toBe("false");
  });

  it("does not label a refused press from this device's store", async () => {
    // The server holds Date Night and this device does not, so the device toggle
    // ADDS it. The server refuses (rate limit), and nothing changed there.
    await openSignedIn(["Date Night"], () => new Response("slow down", { status: 429 }));
    await act(async () => {
      chip("Date Night").click();
    });

    expect(container.querySelector(".saveToList > .saveToListToast")?.textContent).toBe(
      "Could not confirm that just now.",
    );
    expect(chip("Date Night").getAttribute("aria-pressed")).toBe("true");
  });

  it("does not call a refused new-list save saved", async () => {
    await openSignedIn([], () => new Response("slow down", { status: 429 }));
    const input = container.querySelector<HTMLInputElement>("input[aria-label='New list name']")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Quiz nights");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>("button.saveToListCreate")!.click();
    });

    expect(container.querySelector(".saveToList > .saveToListToast")?.textContent).toBe(
      "Could not confirm that just now.",
    );
  });

  it("reads the server again after a removal it could not confirm, so a second press does not save it back", async () => {
    window.localStorage.setItem("pubmax_handle", "mia");
    let held = ["Date Night"];
    authedFetch.mockImplementation(async (input: string, init?: { method?: string }) => {
      if (input.includes("lists=1")) return new Response(JSON.stringify({ lists: [] }), { status: 200 });
      if (init?.method === "POST") {
        held = [];
        return new Response(JSON.stringify({ status: "unavailable" }), { status: 503 });
      }
      return new Response(JSON.stringify({ saved: held.map(lambRow) }), { status: 200 });
    });
    await open();
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    expect(chip("Date Night").getAttribute("aria-pressed")).toBe("true");

    await act(async () => {
      chip("Date Night").click();
    });
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });

    expect(container.querySelector(".saveToList > .saveToListToast")?.textContent).toBe(
      "Could not confirm that just now.",
    );
    expect(chip("Date Night").getAttribute("aria-pressed")).toBe("false");
    expect(chip("Date Night").disabled).toBe(false);
  });

  it("says it could not check, and holds the chips, when the read after an unconfirmed new-list save fails", async () => {
    window.localStorage.setItem("pubmax_handle", "mia");
    let serverUp = true;
    authedFetch.mockImplementation(async (input: string, init?: { method?: string }) => {
      if (input.includes("lists=1")) {
        return serverUp
          ? new Response(JSON.stringify({ lists: [] }), { status: 200 })
          : new Response("no", { status: 503 });
      }
      if (init?.method === "POST") {
        serverUp = false;
        return new Response(JSON.stringify({ status: "unavailable" }), { status: 503 });
      }
      return new Response(JSON.stringify({ saved: [] }), { status: 200 });
    });
    authedActionFetch.mockResolvedValue(new Response("no", { status: 503 }));
    await open();
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    const input = container.querySelector<HTMLInputElement>("input[aria-label='New list name']")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Quiz nights");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>("button.saveToListCreate")!.click();
    });
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });

    expect(container.textContent).toContain("We couldn't check your lists.");
    expect(chip("Date Night").disabled).toBe(true);
  });

  it("ignores the answer of a save that was started for the previous pub", async () => {
    window.localStorage.setItem("pubmax_handle", "mia");
    let finish: (value: Response) => void = () => undefined;
    authedFetch.mockImplementation(async (input: string, init?: { method?: string }) => {
      if (init?.method === "POST") return new Promise<Response>((resolve) => { finish = resolve; });
      return new Response(JSON.stringify(input.includes("lists=1") ? { lists: [] } : { saved: [] }), { status: 200 });
    });
    await open();
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    await act(async () => {
      chip("Date Night").click();
    });
    await rerenderWith("venue-2");
    await act(async () => {
      finish(
        new Response(
          JSON.stringify({
            saved: [
              {
                venueId: "venue-1",
                venueName: "The Lamb",
                venueMapUrl: "/map?sel=venue-1",
                listType: "Date Night",
                savedAt: "2026-10-06T10:00:00.000Z",
              },
            ],
          }),
          { status: 200 },
        ),
      );
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });

    expect(
      [...container.querySelectorAll(".saveToListChips > button.saveToListChip")].every(
        (c) => c.getAttribute("aria-pressed") === "false",
      ),
    ).toBe(true);
    expect(container.querySelector(".saveToList > .saveToListToast")).toBeNull();
  });
});

describe("SaveToListControl for a pub saved under a superseded id", () => {
  it("shows the old save as held, leaves storage alone, and an explicit press removes it", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => ({
        ok: true,
        status: 200,
        json: async () =>
          input.endsWith("/data/venue_id_aliases.json") ? { aliases: { "venue-old": "venue-1" } } : {},
      })),
    );
    const raw = JSON.stringify([
      { venueId: "venue-old", listType: "Date Night", savedAt: "2026-10-06T10:00:00.000Z" },
    ]);
    window.localStorage.setItem("pubmax:savedPubs:v1", raw);
    try {
      await open();
      await act(async () => {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      });
      expect(chip("Date Night").getAttribute("aria-pressed")).toBe("true");
      expect(window.localStorage.getItem("pubmax:savedPubs:v1")).toBe(raw);

      await act(async () => {
        chip("Date Night").click();
      });
      expect(chip("Date Night").getAttribute("aria-pressed")).toBe("false");
      expect(container.querySelector(".saveToList > .saveToListToast")?.textContent).toBe(
        'Removed from "Date Night"',
      );
      expect(JSON.parse(window.localStorage.getItem("pubmax:savedPubs:v1") ?? "[]")).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

