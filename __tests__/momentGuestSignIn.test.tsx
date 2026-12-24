// @vitest-environment jsdom

// A guest's Moment through its own sign-in, on the real draft storage. The
// account-switch protections are __tests__/momentCaptureIntake.test.tsx.

import { act, createElement } from "react";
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

async function choose(...files: File[]): Promise<void> {
  const field = container.querySelector<HTMLInputElement>("#moment-photo-file")!;
  Object.defineProperty(field, "files", { configurable: true, value: files });
  await act(async () => { field.dispatchEvent(new Event("change", { bubbles: true })); });
  await vi.waitFor(() => pass());
}

const tapPicker = () => act(async () => container.querySelector<HTMLLabelElement>(".momentMediaPicker")!.click());

async function press(label: string): Promise<void> {
  await act(async () => button(label)!.click());
  await pass();
}

const arrive = (...names: string[]) => expect.poll(async () => { await pass(); return photos(); }).toEqual(names);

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
  database.failPut = quota;
  await choose(jpegFile("only-copy.jpg"));
  await arrive("only-copy.jpg");
  await identify("host");
  expect(photos()).toEqual(["only-copy.jpg"]);
  expect(status()).toContain("This device couldn't keep your latest changes");

  database.failPut = null;
  await press("Try again");
  await arrive("only-copy.jpg");
  expect(status()).toBe("Your unfinished Moment is back.");
  expect((await loadMomentDraft("host"))?.media).toHaveLength(1);
});

it("keeps words typed just before leaving the page", async () => {
  await open();
  await type("Last words");
  await leave();
  await identify("host");
  await open();
  expect(caption().value).toBe("Last words");
});

it("resumes photos still unread when a provider sign-in replaces the page", async () => {
  fitMomentPhoto
    .mockResolvedValueOnce({ outcome: "fitted", file: jpegFile("one.jpg", 2048) })
    .mockReturnValueOnce(Promise.withResolvers<unknown>().promise);
  await open();
  await choose(jpegFile("one.jpg", HEAVY), jpegFile("two.jpg", HEAVY), jpegFile("three.jpg"));
  await vi.waitFor(async () => { await pass(); expect(fitMomentPhoto).toHaveBeenCalledTimes(2); });
  await type("Fresh words");
  await act(async () => { caption().focus(); caption().blur(); });
  const left = await loadMomentDraft("guest");
  expect(left?.caption).toBe("Fresh words");
  expect(left?.media.map((item) => item.name)).toEqual(["one.jpg"]);

  // The old document is gone: nothing it held in memory comes along.
  await leave();
  fitMomentPhoto.mockResolvedValue({ outcome: "fitted", file: jpegFile("two.jpg", 2048) });
  await identify("host");
  await open();
  await arrive("one.jpg", "two.jpg", "three.jpg");
  expect(caption().value).toBe("Fresh words");
  await type("Fresh words, and more");
  await autosave();
  expect((await loadMomentDraft("host"))?.media).toHaveLength(3);
  expect(await loadMomentDraft("guest")).toBeNull();
});

it("keeps a photo finished as the page is replaced, before any autosave", async () => {
  fitMomentPhoto.mockResolvedValue({ outcome: "fitted", file: jpegFile("one.jpg", 2048) });
  await open();
  await choose(jpegFile("one.jpg", HEAVY));
  await arrive("one.jpg");
  expect((await loadMomentDraft("guest"))?.media).toHaveLength(1);
});

it.each([
  ["between this tab's two reads", 2],
  ["just before this tab's claim", 3],
])("shows the account's draft when another tab moves the guest's %s", async (_label, moment) => {
  await saveMomentDraft(stored("guest", "Under the arches", "guest.jpg"));
  const guest = (await loadMomentDraft("guest"))!;
  const transaction = FakeFactory.prototype.open;
  let reads = 0;
  vi.spyOn(database, "open").mockImplementation(function (this: FakeFactory, name: string) {
    reads += 1;
    if (reads === moment) {
      const rows = database.databases.get(name)!.stores.get("drafts")!;
      rows.delete("guest");
      rows.set("host", { ...guest, ownerKey: "host" });
    }
    return transaction.call(database, name);
  });
  await identify("host");
  await open();
  expect(photos()).toEqual(["guest.jpg"]);
  expect(status()).toBe("Your unfinished Moment is back.");
  expect(button("Bring it back")).toBeUndefined();
});

it("keeps an account's last words when sign-out is tapped straight after typing", async () => {
  await identify("host");
  await open();
  await type("Last words");
  await act(async () => { caption().focus(); caption().blur(); });
  await identify(null);
  expect((await loadMomentDraft("host"))?.caption).toBe("Last words");
  expect(caption().value).toBe("");
});

it("makes a second account ask for a guest's work that was moving to the first", async () => {
  fitMomentPhoto
    .mockResolvedValueOnce({ outcome: "fitted", file: jpegFile("one.jpg", 2048) })
    .mockReturnValueOnce(Promise.withResolvers<unknown>().promise);
  await open();
  await type("Guest words");
  await choose(jpegFile("one.jpg", HEAVY), jpegFile("two.jpg", HEAVY));
  await arrive("one.jpg");
  await identify("host");
  // The provider and React's user change together here, before the first account can claim.
  await act(async () => {
    setProviderIdentity("supabase", "second");
    auth.user = { id: "second" };
    root?.render(createElement(MomentCapture));
  });
  await autosave();
  expect(photos()).toEqual([]);
  expect(caption().value).toBe("");
  expect(await loadMomentDraft("second")).toBeNull();
  await press("Bring it back");
  expect(photos()).toEqual(["one.jpg"]);
  expect(caption().value).toBe("Guest words");
});

it("reads the rest when one photo is refused, and still says why", async () => {
  await open();
  await choose(jpegFile("one.jpg"), new File(["not a photo"], "two.jpg", { type: "image/jpeg" }), jpegFile("three.jpg"));
  await arrive("one.jpg", "three.jpg");
  expect(status()).toBe("That file is not a photo. Choose a JPEG, PNG, WebP or HEIC.");
});

it("gives up on a stored photo that never finishes reading", async () => {
  fitMomentPhoto.mockReturnValue(Promise.withResolvers<unknown>().promise);
  await open();
  await choose(jpegFile("poison.jpg", HEAVY));
  for (let visit = 0; visit < 3; visit += 1) {
    await leave();
    await open();
  }
  expect(caption().disabled).toBe(false);
  expect(fitMomentPhoto).toHaveBeenCalledTimes(3);
  expect(status()).toBe("We couldn't finish reading 1 photo. Choose it again.");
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
