// @vitest-environment jsdom

import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({
  submit: vi.fn(),
  native: false,
  pickNativePhoto: vi.fn(),
}));

vi.mock("@/components/auth/authContext", () => ({
  useAuth: () => ({
    user: null, session: null, loading: false, configured: false,
    handle: null, identityResolved: true, getCurrentUserId: () => null,
  }),
}));
vi.mock("@/components/identity/ContributionGateDialog", () => ({
  useContributionGate: () => ({
    requestContribution: async (action: (auth: { accessToken: string }) => unknown) =>
      action({ accessToken: "test-token" }),
    contributionGateDialog: null,
  }),
}));
vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));
vi.mock("@/components/map/PriceContributionImpact", () => ({ default: () => null }));
vi.mock("@/lib/nativePlatform", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/nativePlatform")>(),
  isNativeApp: () => io.native,
}));
vi.mock("@/lib/nativeCamera", () => ({ pickNativePhoto: io.pickNativePhoto }));

import VenuePriceSubmit from "@/components/map/VenuePriceSubmit";
import { usePintDrops, type PintDropsState, type PhotoSlotName } from "@/components/map/usePintDrops";
import type { CommunityPricesState } from "@/components/map/useCommunityPrices";
import { PHOTO_PICK_MAX_BYTES, UPLOAD_PHOTO_MAX_BYTES } from "@/lib/uploadBodyLimit";
import {
  BILL_READY_LINE,
  PINT_PHOTO_FUN_LINE,
  OPTIONAL_BILL_LINE,
} from "@/lib/pintDropReceipt";

let container: HTMLDivElement;
let root: Root;
let drops: PintDropsState;

function photo(size: number): File {
  return new File([new Uint8Array(size)], "bill.jpg", { type: "image/jpeg" });
}

function DropProbe() {
  const state = usePintDrops();
  useEffect(() => { drops = state; }, [state]);
  return null;
}

const control = (slot: "receipt" | "pint") => container.querySelector(`[data-testid=${slot}-photo]`)!;
const button = (slot: "receipt" | "pint", name: string) =>
  Array.from(control(slot).querySelectorAll("button")).find(({ textContent }) => textContent === name);

async function choose(slot: "receipt" | "pint", file: File, source: "camera" | "library" = "library"): Promise<void> {
  if (io.native) {
    io.pickNativePhoto.mockResolvedValue({ outcome: "chosen", file });
    const opener = button(slot, source === "camera" ? "Take a photo" : "Choose a saved photo");
    if (!opener) throw new Error("Photo button did not render");
    await act(async () => { opener.click(); });
    expect(io.pickNativePhoto).toHaveBeenLastCalledWith("pint", source);
  } else {
    const input = control(slot).querySelector<HTMLInputElement>(`input[data-photo-source=${source}]`);
    if (!input) throw new Error("Photo input did not render");
    expect(input.getAttribute("capture")).toBe(source === "camera" ? "environment" : null);
    const opened = vi.spyOn(input, "click").mockReturnValue();
    await act(async () => { button(slot, source === "camera" ? "Take a photo" : "Choose a saved photo")!.click(); });
    expect(opened).toHaveBeenCalledOnce();
    opened.mockRestore();
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    Object.defineProperty(input, "value", { value: "bill.jpg", writable: true, configurable: true });
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(input.value).toBe("");
  }
}

beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  sessionStorage.clear();
  io.native = false;
  io.submit.mockReset();
  io.pickNativePhoto.mockReset();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ drops: [] }) }));
  vi.stubGlobal("URL", Object.assign(class extends URL {}, {
    createObjectURL: vi.fn().mockReturnValue("blob:photo"),
    revokeObjectURL: vi.fn(),
  }));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("the full Pint Drop composer photo boundary", () => {
  it.each<PhotoSlotName>(["pint", "venue", "receipt"])("refuses oversized %s photos without replacing the accepted slot", async (slot) => {
    await act(async () => { root.render(createElement(DropProbe)); });
    const accepted = photo(2 * UPLOAD_PHOTO_MAX_BYTES);
    await act(async () => { drops.pickPhoto(slot, accepted, null); });
    expect(drops[`${slot}Photo`]?.file).toBe(accepted);
    expect(drops.dropMsg).toBeNull();

    const input = document.createElement("input");
    input.value = "selected-file";
    await act(async () => { drops.pickPhoto(slot, photo(PHOTO_PICK_MAX_BYTES + 1), input); });
    expect(drops.dropMsg).toMatchObject({ ok: false, text: "Each photo must be under 30\u00a0MB." });
    expect(drops[`${slot}Photo`]?.file).toBe(accepted);
    expect(input.value).toBe("");
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);

    await act(async () => { drops.removePhoto(slot); });
    expect(drops[`${slot}Photo`]).toBeNull();
    await act(async () => { drops.pickPhoto(slot, accepted, null); });
    expect(drops.dropMsg).toBeNull();
    expect(drops[`${slot}Photo`]?.file).toBe(accepted);
  });
});

