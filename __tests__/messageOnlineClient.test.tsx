// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), revision: 1 }));
vi.mock("@/lib/authedFetch", () => ({
  authedActionFetch: mocks.fetch,
  compositeActionSignal: (signals: AbortSignal[]) => AbortSignal.any(signals),
}));
vi.mock("@/lib/authProviderRevision", () => ({ readProviderAccountRevision: () => mocks.revision }));
import { clearMessageOnline, updateMessageOnline, useMessageOnline } from "@/lib/messageOnlineClient";

beforeEach(() => { mocks.revision = 1; mocks.fetch.mockReset(); clearMessageOnline(); });

it("hides other statuses as soon as the privacy choice is switched off", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  mocks.fetch.mockResolvedValueOnce(Response.json({ available: true, showOnline: true, online: ["bea"] }));
  const host = document.createElement("div");
  const root = createRoot(host);
  function Probe() {
    const state = useMessageOnline();
    return createElement("span", null, `${state.showOnline}:${state.online.join(",")}`);
  }
  await act(async () => root.render(createElement(Probe)));
  await act(() => updateMessageOnline("beat"));
  expect(host.textContent).toBe("true:bea");
  let rejectRequest!: (error: Error) => void;
  mocks.fetch.mockReturnValueOnce(new Promise((_resolve, reject) => { rejectRequest = reject; }));
  let saving!: Promise<boolean>;
  act(() => { saving = updateMessageOnline("setting", false); });
  expect(host.textContent).toBe("false:");
  await act(async () => { rejectRequest(new Error("network")); await expect(saving).rejects.toThrow(); });
  expect(host.textContent).toBe("true:");
  await act(async () => root.unmount());
});
