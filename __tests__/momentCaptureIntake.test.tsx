// @vitest-environment jsdom

// The Moment composer at the two seams the contribution battle test found
// open (5 Sep 2026, D05 and M01), rendered with the chrome another track owns
// stubbed to nothing and the network answered by a double in the route's own
// envelope.
//
// D05: a text file named night.jpg is refused by its BYTES before it touches
// the draft, and a photo the server refuses no longer mints a second Memory,
// because the composer keeps its Memory id across a refusal about the photo.
// M01: removing two photos in one tick removes both, because the removal
// reads the current draft rather than the closure's copy of it.

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("server-only", () => ({}));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ prefetch: () => Promise.resolve(), push: () => undefined, replace: () => undefined }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode; [key: string]: unknown }) =>
    createElement("a", { href, ...props }, children),
}));
vi.mock("next/image", () => ({
  default: (props: Record<string, unknown>) => {
    const rest = { ...props };
    delete rest.fill;
    delete rest.unoptimized;
    return createElement("img", rest);
  },
}));
vi.mock("@/components/messages/MessageVenuePicker", () => ({
  default: ({ onPick }: { onPick: (venue: { id: string; name: string; area: string }) => void }) =>
    <button type="button" onClick={() => onPick({ id: "venue-123", name: "The Blackfriar", area: "London" })}>The Blackfriar</button>,
}));
vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));
vi.mock("@/components/auth/SignInButton", () => ({ default: () => null }));
vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => ({ user: { id: "host" }, loading: false }),
}));
vi.mock("@/components/auth/useViewerSession", () => ({
  useViewerSession: () => ({ phase: "authenticated", signedIn: true, signedOut: false, unresolved: false }),
}));
vi.mock("@/lib/analytics", () => ({ trackEvent: () => undefined }));
vi.mock("@/lib/identityNudge", () => ({ recordMomentNudgeTrigger: () => undefined }));
const shell = vi.hoisted(() => ({ native: false, pick: vi.fn() }));
vi.mock("@/lib/nativePlatform", () => ({ isNativeApp: () => shell.native }));
vi.mock("@/lib/nativeCamera", () => ({ pickNativePhoto: shell.pick }));
vi.mock("@/lib/momentDraft", async () => {
  const actual = await vi.importActual<typeof import("@/lib/momentDraft")>("@/lib/momentDraft");
  return {
    ...actual,
    loadMomentDraft: async () => null,
    saveMomentDraft: async () => undefined,
    deleteMomentDraft: async () => undefined,
  };
});

const fitMomentPhoto = vi.fn();
vi.mock("@/lib/momentPhotoFit", () => ({ fitMomentPhoto: (...args: unknown[]) => fitMomentPhoto(...args) }));

type Call = { url: string; init: RequestInit };
const calls: Call[] = [];
let answer: (call: Call) => Response = () => new Response("{}", { status: 500 });
vi.mock("@/lib/authedFetch", () => ({
  authedActionFetch: async (url: string, init: RequestInit) => {
    const call = { url, init };
    calls.push(call);
    return answer(call);
  },
}));

import MomentCapture from "@/components/moment/MomentCapture";
import { defined } from "@/__tests__/helpers/defined";
import { jpegFile } from "@/__tests__/helpers/jpegFile";

function textFileNamedJpeg(name = "night.jpg"): File {
  return new File([new TextEncoder().encode("hello, this is text, not a photo")], name, { type: "image/jpeg" });
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

let container: HTMLDivElement;
let root: Root | null = null;

async function settle(rounds = 6): Promise<void> {
  for (let index = 0; index < rounds; index += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function mount(): Promise<void> {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(createElement(MomentCapture));
  });
  await settle();
}

function input(): HTMLInputElement {
  const element = container.querySelector<HTMLInputElement>("#moment-photo-file");
  if (!element) throw new Error("picker input missing");
  return element;
}

async function choose(...files: File[]): Promise<void> {
  const element = input();
  Object.defineProperty(element, "files", { configurable: true, value: files });
  await act(async () => {
    element.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await settle();
}

function status(): string {
  return container.querySelector(".momentStatus span")?.textContent ?? "";
}

function previews(): number {
  return container.querySelectorAll("figure.momentMedia").length;
}

async function save(): Promise<void> {
  const form = container.querySelector<HTMLFormElement>("form.momentComposer");
  if (!form) throw new Error("composer form missing");
  await act(async () => {
    form.requestSubmit();
  });
  await settle(10);
}

beforeEach(() => {
  shell.native = false;
  shell.pick.mockReset();
  calls.length = 0;
  fitMomentPhoto.mockReset();
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }),
  });
  let counter = 0;
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: () => `blob:preview-${counter++}` });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: () => undefined });
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container.remove();
});

