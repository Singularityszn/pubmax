// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_NIGHT_PROFILE_INPUT, type NightProfileInput } from "@/lib/nightProfile";
import { mirrorAccountNightProfileToDevice, readDeviceNightDrink, readDeviceNightProfile, writeDeviceNightContext, writeDeviceNightProfile } from "@/lib/nightProfileClient";
import { bindDeviceAccountOwner, clearDeviceAccountArtifacts, releaseDeviceAccountOwner } from "@/lib/deviceAccountIdentity";
import { savedDrinkFromProfile, savedDrinkIsShowing } from "@/lib/savedDrinkPreference";

const { profileState, authState, owners } = vi.hoisted(() => ({
  profileState: { current: { profile: null as unknown, status: "signed-out" as string } },
  authState: { current: { signedIn: true } as { signedIn: boolean; id?: string; liveId?: string | null } },
  owners: [] as Array<string | null>,
}));
vi.mock("@/lib/useSavedNightProfile", () => ({
  readSavedNightProfile: async () => profileState.current.profile,
  useSavedNightProfile: (owner: string | null) => {
    owners.push(owner);
    return owner ? profileState.current : { profile: null, status: "signed-out" };
  },
}));
vi.mock("@/components/auth/authContext", () => ({
  useAuth: () => ({
    user: authState.current.signedIn ? { id: authState.current.id ?? "11111111-1111-4111-8111-111111111111" } : null,
    session: null,
    identityResolved: true,
    providerAuthState: authState.current.signedIn ? "authenticated" : "signed-out",
    accountRevision: 1,
    getCurrentUserId: () => authState.current.liveId !== undefined ? authState.current.liveId : authState.current.signedIn ? authState.current.id ?? "11111111-1111-4111-8111-111111111111" : null,
  }),
}));

import NearMeSavedDrink from "@/components/nearme/NearMeSavedDrink";
import SavedMapChoices from "@/components/map/SavedMapChoices";
import { writeMapChosenArea } from "@/lib/mapChosenArea";

function profile(context: Partial<NightProfileInput["context"]>, cityId: NightProfileInput["cityId"] = "london") {
  return { ...DEFAULT_NIGHT_PROFILE_INPUT, cityId, context: { ...DEFAULT_NIGHT_PROFILE_INPUT.context, ...context } };
}

describe("savedDrinkFromProfile", () => {
  it("offers a saved non-pint lane and a saved zero-proof choice", () => {
    expect(savedDrinkFromProfile(profile({ drinkCategory: "wine" }), "london")).toEqual({ kind: "lane", category: "wine", label: "Wine" });
    expect(savedDrinkFromProfile(profile({ zeroProof: true, drinkCategory: "wine" }), "london")).toEqual({ kind: "zero-proof", label: "Alcohol-free" });
  });

  it("recognises saved pints and ignores a missing choice, another city or no profile", () => {
    expect(savedDrinkFromProfile(profile({ drinkCategory: "beer" }), "london")).toEqual({ kind: "lane", category: "beer", label: "Pints" });
    expect(savedDrinkFromProfile(profile({ drinkCategory: null }), "london")).toBeNull();
    expect(savedDrinkFromProfile(profile({ drinkCategory: "wine" }, "manchester"), "london")).toBeNull();
    expect(savedDrinkFromProfile(null, "london")).toBeNull();
  });

  it("knows when the map already shows the saved drink", () => {
    const wine = { kind: "lane", category: "wine", label: "Wine" } as const;
    expect(savedDrinkIsShowing(wine, { drinkLane: "wine", noAlcoholView: false })).toBe(true);
    expect(savedDrinkIsShowing(wine, { drinkLane: "beer", noAlcoholView: false })).toBe(false);
    expect(savedDrinkIsShowing(wine, { drinkLane: "wine", noAlcoholView: true })).toBe(false);
    const zero = { kind: "zero-proof", label: "Alcohol-free" } as const;
    expect(savedDrinkIsShowing(zero, { drinkLane: "beer", noAlcoholView: true })).toBe(true);
  });
});

