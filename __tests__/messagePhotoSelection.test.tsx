// @vitest-environment jsdom

import { act, createElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MessageDTO } from "@/lib/messages";

const state = vi.hoisted(() => ({
  auth: { user: { id: "alice-id" }, handle: "alice", accountRevision: 1 },
  prepare: vi.fn(),
  messages: [] as MessageDTO[],
  request: vi.fn(),
}));
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => createElement("a", { href }, children) }));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => state.auth }));
vi.mock("@/components/auth/useViewerSession", () => ({ useViewerSession: () => ({ phase: "signed-in", signedIn: true, signedOut: false, unresolved: false }) }));
vi.mock("@/components/auth/SignInButton", () => ({ default: () => createElement("button", {}, "Sign in") }));
vi.mock("@/lib/analytics", () => ({ trackEvent: () => {} }));
vi.mock("@/lib/messagesRealtime", () => ({ subscribeToMessages: () => () => {}, subscribeToInbox: () => () => {} }));
vi.mock("@/lib/preparePhotoUpload", () => ({ preparePhotoUpload: (file: File) => state.prepare(file) }));
vi.mock("@/lib/authedFetch", async importOriginal => ({
  ...(await importOriginal<typeof import("@/lib/authedFetch")>()),
  authedActionFetch: (url: string, init?: RequestInit) => state.request(url, init),
}));

import MessageThread from "@/components/messages/MessageThread";
import MessagePhoto from "@/components/messages/MessagePhoto";
import MessagePhotoViewer from "@/components/messages/MessagePhotoViewer";
import { discardMessagePhotoRecovery } from "@/lib/messagePhotoRecovery";

let container: HTMLDivElement;
let root: Root;
const revoke = vi.fn();
const createUrl = vi.fn();

async function mount(strict = false) {
  const thread = createElement(MessageThread, { conversationId: "c1" });
  await act(async () => { root.render(strict ? createElement(StrictMode, {}, thread) : thread); });
}
async function choosePhoto(files?: File[]) {
  const input = container.querySelector<HTMLInputElement>("#message-photo-file")!;
  const file = new File([new Uint8Array([1, 2, 3])], "pint.jpg", { type: "image/jpeg" });
  Object.defineProperty(file, "arrayBuffer", { value: async () => new Uint8Array([1, 2, 3]).buffer });
  Object.defineProperty(input, "files", { value: files ?? [file], configurable: true });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
  return file;
}

