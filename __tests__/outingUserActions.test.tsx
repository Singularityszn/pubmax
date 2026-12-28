// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import Unsubscribe from "@/app/tonight/Unsubscribe";
import OutingActivities from "@/app/tonight/OutingActivities";
import type { OutingView } from "@/lib/hostedOutings.server";
import { setProviderIdentity } from "@/lib/authProviderRevision";

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  setProviderIdentity("supabase", null);
  history.replaceState(null, "", "/");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("requires a new confirmation for the next organiser even while the first unsubscribe finishes", async () => {
  const pending = Promise.withResolvers<Response>();
  const send = vi.fn().mockReturnValueOnce(pending.promise).mockResolvedValue(new Response());
  vi.stubGlobal("fetch", send);
  const open = (hash: string) => act(() => {
    history.replaceState(null, "", "/tonight?unsubscribe=1#" + hash);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
  open("first");
  await act(async () => root.render(<Unsubscribe />));
  act(() => container.querySelector("button")!.click());
  open("second");
  await act(async () => pending.resolve(new Response()));
  expect(location.hash).toBe("#second");
  expect(container.querySelector('[role="status"]')).toBeNull();
  await act(async () => container.querySelector("button")!.click());
  expect(JSON.parse(send.mock.calls[1]![1].body)).toEqual({ token: "second" });
  expect(container.querySelector('[role="status"]')).not.toBeNull();
  open("third");
  expect(container.querySelector("button")?.disabled).toBe(false);
});

it("discards a photo when the guest account changes while reading the file", () => {
  setProviderIdentity("supabase", "member-a");
  const send = vi.fn();
  const event = { id: "walk", ended: true, date: { visibility: "private" },
    activities: { member: {}, albumEnabled: true, photos: [] } } as unknown as OutingView;
  act(() => root.render(<OutingActivities event={event} send={send} account />));
  const form = container.querySelector<HTMLInputElement>('input[name="image"]')!.form!;
  vi.spyOn(FormData.prototype, "get").mockReturnValue(new File(["photo"], "pub.png"));
  let finish!: () => void;
  vi.spyOn(FileReader.prototype, "readAsDataURL").mockImplementation(function (this: FileReader) {
    finish = () => this.dispatchEvent(new ProgressEvent("load"));
  });
  act(() => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  setProviderIdentity("supabase", "member-b");
  act(() => finish());
  expect(send).not.toHaveBeenCalled();
});
