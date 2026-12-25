// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import RoundRota from "@/components/wild/RoundRota";
import { clearRoundRota, readRoundRota, saveRoundRota } from "@/components/wild/RoundRotaState";

let host: HTMLDivElement;
let root: Root;
let activeOwner: string | null;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.sessionStorage.clear();
  activeOwner = "owner-a";
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function show(ownerId = "owner-a", roundId = "round-a") {
  activeOwner = ownerId;
  await act(async () => { root.render(<RoundRota ownerId={ownerId} roundId={roundId} currentOwnerId={() => activeOwner} />); });
}

async function add(name: string) {
  const input = host.querySelector<HTMLInputElement>("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, name);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
}

async function press(label: string) {
  const button = [...host.querySelectorAll<HTMLButtonElement>("button")].find((node) => (node.getAttribute("aria-label") ?? node.textContent) === label)!;
  expect(button, label).not.toBeUndefined();
  await act(async () => { button.click(); });
}

describe("a private turn order", () => {
  it("retains the first and ninth orders when later Rounds are saved, updated and cleared", () => {
    const storage = window.sessionStorage;
    expect(saveRoundRota("owner-a", "round-1", { names: ["Sam", "Priya"], current: 1 }, storage)).toBe(true);
    for (let round = 2; round <= 10; round += 1) {
      expect(saveRoundRota("owner-a", `round-${round}`, { names: ["Lee"], current: 0 }, storage)).toBe(true);
    }
    expect(readRoundRota("owner-a", "round-1", storage)).toEqual({ names: ["Sam", "Priya"], current: 1 });
    expect(readRoundRota("owner-a", "round-9", storage)).toEqual({ names: ["Lee"], current: 0 });
    expect(readRoundRota("owner-b", "round-1", storage)).toEqual({ names: [], current: 0 });
    expect(saveRoundRota("owner-a", "round-9", { names: ["Jo", "Ali"], current: 1 }, storage)).toBe(true);
    expect(readRoundRota("owner-a", "round-9", storage)).toEqual({ names: ["Jo", "Ali"], current: 1 });
    expect(readRoundRota("owner-a", "round-1", storage)).toEqual({ names: ["Sam", "Priya"], current: 1 });
    expect(clearRoundRota("owner-a", "round-9", storage)).toBe(true);
    expect(readRoundRota("owner-a", "round-9", storage)).toEqual({ names: [], current: 0 });
    expect(readRoundRota("owner-a", "round-1", storage)).toEqual({ names: ["Sam", "Priya"], current: 1 });
    expect(readRoundRota("owner-a", "round-10", storage)).toEqual({ names: ["Lee"], current: 0 });
  });

  it("uses the chosen names and advances one person per tap", async () => {
    await show();
    expect(host.textContent).toContain("Add the names in turn order.");
    await add("Sam");
    await add("Priya");
    expect(host.querySelector("[role='status']")?.textContent).toContain("Sam");
    await act(async () => { host.querySelector<HTMLButtonElement>("button[data-next-turn]")!.click(); });
    expect(host.querySelector("[role='status']")?.textContent).toContain("Priya");
    await act(async () => { host.querySelector<HTMLButtonElement>("button[data-next-turn]")!.click(); });
    expect(host.querySelector("[role='status']")?.textContent).toContain("Sam");
  });

  it("never restores another owner's names", async () => {
    await show(); await add("Sam");
    await show("owner-b");
    expect(host.querySelector(".roundRotaCurrent")).toBeNull();
    expect(host.textContent).not.toContain("Sam");
  });

  it("works in memory when the browser blocks storage and sends no requests", async () => {
    vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => { throw new Error("Blocked"); });
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    await show(); await add("Sam"); await add("Priya"); await press("Next person");
    expect(host.querySelector(".roundRotaCurrent")?.textContent).toContain("Priya");
    expect(host.textContent).toContain("cannot keep this order after a reload");
    expect(fetch).not.toHaveBeenCalled();
  });
});