describe("the Moment pub", () => {
  it("saves the selected pub ID and shows its name", async () => {
    answer = ({ url }) => url === "/api/night-memories"
      ? json({ memory: { id: "mem-1" } }, 201)
      : json({ moment: { id: "moment-1" } }, 201);
    await mount();
    await choose(jpegFile("night.jpg"));
    const choosePub = [...container.querySelectorAll("button")].find((button) => button.textContent === "Choose a pub");
    await act(async () => choosePub!.click());
    const pub = [...container.querySelectorAll("button")].find((button) => button.textContent === "The Blackfriar");
    await act(async () => pub!.click());
    expect(container.textContent).toContain("The Blackfriar");
    await save();
    const sent = calls.find((call) => call.url.includes("/moments"))?.init.body;
    expect(sent).toBeInstanceOf(FormData);
    expect((sent as FormData).get("venueId")).toBe("venue-123");
  });
});

describe("what the composer admits", () => {
  it("offers the photo library and an iPhone's HEIC, not the camera alone", async () => {
    await mount();
    expect(input().hasAttribute("capture")).toBe(false);
    expect(input().accept.split(",")).toEqual(expect.arrayContaining(["image/jpeg", "image/heic"]));
  });

  it("refuses a text file named .jpg by its bytes, before it reaches the draft", async () => {
    await mount();
    await choose(textFileNamedJpeg());
    expect(previews()).toBe(0);
    expect(status()).toBe("That file is not a photo. Choose a JPEG, PNG, WebP or HEIC.");
    expect(fitMomentPhoto).not.toHaveBeenCalled();
  });

  it("keeps a real JPEG under the wire limit byte for byte", async () => {
    await mount();
    await choose(jpegFile("night.jpg"));
    expect(previews()).toBe(1);
    expect(status()).toBe("Photo added. It's still private.");
    expect(fitMomentPhoto).not.toHaveBeenCalled();
  });

  it("hands a heavy JPEG to the fit and keeps what comes back", async () => {
    // The battle test's fixture weight; the fit is doubled because jsdom has
    // no canvas, and its own ladder is __tests__/momentPhotoFit.test.ts.
    fitMomentPhoto.mockResolvedValue({ outcome: "fitted", file: jpegFile("mid.jpg", 2048), attempt: { longEdge: 2048, quality: 0.86 }, attempts: 4 });
    await mount();
    await choose(jpegFile("mid.jpg", 8_060_438));
    expect(fitMomentPhoto).toHaveBeenCalledTimes(1);
    expect(previews()).toBe(1);
    expect(status()).toBe("Photo added. It's still private.");
  });
});

describe("two quick selections", () => {
  type Fit = { outcome: "fitted"; file: File; attempt: { longEdge: number; quality: number }; attempts: number };
  const fitted = (name: string): Fit => ({ outcome: "fitted", file: jpegFile(name, 2048), attempt: { longEdge: 2048, quality: 0.86 }, attempts: 1 });
  const saveButton = () => container.querySelector<HTMLButtonElement>("button.momentSave")!;

  it("keeps both photos and holds Save until the last one is read", async () => {
    const reads: Array<(value: Fit) => void> = [];
    fitMomentPhoto.mockImplementation(() => new Promise<Fit>((resolve) => { reads.push(resolve); }));
    await mount();
    await choose(jpegFile("slow.jpg", 8_060_438));
    await choose(jpegFile("quick.jpg"));
    const heldWhileReading = saveButton().disabled;
    await act(async () => { defined(reads[0])(fitted("slow.jpg")); });
    await settle();
    expect(previews()).toBe(2);
    expect(status()).toBe("2 photos added. They're still private.");
    expect(heldWhileReading).toBe(true);
    expect(saveButton().disabled).toBe(false);
  });
});