beforeEach(() => {
  discardMessagePhotoRecovery("alice-id:1:c1");
  discardMessagePhotoRecovery("sam-id:2:c1");
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  state.auth = { user: { id: "alice-id" }, handle: "alice", accountRevision: 1 };
  state.messages = [];
  state.request.mockReset().mockImplementation(async () => Response.json({ messages: state.messages }));
  state.prepare.mockReset().mockImplementation(async file => ({ file, width: 1200, height: 600 }));
  createUrl.mockReset().mockReturnValue("blob:photo"); revoke.mockReset().mockImplementation((url: string) => {
    expect(Array.from(container.querySelectorAll("img")).some(image => image.getAttribute("src") === url)).toBe(false);
  });
  vi.stubGlobal("URL", class extends URL { static createObjectURL = createUrl; static revokeObjectURL = revoke; });
  window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  Element.prototype.scrollIntoView = () => {};
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("choosing a DM photo preserves its frame and the composer's focus", () => {

  it.each(["cancel", "account", "replacement", "failure"])("discards partial batch progress and bytes after %s", async boundary => {
    const files = ["first.jpg", "second.jpg"].map(name => new File([name], name, { type: "image/jpeg" }));
    let finish!: () => void;
    let fail!: () => void;
    state.prepare.mockResolvedValueOnce({ file: files[0], width: 1200, height: 600 }).mockImplementationOnce(() => new Promise((resolve, reject) => {
      finish = () => resolve({ file: files[1], width: 1200, height: 600 });
      fail = () => reject(new Error("Unreadable photo"));
    }));
    createUrl.mockReturnValueOnce("blob:partial").mockReturnValue("blob:replacement");
    await mount(); await choosePhoto(files);
    expect(container.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe("1");
    if (boundary === "cancel" || boundary === "replacement") {
      await act(async () => container.querySelector<HTMLButtonElement>(".composerPreparing button")!.click());
    }
    if (boundary === "account") {
      state.auth = { user: { id: "sam-id" }, handle: "sam", accountRevision: 2 };
      await mount();
    }
    if (boundary === "replacement") await choosePhoto();
    await act(async () => boundary === "failure" ? fail() : finish());
    expect(container.querySelector('[role="progressbar"]')).toBeNull();
    expect(container.querySelectorAll(".composerPendingThumb")).toHaveLength(boundary === "replacement" ? 1 : 0);
    expect(revoke).toHaveBeenCalledWith("blob:partial");
    expect(container.querySelector('[role="alert"]') !== null).toBe(boundary === "failure");
  });

  it("discards preparation that completes after the reader changes", async () => {
    let finish!: (value: { file: File; width: number; height: number }) => void;
    state.prepare.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    await mount(); const file = await choosePhoto();
    state.auth = { user: { id: "sam-id" }, handle: "sam", accountRevision: 2 };
    await mount();
    await act(async () => finish({ file, width: 1200, height: 600 }));
    expect(createUrl).not.toHaveBeenCalled();
    expect(container.querySelector(".composerPendingThumb")).toBeNull();
    expect(container.querySelector(".composerPreparing")).toBeNull();
  });
});

describe("private media demand", () => {
  type Observation = { target: Element; report: (visible: boolean) => void; disconnected: boolean };
  let observations: Observation[];
  beforeEach(() => {
    observations = [];
    vi.stubGlobal("IntersectionObserver", class {
      observation!: Observation;
      constructor(private callback: IntersectionObserverCallback) {}
      observe(target: Element) {
        this.observation = { target, disconnected: false, report: visible => this.callback([{ target, isIntersecting: visible } as IntersectionObserverEntry], this as unknown as IntersectionObserver) };
        observations.push(this.observation);
      }
      disconnect() { if (this.observation) this.observation.disconnected = true; }
    });
  });
  const photo = (handle = "alice", previewUrl?: string) => createElement(MessagePhoto, { url: "/api/messages/c1/photo/history", width: 1200, height: 600, senderHandle: "bridget", handle, previewUrl });

  it("loads a deferred frame when reached by keyboard and keeps retry in that frame", async () => {
    state.request.mockResolvedValueOnce(new Response(null, { status: 503 })).mockResolvedValue(new Response("photo"));
    await act(async () => root.render(photo()));
    const frame = container.querySelector("figure")!;
    await act(async () => frame.focus());
    expect(container.querySelector('[aria-label="Retry photo"]')).not.toBeNull();
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Retry photo"]')!.click());
    await act(async () => container.querySelector("img[hidden]")!.dispatchEvent(new Event("load")));
    expect(container.querySelector("figure")).toBe(frame);
    expect(container.querySelector(".messagePhotoButton")).not.toBeNull();
  });

  it("aborts an admitted request and ignores its bytes after the reader changes", async () => {
    const releases: Array<(response: Response) => void> = [];
    state.request.mockImplementation(() => new Promise<Response>(resolve => { releases.push(resolve); }));
    await act(async () => root.render(photo()));
    await act(async () => observations[0]!.report(true));
    const signal = state.request.mock.calls[0]![1].signal as AbortSignal;
    await act(async () => root.render(photo("sam")));
    expect(signal.aborted).toBe(true);
    await act(async () => releases[0]!(new Response("old reader")));
    expect(createUrl).not.toHaveBeenCalled();
    await act(async () => root.render(null));
    await act(async () => releases[1]!(new Response("unmounted")));
    expect(createUrl).not.toHaveBeenCalled();
  });
});

// The send acknowledgement is not a media load. The sender must keep readable
// bytes while the authenticated image request waits, fails or changes scope.
describe("successful photo handoff", () => {
  let release: (response: Response) => void;
  const stored: MessageDTO = {
    id: "saved-photo", conversationId: "c1", senderHandle: "alice", body: "", createdAt: "2026-11-17T07:00:00Z", read: false, flagged: false,
    attachment: { kind: "photo", url: "/api/messages/c1/photo/saved-photo", width: 1200, height: 600 },
  };
  beforeEach(() => {
    createUrl.mockReturnValueOnce("blob:local").mockReturnValue("blob:stored");
    state.request.mockImplementation((url: string, init?: RequestInit) => {
      if (url.includes("/photo/")) return new Promise<Response>(resolve => { release = resolve; });
      if (init?.method === "POST") {
        state.messages = [stored];
        return Promise.resolve(Response.json({ message: stored }));
      }
      return Promise.resolve(Response.json({ messages: state.messages }));
    });
  });
  async function sendPhoto() {
    await mount(true); await choosePhoto();
    await act(async () => container.querySelector<HTMLButtonElement>(".composerSend")!.click());
  }
  const visiblePhoto = () => container.querySelector<HTMLImageElement>(".messagePhotoButton .messagePhoto");
  it.each(["request", "decode"])("keeps the sender's preview readable after a stored %s failure and retry", async failure => {
    await sendPhoto();
    if (failure === "request") await act(async () => release(new Response(null, { status: 503 })));
    else {
      await act(async () => release(new Response("broken", { headers: { "Content-Type": "image/jpeg" } })));
      await act(async () => container.querySelector<HTMLImageElement>("img[hidden]")!.dispatchEvent(new Event("error")));
    }
    expect(visiblePhoto()?.getAttribute("src")).toBe("blob:local");
    expect(revoke).not.toHaveBeenCalledWith("blob:local");
    const retry = container.querySelector<HTMLButtonElement>('[aria-label="Retry photo"]')!;
    await act(async () => retry.click());
    expect(visiblePhoto()?.getAttribute("src")).toBe("blob:local");
    await act(async () => release(new Response("stored", { headers: { "Content-Type": "image/jpeg" } })));
    await act(async () => container.querySelector<HTMLImageElement>("img[hidden]")!.dispatchEvent(new Event("load")));
    expect(visiblePhoto()?.getAttribute("src")).toBe("blob:stored");
    expect(revoke).toHaveBeenCalledWith("blob:local");
    expect(container.querySelector('[aria-label="Retry photo"]')).toBeNull();
  });
  it.each(["account", "revision", "handle", "conversation", "unmount"])("drops borrowed bytes on %s without accepting a stale media response", async boundary => {
    await sendPhoto();
    const finish = release;
    expect(visiblePhoto()?.getAttribute("src")).toBe("blob:local");
    state.messages = [stored];
    if (boundary === "account") state.auth = { user: { id: "sam-id" }, handle: "sam", accountRevision: 2 };
    if (boundary === "handle") state.auth = { ...state.auth, handle: "sam" };
    if (boundary === "revision") state.auth = { ...state.auth, accountRevision: 2 };
    await act(async () => root.render(boundary === "unmount" ? null : createElement(StrictMode, {}, createElement(MessageThread, { conversationId: boundary === "conversation" ? "c2" : "c1" }))));
    expect(container.querySelector('img[src="blob:local"]')).toBeNull();
    expect(revoke).toHaveBeenCalledWith("blob:local");
    await act(async () => finish(new Response("late", { headers: { "Content-Type": "image/jpeg" } })));
    expect(container.querySelector('img[src="blob:stored"]')).toBeNull();
  });
});

describe("photo viewer pan release", () => {
  let frames: Map<number, FrameRequestCallback>;
  let reducedMotion: boolean;
  let stage: HTMLDivElement;
  let photo: HTMLImageElement;
  const showModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "showModal");
  const close = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "close");

  beforeEach(async () => {
    Object.defineProperties(HTMLDialogElement.prototype, {
      showModal: { configurable: true, value(this: HTMLDialogElement) { this.setAttribute("open", ""); } },
      close: { configurable: true, value(this: HTMLDialogElement) { this.removeAttribute("open"); } },
    });
    frames = new Map();
    reducedMotion = false;
    let frameId = 0;
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.set(++frameId, callback);
      return frameId;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
    vi.stubGlobal("matchMedia", () => ({ matches: reducedMotion, addEventListener() {}, removeEventListener() {} }));
    vi.spyOn(performance, "now").mockReturnValue(0);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 400));
    await act(async () => root.render(createElement(MessagePhotoViewer, {
      url: "blob:photo", alt: "A pub", width: 800, height: 800, onClose: vi.fn(), onError: vi.fn(),
    })));
    stage = container.querySelector<HTMLDivElement>(".messagePhotoViewerStage")!;
    photo = container.querySelector<HTMLImageElement>(".messagePhotoViewerImage")!;
    stage.setPointerCapture = vi.fn();
    await act(async () => {
      for (let step = 0; step < 2; step += 1) stage.dispatchEvent(new KeyboardEvent("keydown", { key: "+", bubbles: true }));
    });
  });

  afterEach(async () => {
    await act(async () => root.render(null));
    for (const [key, descriptor] of [["showModal", showModal], ["close", close]] as const) {
      if (descriptor) Object.defineProperty(HTMLDialogElement.prototype, key, descriptor);
      else Reflect.deleteProperty(HTMLDialogElement.prototype, key);
    }
  });

  function pointer(type: string, x: number, y: number, time: number, pointerId = 1) {
    const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 });
    Object.defineProperties(event, {
      pointerId: { value: pointerId }, pointerType: { value: "touch" }, timeStamp: { value: time + 1 },
    });
    act(() => { stage.dispatchEvent(event); });
  }

  function position() {
    const values = photo.style.transform.match(/^translate\(([^)]+)\)/)![1]!.split(",").map(parseFloat);
    return { x: values[0]!, y: values[1] ?? 0 };
  }

  function frame(time: number) {
    const callbacks = [...frames.values()];
    frames.clear();
    act(() => { callbacks.forEach(callback => callback(time)); });
  }

  it.each((["x", "y"] as const).flatMap(axis =>
    [1, -1].flatMap(direction => [600, 1000, 1_000_000].map(travel => ({ axis, direction, travel }))),
  ))("keeps $axis responsive after a $direction-direction pinch travels $travel pixels", ({ axis, direction, travel }) => {
    const delta = { x: 0, y: 0, [axis]: direction * travel };
    pointer("pointerdown", 100, 100, 0);
    pointer("pointerdown", 300, 300, 0, 2);
    pointer("pointermove", 100 + delta.x, 100 + delta.y, 10);
    pointer("pointermove", 300 + delta.x, 300 + delta.y, 20, 2);
    const pinched = position();
    expect(Number(stage.dataset.scale)).toBe(2);
    expect(pinched[axis] * direction).toBeGreaterThan(200);
    expect(pinched[axis] * direction).toBeLessThanOrEqual(400);
    expect(pinched[axis === "x" ? "y" : "x"]).toBe(0);
    pointer("pointerup", 100 + delta.x, 100 + delta.y, 30);
    pointer("pointermove", 300 + delta.x, 300 + delta.y, 40, 2);
    expect(position()[axis]).toBeCloseTo(pinched[axis]);
    const inward = { x: 0, y: 0, [axis]: direction * 10 };
    pointer("pointermove", 300 + delta.x - inward.x, 300 + delta.y - inward.y, 50, 2);
    expect((pinched[axis] - position()[axis]) * direction).toBeGreaterThan(1);
    pointer("pointerup", 300 + delta.x - inward.x, 300 + delta.y - inward.y, 150, 2);
    frame(5_000);
    expect(position()[axis]).toBe(direction * 200);
    expect(frames.size).toBe(0);
  });

  it.each(["alice", "bob"])("keeps %s's photo action revealed after viewer controls and close", async senderHandle => {
    await act(async () => root.render(null));
    state.messages = [{ id: "m1", conversationId: "c1", senderHandle, body: "", createdAt: "2026-11-17T10:00:00Z", read: true, flagged: false,
      attachment: { kind: "photo", url: "/api/messages/c1/media/m1", width: 800, height: 800 } }];
    await mount();
    container.querySelector<HTMLTextAreaElement>(".composerInput")!.focus();
    await act(async () => container.querySelector<HTMLImageElement>("img[hidden]")!.dispatchEvent(new Event("load")));
    const row = container.querySelector<HTMLLIElement>(".messageRow")!;
    expect(row.hasAttribute("data-revealed")).toBe(false);
    await act(async () => container.querySelector<HTMLButtonElement>(".messagePhotoButton")!.click());
    await act(async () => container.querySelector<HTMLButtonElement>("[aria-label='Zoom in']")!.click());
    await act(async () => container.querySelector<HTMLButtonElement>(".messagePhotoViewerClose")!.click());
    expect(container.querySelector(".messagePhotoViewer")).toBeNull();
    expect(row.hasAttribute("data-revealed")).toBe(true);
    const action = row.querySelector<HTMLButtonElement>(senderHandle === "alice" ? ".messageUnsendBtn" : ".messageReportBtn");
    expect(action?.disabled).toBe(false);
  });
});