describe("NearMeSavedDrink", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    authState.current = { signedIn: true };
    profileState.current = { profile: null, status: "ready" };
    localStorage.clear();
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  function render(drinkLane: "beer" | "wine", onShow = vi.fn()) {
    act(() => root.render(createElement(NearMeSavedDrink, { cityId: "london", drinkLane, noAlcoholView: false, onShow })));
    return onShow;
  }

  it("offers the saved drink and switches the map only when tapped", async () => {
    writeDeviceNightContext(profile({ drinkCategory: "wine" }).context, "london");
    profileState.current = { profile: profile({}), status: "ready" };
    const onShow = render("beer");
    expect(host.textContent).toContain("Your saved drink is Wine.");
    expect(onShow).not.toHaveBeenCalled();
    const button = [...host.querySelectorAll("button")].find((node) => node.textContent === "Show Wine on the map");
    await act(async () => button?.click());
    expect(onShow).toHaveBeenCalledWith({ kind: "lane", category: "wine", label: "Wine" });
  });

  it("offers saved pints when a different drink is showing", async () => {
    writeDeviceNightContext(profile({ drinkCategory: "beer" }).context, "london");
    const onShow = render("wine");
    expect(host.textContent).toContain("Show Pints on the map");
    await act(async () => host.querySelector("button")?.click());
    expect(onShow).toHaveBeenCalledWith({ kind: "lane", category: "beer", label: "Pints" });
  });

  it("does not apply a device drink cleared before the tap", () => {
    authState.current = { signedIn: false };
    writeDeviceNightContext(profile({ drinkCategory: "wine" }).context, "london");
    const onShow = render("beer");
    localStorage.setItem("pubmaxx.night-profile-drink.v1:device", JSON.stringify({ cityId: "london", zeroProof: false, drinkCategory: null }));
    act(() => host.querySelector("button")?.click());
    expect(onShow).not.toHaveBeenCalled();
  });

  it.each(["device", undefined])("offers Wine from a legacy device profile with source=%s", (source) => {
    localStorage.setItem("pubmaxx.night-profile.v1:device", JSON.stringify({
      version: 1,
      source,
      profile: profile({ drinkCategory: "wine" }),
    }));
    authState.current = { signedIn: false };
    render("beer");
    expect(host.textContent).toContain("Your saved drink is Wine.");
  });

  it.each([
    { version: 1, source: "account", profile: profile({ drinkCategory: "wine" }) },
    { version: 2, source: "device", profile: profile({ drinkCategory: "wine" }) },
    { version: 1, source: "device", profile: { ...profile({ drinkCategory: "wine" }), cityId: "unknown" } },
    { version: 1, source: "device", profile: { ...profile({}), context: { ...profile({}).context, drinkCategory: "unknown" } } },
    { version: 1, source: "device", profile: null },
  ])("does not offer an account-owned or invalid legacy drink: %j", (envelope) => {
    localStorage.setItem("pubmaxx.night-profile.v1:device", JSON.stringify(envelope));
    render("beer");
    expect(host.textContent).toBe("");
  });

  it("keeps the separate device drink ahead of the legacy choice", () => {
    writeDeviceNightContext(profile({ drinkCategory: "beer" }).context, "london");
    writeDeviceNightProfile(profile({ drinkCategory: "wine" }));
    render("beer");
    expect(host.textContent).toBe("");
  });

  it("preserves only the legacy drink before an account mirror replaces the profile", () => {
    localStorage.setItem("pubmaxx.night-profile.v1:device", JSON.stringify({
      version: 1,
      source: "device",
      profile: {
        ...profile({ drinkCategory: "wine", budget: "value" }),
        pubPalId: "11111111-1111-4111-8111-111111111111",
        voicePreference: "ptt",
        briefingPreferences: { muteAll: true, mutedAreas: [], mutedTopics: ["music"] },
      },
    }));
    mirrorAccountNightProfileToDevice({
      ...profile({ budget: "treat" }),
      createdAt: "2026-11-06T12:00:00Z",
      updatedAt: "2026-11-06T12:01:00Z",
    });
    expect(readDeviceNightProfile()?.context.budget).toBe("treat");
    releaseDeviceAccountOwner(localStorage, sessionStorage);
    expect(readDeviceNightProfile()).toBeNull();
    expect(readDeviceNightDrink()).toMatchObject({
      context: { drinkCategory: "wine", budget: "standard" },
      pubPalId: null,
      voicePreference: "off",
      briefingPreferences: { muteAll: false, mutedAreas: [], mutedTopics: [] },
    });
    authState.current = { signedIn: false };
    render("beer");
    expect(host.textContent).toContain("Your saved drink is Wine.");
  });

  it("shows nothing without a device choice or when the map already shows it", () => {
    owners.length = 0;
    profileState.current = { profile: profile({ drinkCategory: "wine" }), status: "ready" };
    render("beer");
    expect(host.textContent).toBe("");
    act(() => { writeDeviceNightContext(profile({ drinkCategory: "wine" }).context, "london"); });
    render("wine");
    expect(host.textContent).toBe("");
    localStorage.clear();
    profileState.current = { profile: null, status: "loading" };
    render("beer");
    expect(host.textContent).toBe("");
    authState.current = { signedIn: false };
    profileState.current = { profile: profile({ drinkCategory: "wine" }), status: "ready" };
    render("beer");
    expect(host.textContent).toBe("");
    expect(owners.at(-1)).toBeNull();
  });

  it.each([true, false])("waits for the account choice with signedIn=%s", (signedIn) => {
    authState.current = { signedIn };
    writeDeviceNightContext(profile({ drinkCategory: "wine" }).context, "london");
    profileState.current = { profile: null, status: "unavailable" };
    render("beer");
    expect(host.textContent).toBe(signedIn ? "" : "Your saved drink is Wine. Saved on this device.Show Wine on the map");
    profileState.current = { profile: null, status: "loading" };
    render("beer");
    expect(host.textContent).toBe(signedIn ? "" : "Your saved drink is Wine. Saved on this device.Show Wine on the map");
  });

  it("updates the offer when Plan changes the device choice", () => {
    render("beer");
    expect(host.textContent).toBe("");
    act(() => { writeDeviceNightContext(profile({ drinkCategory: "wine" }).context, "london"); });
    expect(host.textContent).toContain("Your saved drink is Wine.");
    act(() => { writeDeviceNightContext(profile({ drinkCategory: "gin" }).context, "london"); });
    expect(host.textContent).toContain("Your saved drink is Gin.");
    act(() => { writeDeviceNightContext(profile({ drinkCategory: "other" }).context, "london"); });
    expect(host.textContent).toBe("");
    act(() => { writeDeviceNightContext(profile({ drinkCategory: "beer" }).context, "london"); });
    expect(host.textContent).toBe("");
    act(() => { writeDeviceNightContext(profile({ drinkCategory: "wine" }).context, "manchester"); });
    expect(host.textContent).toBe("");
  });

  it("keeps the account's alcohol-free choice ahead of the device category", async () => {
    writeDeviceNightContext(profile({ drinkCategory: "wine" }).context, "london");
    profileState.current = { profile: profile({ zeroProof: true }), status: "ready" };
    const onShow = render("beer");
    expect(host.textContent).toContain("Your saved drink is Alcohol-free.");
    await act(async () => host.querySelector("button")?.click());
    expect(onShow).toHaveBeenCalledWith({ kind: "zero-proof", label: "Alcohol-free" });
    authState.current = { signedIn: false };
    render("beer");
    expect(host.textContent).toContain("Your saved drink is Wine.");
  });

  it("hides the previous account's drink when its live session ends", () => {
    profileState.current = { profile: profile({ zeroProof: true }), status: "ready" };
    render("beer");
    expect(host.textContent).toContain("Alcohol-free");
    authState.current = { signedIn: true, liveId: null };
    render("beer");
    expect(host.textContent).toBe("");
  });

  it("rechecks the account before applying a device drink", async () => {
    writeDeviceNightContext(profile({ drinkCategory: "wine" }).context, "london");
    profileState.current = { profile: profile({}), status: "ready" };
    const onShow = render("beer");
    profileState.current = { profile: profile({ zeroProof: true }), status: "ready" };
    await act(async () => host.querySelector("button")?.click());
    expect(onShow).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Your saved choices changed");
  });

  it("retains a device category after an account import and sign-out", () => {
    writeDeviceNightContext(profile({ drinkCategory: "wine" }).context, "london");
    const account = { ...profile({}), createdAt: "2026-11-06T12:00:00Z", updatedAt: "2026-11-06T12:00:00Z" };
    mirrorAccountNightProfileToDevice(account);
    profileState.current = { profile: account, status: "ready" };
    render("beer");
    expect(host.textContent).toContain("Your saved drink is Wine.");
    clearDeviceAccountArtifacts(localStorage, sessionStorage);
    authState.current = { signedIn: false };
    render("beer");
    expect(host.textContent).toContain("Your saved drink is Wine.");
  });

  it.each(["sign-out", "account switch"])("removes copied account fields after a local drink edit and %s", (transition) => {
    bindDeviceAccountOwner("account-a", localStorage, sessionStorage);
    mirrorAccountNightProfileToDevice({
      ...profile({ budget: "treat" }),
      pubPalId: "11111111-1111-4111-8111-111111111111",
      voicePreference: "ptt",
      briefingPreferences: { muteAll: true, mutedAreas: [], mutedTopics: ["music"] },
      createdAt: "2026-11-06T12:00:00Z",
      updatedAt: "2026-11-06T12:00:00Z",
    });
    writeDeviceNightContext(profile({ drinkCategory: "wine" }).context, "london");
    expect(readDeviceNightProfile()).toMatchObject({
      pubPalId: "11111111-1111-4111-8111-111111111111",
      voicePreference: "ptt",
      briefingPreferences: { muteAll: true, mutedAreas: [], mutedTopics: ["music"] },
    });
    if (transition === "sign-out") releaseDeviceAccountOwner(localStorage, sessionStorage);
    else bindDeviceAccountOwner("account-b", localStorage, sessionStorage);
    expect(readDeviceNightProfile()).toBeNull();
    expect(readDeviceNightDrink()).toMatchObject({
      pubPalId: null,
      voicePreference: "off",
      briefingPreferences: { muteAll: false, mutedAreas: [], mutedTopics: [] },
    });
    authState.current = transition === "sign-out" ? { signedIn: false } : { signedIn: true, id: "account-b" };
    render("beer");
    expect(host.textContent).toContain("Your saved drink is Wine.");
  });

  it("refreshes the saved account budget while keeping the device Wine offer", () => {
    writeDeviceNightContext(profile({ drinkCategory: "wine", budget: "value" }).context, "london");
    const saved = mirrorAccountNightProfileToDevice({
      ...profile({ budget: "treat" }),
      createdAt: "2026-11-06T12:00:00Z",
      updatedAt: "2026-11-06T12:01:00Z",
    });
    expect(saved?.context.budget).toBe("treat");
    expect(readDeviceNightProfile()?.context.budget).toBe("treat");
    render("beer");
    expect(host.textContent).toContain("Your saved drink is Wine.");
  });

  it.each([false, true])("keeps Wine through an unrelated context save with legacy=%s", (legacy) => {
    writeDeviceNightProfile(profile({ drinkCategory: "wine" }));
    if (!legacy) {
      mirrorAccountNightProfileToDevice({
        ...profile({}),
        createdAt: "2026-11-06T12:00:00Z",
        updatedAt: "2026-11-06T12:00:00Z",
      });
      releaseDeviceAccountOwner(localStorage, sessionStorage);
    }
    const loaded = profile({}).context;
    writeDeviceNightContext({ ...loaded, budget: "treat" }, "london", undefined, loaded);
    expect(readDeviceNightProfile()?.context.budget).toBe("treat");
    expect(readDeviceNightDrink()?.context.drinkCategory).toBe("wine");
    authState.current = { signedIn: false };
    render("beer");
    expect(host.textContent).toContain("Your saved drink is Wine.");
  });

  it("saves category clearing and both alcohol-free transitions against the caller's context", () => {
    const wine = profile({ drinkCategory: "wine" }).context;
    writeDeviceNightContext(wine, "london");
    const dryWine = { ...wine, zeroProof: true };
    writeDeviceNightContext(dryWine, "london", undefined, wine);
    expect(readDeviceNightDrink()?.context).toMatchObject({ drinkCategory: "wine", zeroProof: true });
    writeDeviceNightContext(wine, "london", undefined, dryWine);
    expect(readDeviceNightDrink()?.context).toMatchObject({ drinkCategory: "wine", zeroProof: false });
    writeDeviceNightContext({ ...wine, drinkCategory: null }, "london", undefined, wine);
    expect(readDeviceNightDrink()?.context.drinkCategory).toBeNull();
    render("beer");
    expect(host.textContent).toBe("");
  });

  it("does not retain an account mirror after the account changes", () => {
    writeDeviceNightProfile(profile({ zeroProof: true }), undefined, "account");
    profileState.current = { profile: profile({ zeroProof: true }), status: "ready" };
    render("beer");
    expect(host.textContent).toContain("Your saved drink is Alcohol-free.");
    clearDeviceAccountArtifacts(localStorage, sessionStorage);
    authState.current = { signedIn: false };
    render("beer");
    expect(host.textContent).toBe("");
  });
});