describe("a refused photo does not mint a second Memory", () => {
  it("keeps the Memory id across a refusal about the photo and re-saves into it", async () => {
    let momentWrites = 0;
    answer = ({ url }) => {
      if (url === "/api/night-memories") return json({ memory: { id: "mem-1" } }, 201);
      momentWrites += 1;
      return momentWrites === 1
        ? json({ error: "Photo must be a valid, uncorrupted image.", code: "INVALID_REQUEST", retryable: false }, 400)
        : json({ moment: { id: `moment-${momentWrites}` } }, 201);
    };
    await mount();
    await choose(jpegFile("corrupt-inside.jpg"));
    await save();

    const memoryPosts = () => calls.filter((call) => call.url === "/api/night-memories");
    expect(memoryPosts()).toHaveLength(1);
    expect(status()).toBe("Photo must be a valid, uncorrupted image.");
    expect(previews()).toBe(1);

    // Remove the refused file, add a good one, save again.
    const remove = container.querySelector<HTMLButtonElement>('button[aria-label^="Remove"]');
    await act(async () => { remove?.click(); });
    await settle();
    await choose(jpegFile("good.jpg"));
    await save();

    expect(memoryPosts()).toHaveLength(1);
    const momentPosts = calls.filter((call) => call.url.startsWith("/api/night-memories/mem-1/moments"));
    expect(momentPosts).toHaveLength(2);
    expect(status()).toBe("Moment saved privately. You decide if it becomes a Story.");
  });

  it("drops the Memory id only when the refusal is about the Memory", async () => {
    let memoriesMinted = 0;
    answer = ({ url }) => {
      if (url === "/api/night-memories") {
        memoriesMinted += 1;
        return json({ memory: { id: `mem-${memoriesMinted}` } }, 201);
      }
      return url.includes("mem-1")
        ? json({ error: "That Memory cannot accept this Moment.", code: "NIGHT_MEMORY_REFUSED", retryable: false }, 400)
        : json({ moment: { id: "moment-1" } }, 201);
    };
    await mount();
    await choose(jpegFile("night.jpg"));
    await save();
    expect(memoriesMinted).toBe(1);
    expect(status()).toBe("That Memory cannot accept this Moment.");
    await save();
    expect(memoriesMinted).toBe(2);
    expect(status()).toBe("Moment saved privately. You decide if it becomes a Story.");
  });
});

describe("removing photos", () => {
  it("removes two photos in one tick, not just the last one", async () => {
    await mount();
    await choose(jpegFile("one.jpg"), jpegFile("two.jpg"), jpegFile("three.jpg"));
    expect(previews()).toBe(3);
    const removes = Array.from(container.querySelectorAll<HTMLButtonElement>('button[aria-label^="Remove"]'));
    await act(async () => {
      defined(removes[0]).click();
      defined(removes[1]).click();
    });
    await settle();
    expect(previews()).toBe(1);
    expect(container.querySelector('button[aria-label="Remove three.jpg"]')).not.toBeNull();
  });
});

describe("the Moment native picker", () => {
  it.each([
    ["blocked", "Turn the camera on in Settings, or choose a library photo."],
    ["failed", "Selected photo unreadable."],
  ])("shows %s guidance without changing the draft", async (outcome, message) => {
    shell.native = true;
    shell.pick.mockResolvedValue({ outcome, message });
    await mount();
    await act(async () => container.querySelector<HTMLLabelElement>(".momentMediaPicker")!.click());
    expect(shell.pick).toHaveBeenCalledWith("moment");
    expect(status()).toBe(message);
    expect(previews()).toBe(0);
    expect(calls).toHaveLength(0);
  });

  it("keeps cancellation silent and leaves the draft unchanged", async () => {
    shell.native = true;
    shell.pick.mockResolvedValue({ outcome: "cancelled" });
    await mount();
    const before = status();
    await act(async () => container.querySelector<HTMLLabelElement>(".momentMediaPicker")!.click());
    expect(status()).toBe(before);
    expect(previews()).toBe(0);
    expect(calls).toHaveLength(0);
  });

  it("adds a chosen native photo to the private draft", async () => {
    shell.native = true;
    shell.pick.mockResolvedValue({ outcome: "chosen", file: jpegFile("moment-1.jpg") });
    await mount();
    await act(async () => container.querySelector<HTMLLabelElement>(".momentMediaPicker")!.click());
    await expect.poll(() => previews()).toBe(1);
    expect(status()).toBe("Photo added. It's still private.");
    expect(calls).toHaveLength(0);
  });
});
