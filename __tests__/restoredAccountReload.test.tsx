// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const account = vi.hoisted(() => ({ id: null as string | null }));
vi.mock("@/lib/authClient", () => ({ storedBrowserSessionUser: () => account.id }));

import RestoredAccountReload from "@/components/auth/RestoredAccountReload";

const reload = vi.fn();
let root: Root;

function transition(type: "pagehide" | "pageshow", persisted = true) {
  window.dispatchEvent(Object.assign(new Event(type), { persisted }));
}

beforeEach(() => {
  vi.stubGlobal("location", { ...window.location, reload });
  root = createRoot(document.createElement("div"));
  act(() => root.render(<RestoredAccountReload />));
});

afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  reload.mockReset();
  document.documentElement.style.visibility = "";
});

describe("a page the back button brings back whole", () => {
  it.each([
    ["the reader signed out", "ann", null],
    ["another account signed in", "ann", "bea"],
    ["a guest signed in", null, "ann"],
  ])("is hidden and loaded again when %s meanwhile", (_case, before, after) => {
    account.id = before;
    transition("pagehide");
    account.id = after;
    transition("pageshow");

    expect(reload).toHaveBeenCalledOnce();
    expect(document.documentElement.style.visibility).toBe("hidden");
  });

  it("stays as it was for the same account", () => {
    account.id = "ann";
    transition("pagehide");
    transition("pageshow");

    expect(reload).not.toHaveBeenCalled();
    expect(document.documentElement.style.visibility).toBe("");
  });
});