describe("saved area in the picker", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    localStorage.clear();
    sessionStorage.clear();
    authState.current = { signedIn: false };
    profileState.current = { profile: null, status: "ready" };
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    localStorage.clear();
    sessionStorage.clear();
    vi.unstubAllGlobals();
  });
  function render(cityId: "london" | "manchester", onPick = vi.fn()) {
    act(() => root.render(createElement(SavedMapChoices, { cityId, noAlcoholView: false, onPick })));
    return onPick;
  }
  it("uses the device area only after a tap and only in its city", () => {
    writeDeviceNightProfile(profile({ nightArea: "camden" }));
    const onPick = render("london");
    expect(host.textContent).toContain("Saved on this device");
    expect(onPick).not.toHaveBeenCalled();
    act(() => host.querySelector("button")?.click());
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ kind: "saved-area", area: expect.objectContaining({ slug: "camden", cityId: "london" }) }));
    render("manchester");
    expect(host.textContent).toBe("");
    act(() => { writeDeviceNightProfile(profile({ nightArea: "manchester-city-centre" }, "manchester")); });
    expect(host.textContent).toContain("Use Manchester city centre");
  });
  it("hides stale account data and respects a cleared account area", () => {
    writeDeviceNightProfile(profile({ nightArea: "camden" }));
    authState.current = { signedIn: true };
    profileState.current = { profile: null, status: "loading" };
    render("london");
    expect(host.textContent).toBe("");
    profileState.current = { profile: profile({ nightArea: "clapham" }), status: "ready" };
    render("london");
    expect(host.textContent).toContain("Saved to your account");
    expect(host.textContent).toContain("Use Clapham");
    profileState.current = { profile: profile({ nightArea: null }), status: "ready" };
    render("london");
    expect(host.textContent).toBe("");
    authState.current = { signedIn: false };
    render("london");
    expect(host.textContent).toContain("Use Camden");
  });
  it("rechecks a saved account area before applying it", async () => {
    authState.current = { signedIn: true };
    profileState.current = { profile: profile({ nightArea: "clapham" }), status: "ready" };
    const onPick = render("london");
    profileState.current = { profile: profile({ nightArea: null }), status: "ready" };
    await act(async () => host.querySelector("button")?.click());
    expect(onPick).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Your saved choices changed");
  });
  it("does not use a previous owner's account response after a switch", () => {
    bindDeviceAccountOwner("account-b", localStorage, sessionStorage);
    authState.current = { signedIn: true, id: "account-a" };
    profileState.current = { profile: profile({ nightArea: "clapham" }), status: "ready" };
    render("london");
    expect(host.textContent).toBe("");
    authState.current = { signedIn: true, id: "account-b" };
    profileState.current = { profile: null, status: "loading" };
    render("london");
    expect(host.textContent).toBe("");
  });
  it("hides an account area when its live session ends before context updates", () => {
    authState.current = { signedIn: true };
    profileState.current = { profile: profile({ nightArea: "clapham" }), status: "ready" };
    render("london");
    expect(host.textContent).toContain("Use Clapham");
    authState.current = { signedIn: true, liveId: null };
    render("london");
    expect(host.textContent).toBe("");
  });
  it("hides an account-owned map area when sign-out has not cleared the device owner yet", () => {
    bindDeviceAccountOwner("account-a", localStorage, sessionStorage);
    writeMapChosenArea({ cityId: "london", kind: "night-area", slug: "camden", label: "Camden", center: [-0.143, 51.539] }, localStorage);
    authState.current = { signedIn: false };
    render("london");
    expect(host.textContent).toBe("");
  });
  it("still offers the map area to its current account", () => {
    bindDeviceAccountOwner("account-a", localStorage, sessionStorage);
    writeMapChosenArea({ cityId: "london", kind: "night-area", slug: "camden", label: "Camden", center: [-0.143, 51.539] }, localStorage);
    authState.current = { signedIn: true, id: "account-a" };
    render("london");
    expect(host.textContent).toContain("Use Camden");
  });
  it("does not offer a stored locality outside its labelled city", () => {
    writeMapChosenArea({ cityId: "london", kind: "locality", slug: "locality:wrong-city", label: "Wrong city", center: [-2.24, 53.48] }, localStorage);
    render("london");
    expect(host.textContent).toBe("");
    act(() => writeMapChosenArea({ cityId: "london", kind: "locality", slug: "locality:willesden", label: "Willesden", center: [-0.23, 51.55] }, localStorage));
    expect(host.textContent).toContain("Use Willesden");
  });
  it("does not fail when device storage refuses reads", () => {
    const denied = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("denied"); });
    try {
      expect(() => render("london")).not.toThrow();
      expect(host.textContent).toBe("");
    } finally {
      denied.mockRestore();
    }
  });
  it("ignores an area action after identity or stored choices change", () => {
    writeDeviceNightProfile(profile({ nightArea: "camden" }));
    const onPick = render("london");
    authState.current = { signedIn: true, id: "account-b" };
    act(() => host.querySelector("button")?.click());
    expect(onPick).not.toHaveBeenCalled();
    authState.current = { signedIn: false };
    localStorage.removeItem("pubmaxx.night-profile.v1:device");
    act(() => host.querySelector("button")?.click());
    expect(onPick).not.toHaveBeenCalled();
  });
});
