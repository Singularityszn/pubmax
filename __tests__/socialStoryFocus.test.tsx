// @vitest-environment jsdom

import { act, createElement, lazy, Suspense, type ComponentType } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SocialStory } from "@/lib/socialStories";

const state = vi.hoisted(() => ({ stories: [] as SocialStory[] }));

vi.mock("next/dynamic", () => ({
  default: (load: () => Promise<{ default: ComponentType }>) => lazy(load),
}));
vi.mock("next/image", () => ({
  default: ({ src, alt, className, onLoad }: { src: string; alt: string; className?: string; onLoad?: () => void }) =>
    createElement("img", { src, alt, className, onLoad }),
}));
vi.mock("@/lib/authedFetch", () => ({
  authedActionJson: async (_path: string, options?: RequestInit) => ({
    response: { ok: true },
    body: options?.method === "POST" ? { ok: true } : { stories: state.stories },
  }),
}));

import SocialStoriesRow from "@/components/social/SocialStoriesRow";

let host: HTMLDivElement;
let root: Root;
const showModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "showModal");
const close = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "close");

function story(id: string, author: string): SocialStory {
  return {
    id, authorHandle: author, authorName: author, avatarUrl: null, kind: "photo", caption: "",
    venueName: null, durationSeconds: null, state: "approved", owned: false, seen: false,
    createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  };
}

function button(label: string) {
  const found = [...host.querySelectorAll("button")].find((item) => item.getAttribute("aria-label") === label || item.textContent === label);
  if (!found) throw new Error(`Missing button: ${label}`);
  return found;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: { configurable: true, value(this: HTMLDialogElement) { this.setAttribute("open", ""); } },
    close: { configurable: true, value(this: HTMLDialogElement) { this.removeAttribute("open"); } },
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  for (const [key, descriptor] of [["showModal", showModal], ["close", close]] as const) {
    if (descriptor) Object.defineProperty(HTMLDialogElement.prototype, key, descriptor);
    else Reflect.deleteProperty(HTMLDialogElement.prototype, key);
  }
});

async function open() {
  await act(async () => root.render(createElement(Suspense, { fallback: null }, createElement(SocialStoriesRow, { viewerHandle: "alice" }))));
  const opener = button("Fran, new story");
  opener.focus();
  await act(async () => {
    opener.click();
    await vi.dynamicImportSettled();
  });
  expect(document.activeElement).toBe(button("Close story"));
  return opener;
}

async function arrow(key: "ArrowRight" | "ArrowLeft") {
  await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });
  expect(document.activeElement).toBe(button("Close story"));
}

async function escape() {
  await act(async () => { host.querySelector("dialog")!.dispatchEvent(new Event("cancel", { bubbles: true, cancelable: true })); });
  expect(host.querySelector("dialog")).toBeNull();
}

it("returns focus to the original ring after slides and authors change", async () => {
  state.stories = [story("one", "Fran"), story("two", "Fran"), story("three", "Jane")];
  const opener = await open();
  await arrow("ArrowRight");
  await arrow("ArrowRight");
  await arrow("ArrowLeft");
  await arrow("ArrowLeft");
  await escape();
  expect(document.activeElement).toBe(opener);
});

it("returns focus to Add story when the original ring disappears", async () => {
  state.stories = [story("one", "Fran"), story("two", "Jane")];
  const opener = await open();
  await act(async () => button("Story options").click());
  await act(async () => button("Hide story").click());
  expect(opener.isConnected).toBe(false);
  await escape();
  expect(document.activeElement).toBe(button("Add story"));
});

it("gives a photo six seconds of playback and excludes paused time without CSS animation events", async () => {
  state.stories = [story("one", "Fran"), story("two", "Fran")];
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  let now = 0;
  let sequence = 0;
  const frames = new Map<number, FrameRequestCallback>();
  vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.set(++sequence, callback);
    return sequence;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  async function advance(milliseconds: number) {
    now += milliseconds;
    const pending = [...frames.values()];
    frames.clear();
    await act(async () => pending.forEach((callback) => callback(now)));
  }
  await open();
  await act(async () => host.querySelector("img.storyViewer__media")!.dispatchEvent(new Event("load")));
  await act(async () => button("Play story").click());
  await advance(1_000);
  expect(host.querySelector(".storyViewer__progress")?.getAttribute("aria-label")).toBe("Story 1 of 2");
  await act(async () => button("Pause story").click());
  await advance(60_000);
  expect(host.querySelector(".storyViewer__progress")?.getAttribute("aria-label")).toBe("Story 1 of 2");
  await act(async () => button("Play story").click());
  await advance(4_999);
  expect(host.querySelector(".storyViewer__progress")?.getAttribute("aria-label")).toBe("Story 1 of 2");
  await advance(1);
  expect(host.querySelector(".storyViewer__progress")?.getAttribute("aria-label")).toBe("Story 2 of 2");
});
