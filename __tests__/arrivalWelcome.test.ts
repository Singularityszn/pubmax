import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const navigation = vi.hoisted(() => ({ pathname: "/activity" as string | null }));
vi.mock("next/navigation", () => ({ usePathname: () => navigation.pathname }));

import { ArrivalWelcomeLine } from "@/components/auth/ArrivalWelcome";
import {
  ARRIVAL_INTENT_TTL_MS,
  ARRIVAL_WELCOME_TTL_MS,
  arrivalDestination,
  arrivalWelcomeLine,
  clearArrival,
  markArrival,
  parseArrivalIntent,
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

  it("expires, so an abandoned sign-in never greets an unrelated page later", () => {
    const storage = memoryStorage();
    markArrival(storage, "signin", 1_000);
    expect(peekArrival(storage, 1_000 + ARRIVAL_WELCOME_TTL_MS)).toBeNull();
    expect(storage.map.size).toBe(0);
  });

  it("treats unreadable and corrupt markers as no arrival", () => {
    expect(peekArrival(hostileStorage(), 1_000)).toBeNull();
    expect(peekArrival(null, 1_000)).toBeNull();
    const storage = memoryStorage();
    storage.map.set("pubmax:arrival-welcome:v1", "{not json");
    expect(peekArrival(storage, 1_000)).toBeNull();
  });

  it("never throws when storage is blocked", () => {
    expect(() => markArrival(hostileStorage(), "signup", 1_000)).not.toThrow();
    expect(() => clearArrival(hostileStorage())).not.toThrow();
  });
});

describe("the door a person chose", () => {
  it("is remembered across the trip to the inbox, then consumed once", () => {
    const storage = memoryStorage();
    rememberChosenIntent(storage, "signup", 1_000);
    expect(takeChosenIntent(storage, 2_000)).toBe("signup");
    expect(takeChosenIntent(storage, 2_000)).toBe("signin");
  });

  it("falls back to the returning greeting when stale, missing or unreadable", () => {
    const storage = memoryStorage();
    rememberChosenIntent(storage, "signup", 1_000);
    expect(takeChosenIntent(storage, 1_000 + ARRIVAL_INTENT_TTL_MS)).toBe("signin");
    expect(takeChosenIntent(memoryStorage(), 1_000)).toBe("signin");
    expect(takeChosenIntent(hostileStorage(), 1_000)).toBe("signin");
    expect(takeChosenIntent(null, 1_000)).toBe("signin");
  });

  it("reads only the two known doors out of the URL", () => {
    expect(parseArrivalIntent("signup")).toBe("signup");
    expect(parseArrivalIntent("signin")).toBe("signin");
    expect(parseArrivalIntent("register")).toBe("signin");
    expect(parseArrivalIntent(null)).toBe("signin");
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

  it("never lands anyone back on a sign-in page", () => {
    for (const dead of ["/login", "/login?mode=signup", "/signin", "/signin/"]) {
      expect(arrivalDestination("signin", dead, "/u/you")).toBe("/u/you");
    }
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

  it("sends a new account to the surface that finishes it, whatever it came from", () => {
    expect(arrivalDestination("signup", "/map", "/u/you")).toBe("/u/you");
  });
});

describe("the arrival line", () => {
  beforeEach(() => {
    navigation.pathname = "/activity";
  });

  it.each(["/map", "/map/", "/map/manchester", null])(
    "keeps the greeting without a mascot on %s",
    (pathname) => {
      navigation.pathname = pathname;
      const html = renderToStaticMarkup(
        createElement(ArrivalWelcomeLine, {
          line: "Welcome back, @karan.",
          leaving: false,
          onDismiss: () => {},
        }),
      );
      expect(html).not.toContain("<svg");
      expect(html).toContain("Welcome back, @karan.");
      expect(html).toContain('aria-label="Dismiss"');
    },
  );

  it.each(["/activity", "/maple"])("shows the mascot on non-map route %s", (pathname) => {
    navigation.pathname = pathname;
    const html = renderToStaticMarkup(
      createElement(ArrivalWelcomeLine, {
        line: "Welcome back, @karan.",
        leaving: false,
        onDismiss: () => {},
      }),
    );
    expect(html).toContain("<svg");
  });

  it("keeps the founder door without a mascot away from the map", () => {
    const html = renderToStaticMarkup(
      createElement(ArrivalWelcomeLine, {
        line: "Welcome back, @karan.",
        leaving: false,
        onDismiss: () => {},
        door: createElement("a", { href: "/founding" }, "Founders"),
      }),
    );
    expect(html).not.toContain("<svg");
    expect(html).toContain('href="/founding"');
  });

  it("names the person and differs by door", () => {
    expect(arrivalWelcomeLine("signin", "karan")).toBe("Welcome back, @karan.");
    expect(arrivalWelcomeLine("signup", "karan")).toBe("You are in, @karan.");
    expect(arrivalWelcomeLine("signin", "@karan")).toBe("Welcome back, @karan.");
  });

  it("says nothing rather than greeting nobody", () => {
    expect(arrivalWelcomeLine("signin", "")).toBe("");
    expect(arrivalWelcomeLine("signup", "@")).toBe("");
  });

  it("is a live region, never a dialog that can cover a page", () => {
    const html = renderToStaticMarkup(
      createElement(ArrivalWelcomeLine, {
        line: "Welcome back, @karan.",
        leaving: false,
        onDismiss: () => {},
      }),
    );
    expect(html).toContain("Welcome back, @karan.");
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).not.toContain('role="dialog"');
    expect(html).not.toContain("aria-modal");
    expect(html).not.toContain("Backdrop");
  });
});
