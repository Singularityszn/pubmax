// @vitest-environment jsdom

// A guest's Moment through its own sign-in, on the real draft storage. The
// account-switch protections are __tests__/momentCaptureIntake.test.tsx.

import { act, Activity, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const auth = vi.hoisted(() => ({ user: null as { id: string } | null, loading: false }));
const shell = vi.hoisted(() => ({ native: false, pick: vi.fn() }));
const fitMomentPhoto = vi.hoisted(() => vi.fn());

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ prefetch: () => Promise.resolve(), push: () => undefined, replace: () => undefined }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/link", () => ({ default: ({ children }: { children: React.ReactNode }) => createElement("a", null, children) }));
vi.mock("next/image", () => ({ default: ({ src, alt }: { src: string; alt: string }) => createElement("img", { src, alt }) }));
vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));
vi.mock("@/components/auth/SignInButton", () => ({ default: () => null }));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => auth }));
vi.mock("@/components/auth/useViewerSession", () => ({
  useViewerSession: () => ({ signedIn: Boolean(auth.user), signedOut: !auth.user && !auth.loading, unresolved: auth.loading }),
}));
vi.mock("@/lib/analytics", () => ({ trackEvent: () => undefined }));
vi.mock("@/lib/identityNudge", () => ({ recordMomentNudgeTrigger: () => undefined }));
vi.mock("@/lib/nativePlatform", () => ({ isNativeApp: () => shell.native }));
vi.mock("@/lib/nativeCamera", () => ({ pickNativePhoto: shell.pick }));
vi.mock("@/lib/momentPhotoFit", () => ({ fitMomentPhoto }));
vi.mock("@/lib/authedFetch", () => ({ authedActionFetch: async () => new Response("{}", { status: 500 }) }));

import MomentCapture from "@/components/moment/MomentCapture";
import { FakeFactory, useIndexedDb } from "@/__tests__/helpers/fakeDraftDb";
import { jpegFile } from "@/__tests__/helpers/jpegFile";
import { setProviderIdentity } from "@/lib/authProviderRevision";
import { claimGuestMomentDraft, createMomentDraft, loadMomentDraft, saveMomentDraft, type MomentDraftV1 } from "@/lib/momentDraft";

const quota = () => new DOMException("Quota exceeded", "QuotaExceededError");
const HEAVY = 8_060_438;

let database: FakeFactory;
let container: HTMLDivElement;
let root: Root | null = null;

function stored(ownerKey: string, caption: string, photoName?: string): MomentDraftV1 {
  return {
    ...createMomentDraft(ownerKey, `draft-${caption}`),
    caption,
    revision: 3,
    media: photoName ? [{
      id: photoName, type: "image", name: photoName, mimeType: "image/jpeg", size: 100, blob: jpegFile(photoName),
      objectUrl: null, width: null, height: null, focalX: 0.5, focalY: 0.5, alt: "",
    }] : [],
  };
}

const pass = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const autosave = () => pass(350);
const caption = () => container.querySelector<HTMLTextAreaElement>(".momentFields textarea")!;
const status = () => container.querySelector(".momentStatus span")?.textContent ?? "";
const button = (label: string) => [...container.querySelectorAll("button")].find((item) => item.textContent === label);
const photos = () => [...container.querySelectorAll('button[aria-label^="Remove "]')]
  .map((item) => item.getAttribute("aria-label")!.replace("Remove ", ""));

async function open(): Promise<void> {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root!.render(createElement(MomentCapture)));
  await pass();
}

async function leave(): Promise<void> {
  await act(async () => root?.unmount());
  root = null;
  container.remove();
}

/** The provider answers a render before React's user does. */
async function identify(userId: string | null): Promise<void> {
  await act(async () => { setProviderIdentity("supabase", userId); });
  await act(async () => {
    auth.user = userId ? { id: userId } : null;
    auth.loading = false;
    root?.render(createElement(MomentCapture));
  });
  await pass();
}

async function type(words: string): Promise<void> {
  const field = caption();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, words);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function choose(file: File): Promise<void> {
  const field = container.querySelector<HTMLInputElement>("#moment-photo-file")!;
  Object.defineProperty(field, "files", { configurable: true, value: [file] });
  await act(async () => { field.dispatchEvent(new Event("change", { bubbles: true })); });
  await vi.waitFor(() => pass());
}

