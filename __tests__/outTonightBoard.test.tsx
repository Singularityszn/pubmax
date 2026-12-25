// @vitest-environment jsdom

// The friends-only "who's out tonight" board on You (crew tonight slice 4).

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import OutTonightBoard from "@/components/profile/OutTonightBoard";
import { SocialFriendsLaunchProvider } from "@/lib/useSocialFriendsLaunch";

let host: HTMLDivElement;
let root: Root;
let requested: string[];
let checkIns: unknown[];
let down: boolean;

beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  requested = [];
  checkIns = [];
  down = false;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    requested.push(String(input));
    return down ? Response.json({ error: "Down" }, { status: 503 }) : Response.json({ checkIns });
  }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function board(viewerHandle: string, launched = true): Promise<void> {
  await act(async () => {
    root.render(<SocialFriendsLaunchProvider value={launched}><OutTonightBoard viewerHandle={viewerHandle} /></SocialFriendsLaunchProvider>);
  });
  await act(async () => {});
}

describe("OutTonightBoard", () => {
  it("asks only the viewer-scoped check-ins, never an area read", async () => {
    await board("@Host_Mate");
    expect(requested).toEqual(["/api/check-ins?viewer=host_mate"]);
  });
});
