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

it("does not show an off setting after an unconfirmed request to turn it on", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  mocks.fetch.mockResolvedValueOnce(Response.json({ available: true, showOnline: false, online: [] }));
  const host = document.createElement("div");
  const root = createRoot(host);
  function Probe() {
    const state = useMessageOnline();
    return createElement("span", null, `${state.available}:${state.showOnline}`);
  }
  await act(async () => root.render(createElement(Probe)));
  await act(() => updateMessageOnline("beat"));
  expect(host.textContent).toBe("true:false");
  mocks.fetch.mockRejectedValueOnce(new Error("response lost"));
  await act(async () => { await expect(updateMessageOnline("setting", true)).rejects.toThrow(); });
  expect(host.textContent).toBe("false:true");
  await act(async () => root.unmount());
});

it("shows an unconfirmed message instead of an off checkbox after a lost response", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  mocks.fetch.mockResolvedValueOnce(Response.json({ available: true, showOnline: false, online: [] }));
  await updateMessageOnline("beat");
  const { default: MessageOnlineSetting } = await import("@/components/messages/MessageOnlineSetting");
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(createElement(MessageOnlineSetting, {})));
  expect(host.querySelector("input")?.checked).toBe(false);
  mocks.fetch.mockRejectedValueOnce(new Error("response lost"));
  await act(async () => { host.querySelector("input")!.click(); });
  expect(host.querySelector("input")).toBeNull();
  expect(host.textContent).toContain("Could not confirm online status");
  await act(async () => root.unmount());
});

it("keeps the last saved choice and explains a rate-limit refusal", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  mocks.fetch.mockResolvedValueOnce(Response.json({ available: true, showOnline: false, online: [] }));
  await updateMessageOnline("beat");
  const { default: MessageOnlineSetting } = await import("@/components/messages/MessageOnlineSetting");
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(createElement(MessageOnlineSetting, {})));
  mocks.fetch.mockResolvedValueOnce(new Response(null, { status: 429 }));
  await act(async () => { host.querySelector("input")!.click(); });
  expect(host.querySelector("input")?.checked).toBe(false);
  expect(host.textContent).toContain("didn't save");
  expect(host.querySelector("button")?.textContent).toContain("Try again");
  await act(async () => root.unmount());
});

it("re-reads an uncertain choice when the person selects Try again", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  mocks.fetch.mockResolvedValueOnce(Response.json({ available: true, showOnline: false, online: [] }));
  await updateMessageOnline("beat");
  const { default: MessageOnlineSetting } = await import("@/components/messages/MessageOnlineSetting");
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(createElement(MessageOnlineSetting, {})));
  mocks.fetch.mockRejectedValueOnce(new Error("response lost"));
  await act(async () => { host.querySelector("input")!.click(); });
  expect(host.querySelector("input")).toBeNull();
  expect(host.querySelector("button")?.textContent).toContain("Try again");
  mocks.fetch.mockResolvedValueOnce(Response.json({ available: true, showOnline: true, online: [] }));
  await act(async () => { host.querySelector("button")!.click(); });
  expect(host.querySelector("input")?.checked).toBe(true);
  expect(host.textContent).not.toContain("Could not confirm");
  await act(async () => root.unmount());
});

it("retries the requested setting after a rate limit refusal", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  mocks.fetch.mockResolvedValueOnce(Response.json({ available: true, showOnline: true, online: [] }));
  await updateMessageOnline("beat");
  const { default: MessageOnlineSetting } = await import("@/components/messages/MessageOnlineSetting");
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(createElement(MessageOnlineSetting, {})));
  mocks.fetch.mockResolvedValueOnce(new Response(null, { status: 429 }));
  await act(async () => { host.querySelector("input")!.click(); });
  mocks.fetch.mockResolvedValueOnce(new Response(null, { status: 429 }));
  await act(async () => { host.querySelector("button")!.click(); });
  expect(JSON.parse(mocks.fetch.mock.calls.at(-1)![1].body)).toEqual({ action: "setting", visible: false });
  expect(host.textContent).toContain("didn't save");
  mocks.fetch.mockResolvedValueOnce(Response.json({ available: true, showOnline: false, online: [] }));
  await act(async () => { host.querySelector("button")!.click(); });
  expect(host.querySelector("input")?.checked).toBe(false);
  expect(host.textContent).not.toContain("didn't save");
  await act(async () => root.unmount());
});

it("offers to retry an uncertain choice when the saved value differs", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  mocks.fetch.mockResolvedValueOnce(Response.json({ available: true, showOnline: true, online: [] }));
  await updateMessageOnline("beat");
  const { default: MessageOnlineSetting } = await import("@/components/messages/MessageOnlineSetting");
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(createElement(MessageOnlineSetting, {})));
  mocks.fetch.mockRejectedValueOnce(new Error("response lost"));
  await act(async () => { host.querySelector("input")!.click(); });
  mocks.fetch.mockResolvedValueOnce(Response.json({ available: true, showOnline: true, online: [] }));
  await act(async () => { host.querySelector("button")!.click(); });
  expect(host.querySelector("input")?.checked).toBe(true);
  expect(host.textContent).toContain("didn't save");
  mocks.fetch.mockResolvedValueOnce(Response.json({ available: true, showOnline: false, online: [] }));
  await act(async () => { host.querySelector("button")!.click(); });
  expect(JSON.parse(mocks.fetch.mock.calls.at(-1)![1].body)).toEqual({ action: "setting", visible: false });
  expect(host.querySelector("input")?.checked).toBe(false);
  await act(async () => root.unmount());
});