const tapPicker = () => act(async () => container.querySelector<HTMLLabelElement>(".momentMediaPicker")!.click());

async function press(label: string): Promise<void> {
  await act(async () => button(label)!.click());
  await pass();
}

const arrive = (photo: string) => expect.poll(async () => { await pass(); return photos(); }).toEqual([photo]);

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  localStorage.clear();
  database = new FakeFactory();
  useIndexedDb(database);
  auth.user = null;
  auth.loading = false;
  setProviderIdentity("supabase", null);
  shell.native = false;
  shell.pick.mockReset();
  fitMomentPhoto.mockReset();
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }),
  });
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: () => "blob:preview" });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: () => undefined });
});

afterEach(async () => {
  await leave();
  vi.useRealTimers();
  useIndexedDb(null);
});

it("leaves no blank behind a failed move, and brings the photo back on a reopen or a retry", async () => {
  await saveMomentDraft(stored("guest", "Under the arches", "guest.jpg"));
  await open();
  database.failPut = (row) => row.ownerKey === "host" ? quota() : null;
  await identify("host");
  await autosave();
  expect(status()).toBe("Your Moment is still on this device, but we couldn't move it into your account.");
  expect(await loadMomentDraft("host")).toBeNull();

  await leave();
  await open();
  await press("Bring it back");
  expect(photos()).toEqual([]);
  expect((await loadMomentDraft("guest"))?.media).toHaveLength(1);

  database.failPut = null;
  await press("Bring it back");
  expect(photos()).toEqual(["guest.jpg"]);
  expect(caption().value).toBe("Under the arches");
  expect(button("Bring it back")).toBeUndefined();
  expect(await loadMomentDraft("guest")).toBeNull();
});

it("does not take a replacement guest draft on a retry", async () => {
  await saveMomentDraft(stored("guest", "First", "first.jpg"));
  await open();
  database.failPut = (row) => row.ownerKey === "host" ? quota() : null;
  await identify("host");
  database.failPut = null;
  await saveMomentDraft(stored("guest", "Someone else", "second.jpg"));
  await press("Bring it back");
  expect(photos()).toEqual([]);
  expect((await loadMomentDraft("guest"))?.caption).toBe("Someone else");
  expect(await loadMomentDraft("host")).toBeNull();
});

it("keeps an account draft until it is cleared, then brings the guest's back", async () => {
  await saveMomentDraft(stored("guest", "Guest words", "guest.jpg"));
  await saveMomentDraft(stored("host", "Account words"));
  await open();
  await identify("host");
  await press("Bring it back");
  expect(caption().value).toBe("Account words");
  await type("");
  await press("Bring it back");
  expect(caption().value).toBe("Guest words");
  expect(photos()).toEqual(["guest.jpg"]);
});

it("takes nothing until the session answers, then takes the photo", async () => {
  auth.loading = true;
  shell.native = true;
  shell.pick.mockResolvedValue({ outcome: "chosen", file: jpegFile("shot.jpg") });
  await open();
  await tapPicker();
  expect(shell.pick).not.toHaveBeenCalled();
  expect(caption().disabled).toBe(true);
  expect(status()).toBe("Getting your Moment ready...");

  await identify("host");
  expect(caption().disabled).toBe(false);
  await tapPicker();
  await arrive("shot.jpg");
});

it.each(["native picker", "resize"])("keeps the latest words and a photo still in the %s", async (step) => {
  const pending = Promise.withResolvers<unknown>();
  await open();
  if (step === "resize") {
    fitMomentPhoto.mockReturnValueOnce(pending.promise);
    await choose(jpegFile("late.jpg", HEAVY));
    await vi.waitFor(() => expect(fitMomentPhoto).toHaveBeenCalled());
  } else {
    shell.native = true;
    shell.pick.mockReturnValueOnce(pending.promise);
    await tapPicker();
  }
  await type("Newest words");
  await identify("host");
  expect(status()).toBe("Moving this Moment into your account...");

  const file = jpegFile("late.jpg", 2048);
  await act(async () => pending.resolve(step === "resize" ? { outcome: "fitted", file } : { outcome: "chosen", file }));
  await arrive("late.jpg");
  await expect.poll(async () => { await pass(); return (await loadMomentDraft("host"))?.media.length; }).toBe(1);
  expect(caption().value).toBe("Newest words");
  expect(await loadMomentDraft("guest")).toBeNull();
});

