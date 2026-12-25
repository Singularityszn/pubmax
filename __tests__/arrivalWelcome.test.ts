import { beforeEach, describe, expect, it, vi } from "vitest";

const navigation = vi.hoisted(() => ({ pathname: "/activity" as string | null }));
vi.mock("next/navigation", () => ({ usePathname: () => navigation.pathname }));

import {
  ARRIVAL_INTENT_TTL_MS,
  arrivalDestination,
  arrivalWelcomeLine,
  clearArrival,
  markArrival,
  peekArrival,
  rememberChosenIntent,
  signInPageHrefFromLocation,
  takeChosenIntent,
  type ArrivalStorage,
} from "@/lib/arrivalWelcome";

function memoryStorage(): ArrivalStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  };
}

function hostileStorage(): ArrivalStorage {
  return {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
    removeItem: () => {
      throw new Error("blocked");
    },
  };
}

describe("arrival marker", () => {
  it("survives a read so the greeting can wait for the handle lookup", () => {
    const storage = memoryStorage();
    markArrival(storage, "signin", 1_000);
    expect(peekArrival(storage, 1_100)).toBe("signin");
    // Still there: the caller clears it when it actually shows the line.
    expect(peekArrival(storage, 1_200)).toBe("signin");
    clearArrival(storage);
    expect(peekArrival(storage, 1_300)).toBeNull();
  });
});

describe("the door a person chose", () => {
  it("falls back to the returning greeting when stale, missing or unreadable", () => {
    const storage = memoryStorage();
    rememberChosenIntent(storage, "signup", 1_000);
    expect(takeChosenIntent(storage, 1_000 + ARRIVAL_INTENT_TTL_MS)).toBe("signin");
    expect(takeChosenIntent(memoryStorage(), 1_000)).toBe("signin");
    expect(takeChosenIntent(hostileStorage(), 1_000)).toBe("signin");
    expect(takeChosenIntent(null, 1_000)).toBe("signin");
  });
});

describe("signInPageHrefFromLocation", () => {
  it("keeps the live query in the sign-in return URL and falls back safely", () => {
    const href = signInPageHrefFromLocation(
      { pathname: "/map", search: "?sel=venue-16pnwmm&contribute=price" },
      "/map",
    );
    const url = new URL(href, "https://pubmax.invalid");
    expect(url.searchParams.get("from")).toBe("/map?sel=venue-16pnwmm&contribute=price");

    const fallbackUrl = new URL(signInPageHrefFromLocation(null, "/tonight"), "https://pubmax.invalid");
    expect(fallbackUrl.searchParams.get("from")).toBe("/tonight");
  });
});

describe("where a completed sign-in lands", () => {
  it("returns a signed-in drinker to the page they came from", () => {
    expect(arrivalDestination("signin", "/map?sel=the-eagle", "/u/you")).toBe(
      "/map?sel=the-eagle",
    );
    expect(arrivalDestination("signin", "/tonight", "/u/you")).toBe("/tonight");
  });

  it("refuses an off-site or malformed return path", () => {
    for (const hostile of [
      "//evil.test/map",
      "https://evil.test",
      "\\evil",
      "map",
      "",
      "/..//evil.example",
      "/.//evil.example",
      "/%2e%2e//evil.example",
      "/a/..//evil.example/phish?x=1",
    ]) {
      expect(arrivalDestination("signin", hostile, "/u/you")).toBe("/u/you");
    }
    expect(arrivalDestination("signin", null, "/u/you")).toBe("/u/you");
  });
});

describe("the arrival line", () => {
  beforeEach(() => {
    navigation.pathname = "/activity";
  });

  it("names the person and differs by door", () => {
    expect(arrivalWelcomeLine("signin", "karan")).toBe("Welcome back, @karan.");
    expect(arrivalWelcomeLine("signup", "karan")).toBe("You are in, @karan.");
    expect(arrivalWelcomeLine("signin", "@karan")).toBe("Welcome back, @karan.");
  });
});