describe.each([false, true])("the quick price composer with native=%s", (native) => {
  beforeEach(async () => {
    io.native = native;
    const communityPrices = {
      byVenueId: new Map(), signalsByVenueId: new Map(), freshestByVenueId: new Map(),
      venuePriceStatus: new Map(), submit: io.submit, submitting: false,
    } as unknown as CommunityPricesState;
    await act(async () => {
      root.render(createElement(VenuePriceSubmit, {
        venueId: "venue-test", venueName: "The Test Arms", communityPrices,
      }));
    });
    const price = container.querySelector<HTMLButtonElement>(".vpsubQuickChip");
    if (!price) throw new Error("Price chip did not render");
    await act(async () => { price.click(); });
  });

  it("offers the camera and the saved photos for each photo, and removes each on its own", async () => {
    const why = () => Array.from(container.querySelectorAll(".photoChoiceWhy"), (line) => line.textContent);
    const names = (slot: "receipt" | "pint") =>
      Array.from(control(slot).querySelectorAll("button"), ({ textContent }) => textContent);
    const both = ["Take a photo", "Choose a saved photo"];
    expect(why()).toEqual([OPTIONAL_BILL_LINE, PINT_PHOTO_FUN_LINE]);
    expect(names("receipt")).toEqual(both);
    expect(names("pint")).toEqual(both);

    const accepted = photo(2 * UPLOAD_PHOTO_MAX_BYTES);
    await choose("receipt", accepted, "camera");
    expect(control("receipt").textContent).toContain(BILL_READY_LINE);
    expect(names("receipt")).toEqual(["Remove"]);
    expect(why()).toEqual([PINT_PHOTO_FUN_LINE]);
    expect(names("pint")).toEqual(both);

    await choose("pint", accepted);
    expect(names("pint")).toEqual(["Remove"]);
    await act(async () => { button("pint", "Remove")!.click(); });
    expect(names("pint")).toEqual(both);
    expect(names("receipt")).toEqual(["Remove"]);

    await act(async () => { button("receipt", "Remove")!.click(); });
    expect(names("receipt")).toEqual(both);
    expect(container.querySelector<HTMLButtonElement>(".vpsubLog")?.disabled).toBe(false);
  });

  it.each(["receipt", "pint"] as const)("refuses an oversized %s and recovers when a supported photo is chosen", async (slot) => {
    const accepted = photo(2 * UPLOAD_PHOTO_MAX_BYTES);
    if (slot === "pint") await choose("receipt", accepted);
    await choose(slot, photo(PHOTO_PICK_MAX_BYTES + 1));
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("Each photo must be under 30\u00a0MB.");
    expect(button(slot, "Remove")).toBeUndefined();
    expect(container.querySelector<HTMLButtonElement>(".vpsubLog")?.disabled).toBe(false);
    expect(io.submit).not.toHaveBeenCalled();

    await choose(slot, accepted);
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.querySelector<HTMLButtonElement>(".vpsubLog")?.disabled).toBe(false);
    io.submit.mockResolvedValue({ ok: true, attribution: { status: "credited", handle: "alice" }, price: null });
    const submit = container.querySelector<HTMLButtonElement>(".vpsubLog")!;
    await act(async () => { submit.click(); });
    expect(io.submit).toHaveBeenCalledWith(expect.objectContaining({
      venueId: "venue-test", receiptPhoto: accepted,
      ...(slot === "pint" ? { pintPhoto: accepted } : {}),
    }), { accessToken: "test-token" });
  });
});