it("drops a guest's pending photo when a second account replaces the first", async () => {
  const pending = Promise.withResolvers<unknown>();
  fitMomentPhoto.mockReturnValueOnce(pending.promise);
  await open();
  await choose(jpegFile("late.jpg", HEAVY));
  await vi.waitFor(() => expect(fitMomentPhoto).toHaveBeenCalled());
  await identify("host");
  await identify("second");
  await act(async () => pending.resolve({ outcome: "fitted", file: jpegFile("late.jpg", 2048) }));
  await autosave();
  expect(photos()).toEqual([]);
  expect(await loadMomentDraft("second")).toBeNull();
});

it("holds the only copy on screen when the device cannot keep it, and moves it on a retry", async () => {
  await open();
  await choose(jpegFile("only-copy.jpg"));
  await arrive("only-copy.jpg");
  database.failPut = quota;
  await identify("host");
  expect(photos()).toEqual(["only-copy.jpg"]);
  expect(status()).toContain("This device couldn't keep your latest changes");

  database.failPut = null;
  await press("Try again");
  await arrive("only-copy.jpg");
  expect(status()).toBe("Your unfinished Moment is back.");
  expect((await loadMomentDraft("host"))?.media).toHaveLength(1);
});

it("keeps words typed just before leaving for the sign-in page", async () => {
  await open();
  await type("Last words");
  await leave();
  await identify("host");
  await open();
  expect(caption().value).toBe("Last words");
});

it("keeps a photo that finishes resizing on the sign-in page, and nothing over a newer draft", async () => {
  for (const newer of [false, true]) {
    await saveMomentDraft(stored("guest", "Under the arches"));
    const pending = Promise.withResolvers<unknown>();
    fitMomentPhoto.mockClear().mockReturnValueOnce(pending.promise);
    await open();
    await choose(jpegFile("late.jpg", HEAVY));
    await vi.waitFor(() => expect(fitMomentPhoto).toHaveBeenCalled());
    await leave();
    if (newer) await saveMomentDraft({ ...stored("guest", "Written since"), revision: 4 });
    await act(async () => pending.resolve({ outcome: "fitted", file: jpegFile("late.jpg", 2048) }));
    await pass();
    const kept = await loadMomentDraft("guest");
    expect(kept?.caption).toBe(newer ? "Written since" : "Under the arches");
    expect(kept?.media).toHaveLength(newer ? 0 : 1);
  }
});

it("takes over after the composer was hidden mid-resize and shown again signed in", async () => {
  const pending = Promise.withResolvers<unknown>();
  fitMomentPhoto.mockReturnValueOnce(pending.promise);
  const render = (mode: "visible" | "hidden") => act(async () => {
    root!.render(createElement(Activity, { mode }, createElement(MomentCapture)));
  });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await render("visible");
  await pass();
  await choose(jpegFile("late.jpg", HEAVY));
  await vi.waitFor(() => expect(fitMomentPhoto).toHaveBeenCalled());
  await render("hidden");
  await act(async () => pending.resolve({ outcome: "fitted", file: jpegFile("late.jpg", 2048) }));
  await pass();
  auth.user = { id: "host" };
  await act(async () => { setProviderIdentity("supabase", "host"); });
  await render("visible");
  await arrive("late.jpg");
  await vi.waitFor(async () => { await pass(); expect(caption().disabled).toBe(false); });
  expect((await loadMomentDraft("host"))?.media).toHaveLength(1);
  expect(await loadMomentDraft("guest")).toBeNull();
});

it("does not write the guest copy back after a sign-in link's own tab claimed it", async () => {
  await saveMomentDraft(stored("guest", "Under the arches", "guest.jpg"));
  await open();
  await autosave();
  await claimGuestMomentDraft("host", (await loadMomentDraft("guest"))!);
  await identify("host");
  expect(photos()).toEqual(["guest.jpg"]);
  expect(button("Bring it back")).toBeUndefined();
  expect(await loadMomentDraft("guest")).toBeNull();
});
