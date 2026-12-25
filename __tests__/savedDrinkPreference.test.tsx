// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_NIGHT_PROFILE_INPUT, type NightProfileInput } from "@/lib/nightProfile";
import { mirrorAccountNightProfileToDevice, readDeviceNightDrink, readDeviceNightProfile, writeDeviceNightContext } from "@/lib/nightProfileClient";
import { bindDeviceAccountOwner, releaseDeviceAccountOwner } from "@/lib/deviceAccountIdentity";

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
  it("hides an account-owned map area when sign-out has not cleared the device owner yet", () => {
    bindDeviceAccountOwner("account-a", localStorage, sessionStorage);
    writeMapChosenArea({ cityId: "london", kind: "night-area", slug: "camden", label: "Camden", center: [-0.143, 51.539] }, localStorage);
    authState.current = { signedIn: false };
    render("london");
    expect(host.textContent).toBe("");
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
});
