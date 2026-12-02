// @vitest-environment jsdom

// THE SHELL'S COLD START, DECIDED BEFORE THE LANDING PAGE RENDERS.
//
// capacitor.config.ts is a remote-URL wrap. Newer binaries start at the static
// /app-entry document through server.appStartPath. Older binaries open the site
// ROOT, where lib/entryDecision.ts rewrites the launch from the client. That
// rewrite runs in an effect, which means the landing page has already been rendered and
// painted by the time it fires: measured on the iPhone 17 Pro simulator against
// production on 7 September 2026, the landing painted at 7.9s and the first-run
// screen replaced it at 9.2s (docs/proof/mobile-shells-refresh/). The reader's
// first screen was a page they never asked for, and the rewrite ALSO counted as
// them "reaching a second route", which is one of the answers
// lib/consentAnswerMoment.ts waits for — so the analytics consent card arrived
// on the first screen a new person ever saw, before the product had answered
// anything.
//
// The entry block at the top of public/theme-init.js is the fix: render-blocking,
// same shape as public/theme-init.js, that takes the ONE entry case it can
// decide exactly and navigates before the landing document is rendered at all.
// This file holds it to lib/entryDecision.ts rather than trusting the copy.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { readThemeInitSource } from "@/lib/themeInit.server";

import {
  ONBOARDING_PATH,
  SESSION_ENTRY_CONSUMED_KEY,
} from "@/lib/entryDecision";
import { PREFERRED_CITY_KEY } from "@/lib/cityPreference";
import {
  CONSENT_ANSWER_MOMENT_KEY,
  CONSENT_FIRST_ROUTE_KEY,
  markConsentAnswerMoment,
  noteConsentRouteVisited,
  resetConsentWaitForEntryRewrite,
} from "@/lib/consentAnswerMoment";
import {
  NATIVE_FIRST_RUN_HANDOFF_KEY,
  NATIVE_FIRST_RUN_DONE_KEY,
  NATIVE_FIRST_RUN_STEP_KEY,
} from "@/lib/nativeFirstRun";

const rootFile = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

// Root documents inline these canonical bytes. /app-entry loads the same file.
const ENTRY_INIT_SOURCE = rootFile("public/theme-init.js");

/** A memory Storage, so each case starts from a known device state. */
function memoryStorage(seed: Record<string, string> = {}): Storage {
  const map = new Map(Object.entries(seed));
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => void map.delete(key),
    setItem: (key: string, value: string) => void map.set(key, String(value)),
  } as Storage;
}

type RunResult = {
  replaced: string[];
  session: Storage;
  local: Storage;
};

/**
 * Run the shipped script against a window of our own. The file touches nothing
 * but `window`, exactly so this fence can drive it rather than grep it.
 */
function runEntryInit(options: {
  native?: boolean;
  phone?: boolean;
  standalone?: boolean;
  search?: string;
  hash?: string;
  pathname?: string;
  session?: Record<string, string>;
  local?: Record<string, string>;
  storageUnavailable?: boolean;
}): RunResult {
  const replaced: string[] = [];
  const session = memoryStorage(options.session ?? {});
  const local = memoryStorage(options.local ?? {});
  const win = {
    Capacitor:
      options.native === false
        ? undefined
        : { isNativePlatform: () => options.native !== false },
    matchMedia: (query: string) => ({ matches:
      (query === "(max-width: 640px)" && options.phone === true) ||
      (query === "(display-mode: standalone)" && options.standalone === true),
    }),
    navigator: { standalone: options.standalone },
    location: {
      search: options.search,
      hash: options.hash,
      pathname: options.pathname ?? "/",
      replace: (href: string) => void replaced.push(href),
    },
    sessionStorage: options.storageUnavailable ? undefined : session,
    localStorage: local,
  };
  new Function("window", ENTRY_INIT_SOURCE)(win);
  return { replaced, session, local };
}

describe("the phone browser's pre-render entry decision", () => {
  it("replaces a plain root visit with the London map, even without storage", () => {
    expect(runEntryInit({ native: false, phone: true, storageUnavailable: true }).replaced).toEqual(["/map#explore"]);
  });

  it.each([
    { phone: false }, { standalone: true }, { pathname: "/map" }, { pathname: "/nearby" },
    { pathname: "/plan/shared" }, { search: "?home=1" }, { search: "?src=poster" }, { hash: "#referral=crew" },
  ])("preserves explicit destinations and existing entry policies %o", (context) => {
    expect(runEntryInit({ native: false, phone: true, ...context }).replaced).toEqual([]);
  });
});

describe("the native shell's pre-render entry decision", () => {
  it("routes a fresh install from the lightweight entry document with a handoff", () => {
    const { replaced, session, local } = runEntryInit({ pathname: "/app-entry" });
    expect(replaced).toEqual([ONBOARDING_PATH]);
    expect(session.getItem(NATIVE_FIRST_RUN_HANDOFF_KEY)).toMatch(/^\d+$/);
    expect(local.getItem(NATIVE_FIRST_RUN_DONE_KEY)).toBeNull();
    expect(local.getItem(NATIVE_FIRST_RUN_STEP_KEY)).toBe("london");
  });

  it("opens the homepage on a returning app-entry boot even if the session stamp survives", () => {
    expect(runEntryInit({
      pathname: "/app-entry",
      local: { [NATIVE_FIRST_RUN_DONE_KEY]: "1" },
      session: { [SESSION_ENTRY_CONSUMED_KEY]: "1" },
    }).replaced).toEqual(["/"]);
  });

  it("keeps the homepage after a returning launch passes through app-entry", () => {
    const local = { [NATIVE_FIRST_RUN_DONE_KEY]: "1", [PREFERRED_CITY_KEY]: "manchester" };
    const entry = runEntryInit({ pathname: "/app-entry", local });
    expect(entry.replaced).toEqual(["/"]);
    const home = runEntryInit({
      pathname: entry.replaced[0],
      local,
      session: { [SESSION_ENTRY_CONSUMED_KEY]: entry.session.getItem(SESSION_ENTRY_CONSUMED_KEY)! },
    });
    expect(home.replaced).toEqual([]);
    expect(home.local.getItem(PREFERRED_CITY_KEY)).toBe("manchester");
    expect(home.local.getItem(NATIVE_FIRST_RUN_DONE_KEY)).toBe("1");
    expect(home.local.getItem(NATIVE_FIRST_RUN_STEP_KEY)).toBeNull();
  });

  it("opens the homepage from app-entry for a stored city without stamping first-run", () => {
    const { replaced, session, local } = runEntryInit({
      pathname: "/app-entry", local: { [PREFERRED_CITY_KEY]: "london" },
    });
    expect(replaced).toEqual(["/"]);
    expect(session.getItem(SESSION_ENTRY_CONSUMED_KEY)).toBe("1");
    expect(session.getItem(NATIVE_FIRST_RUN_HANDOFF_KEY)).toBeNull();
    expect(local.getItem(NATIVE_FIRST_RUN_DONE_KEY)).toBeNull();
  });

  it("leaves a disabled or unparseable stored city to the homepage's React gate", () => {
    // The React gate owns city validation and any required onboarding.
    for (const stored of ["atlantis", "{not json", ""]) {
      const { replaced, local } = runEntryInit({
        pathname: "/app-entry", local: { [PREFERRED_CITY_KEY]: stored },
      });
      expect(replaced).toEqual(["/"]);
      expect(local.getItem(NATIVE_FIRST_RUN_DONE_KEY)).toBeNull();
    }
  });

  it("opens the homepage from app-entry for a stored city even if the session stamp survives", () => {
    const { replaced, local } = runEntryInit({
      pathname: "/app-entry",
      local: { [PREFERRED_CITY_KEY]: "london" },
      session: { [SESSION_ENTRY_CONSUMED_KEY]: "1" },
    });
    expect(replaced).toEqual(["/"]);
    expect(local.getItem(NATIVE_FIRST_RUN_DONE_KEY)).toBeNull();
  });

  it("leaves the static document when storage or the bridge is unavailable", () => {
    expect(runEntryInit({ pathname: "/app-entry", storageUnavailable: true }).replaced).toEqual(["/"]);
    expect(runEntryInit({ pathname: "/app-entry", native: false }).replaced).toEqual(["/"]);
  });

  it("keeps a post-first-run root launch on the homepage without changing device data", () => {
    const { replaced, session, local } = runEntryInit({
      local: { [NATIVE_FIRST_RUN_DONE_KEY]: "1", [PREFERRED_CITY_KEY]: "london" },
    });

    expect(replaced).toEqual([]);
    expect(local.getItem(NATIVE_FIRST_RUN_DONE_KEY)).toBe("1");
    expect(local.getItem(PREFERRED_CITY_KEY)).toBe("london");
    expect(local.getItem(NATIVE_FIRST_RUN_STEP_KEY)).toBeNull();
    // The same stamp AppEntryRoute writes, so a later in-app tap on the
    // wordmark still reaches the landing page rather than bouncing back.
    expect(session.getItem(SESSION_ENTRY_CONSUMED_KEY)).toBe("1");
  });

  it("resumes unfinished onboarding after a new session, even with London already chosen", () => {
    const { replaced, session } = runEntryInit({
      local: {
        [NATIVE_FIRST_RUN_STEP_KEY]: "location",
        [PREFERRED_CITY_KEY]: "london",
      },
    });

    expect(replaced).toEqual([ONBOARDING_PATH]);
    expect(session.getItem(NATIVE_FIRST_RUN_HANDOFF_KEY)).toMatch(/^\d+$/);
  });

  it("does nothing at all in a browser", () => {
    const { replaced, session } = runEntryInit({
      native: false,
      local: { [NATIVE_FIRST_RUN_DONE_KEY]: "1" },
    });

    expect(replaced).toEqual([]);
    expect(session.getItem(SESSION_ENTRY_CONSUMED_KEY)).toBeNull();
  });

  it("never rewrites a deep link", () => {
    const { replaced } = runEntryInit({
      pathname: "/map",
      local: { [NATIVE_FIRST_RUN_DONE_KEY]: "1" },
    });

    expect(replaced).toEqual([]);
  });

  it("leaves a later in-session arrival at the root on the landing page", () => {
    const { replaced } = runEntryInit({
      session: { [SESSION_ENTRY_CONSUMED_KEY]: "1" },
      local: { [NATIVE_FIRST_RUN_DONE_KEY]: "1" },
    });

    expect(replaced).toEqual([]);
  });

  it("takes the genuine first run to onboarding, with its eligibility already issued", () => {
    // A GENUINE FIRST LAUNCH IS THE ONE LAUNCH THE READER JUDGES THE APP ON,
    // and it was the launch that still painted the landing page first. Measured
    // on the iPhone 17 Pro simulator against a local production build on
    // 7 September 2026: the landing painted at 2951ms and the first-run screen
    // replaced it at 4403ms (docs/proof/mobile-shells-refresh/).
    //
    // The branch is decidable here after all. It needs `readPreferredCity()`
    // to answer null, and with NO stored city value at all that answer is null
    // under every possible enabled-city table — so this reads the ABSENCE of
    // the key, never its contents, and forks no table.
    const { replaced, session, local } = runEntryInit({ local: {} });

    expect(replaced).toEqual([ONBOARDING_PATH]);
    expect(session.getItem(SESSION_ENTRY_CONSUMED_KEY)).toBe("1");
    // The onboarding route is guarded by a session handoff, so the script has
    // to issue the same eligibility AppEntryRoute would have issued.
    expect(session.getItem(NATIVE_FIRST_RUN_HANDOFF_KEY)).toMatch(/^\d+$/);
    expect(local.getItem(NATIVE_FIRST_RUN_DONE_KEY)).toBeNull();
    expect(local.getItem(NATIVE_FIRST_RUN_STEP_KEY)).toBe("london");
  });

  it("leaves a stored city to the client, which owns the enabled-city table", () => {
    // A STORED CITY VALUE IS THE ONE CASE A STATIC FILE MAY NOT JUDGE. Whether
    // it counts depends on whether lib/cities.ts still has that city enabled,
    // and forking that table here would be a second place for the city list to
    // be wrong. The whole decision goes back to AppEntryRoute untouched.
    const { replaced, session, local } = runEntryInit({
      local: { [PREFERRED_CITY_KEY]: "london" },
    });

    expect(replaced).toEqual([]);
    expect(session.getItem(SESSION_ENTRY_CONSUMED_KEY)).toBeNull();
    expect(session.getItem(NATIVE_FIRST_RUN_HANDOFF_KEY)).toBeNull();
    expect(local.getItem(NATIVE_FIRST_RUN_DONE_KEY)).toBeNull();
  });

  it("uses the same canonical entry bytes for inline root and external app-entry boots", () => {
    // performanceBudgetGate executes the layout and checks its synchronous,
    // nonce-bound head script. These entry decisions use those exact bytes.
    expect(readThemeInitSource()).toBe(ENTRY_INIT_SOURCE);
    // The file it used to be is gone, not merely unreferenced.
    expect(existsSync(join(process.cwd(), "public/native-entry-init.js"))).toBe(false);
  });
});

describe("the entry rewrite is not the reader's own second route", () => {
  it("clears the wait the rewrite itself started", () => {
    const store = memoryStorage();
    noteConsentRouteVisited("/", store);
    noteConsentRouteVisited("/onboarding", store);
    expect(store.getItem(CONSENT_ANSWER_MOMENT_KEY)).toBe("second-route");

    resetConsentWaitForEntryRewrite("/onboarding", store);

    expect(store.getItem(CONSENT_ANSWER_MOMENT_KEY)).toBeNull();
    expect(store.getItem(CONSENT_FIRST_ROUTE_KEY)).toBeNull();
  });

  it("swallows the route the rewrite leaves, whichever effect runs first", () => {
    // THE FIX HAD TO ASSUME AN EFFECT ORDER, AND THE DEVICE RUNS THE OTHER ONE.
    // AppEntryRoute is inside {children} in app/layout.tsx and
    // AnalyticsConsentPrompt is mounted after it, so React fires the reset
    // BEFORE the landing route has been recorded at all. The reset then cleared
    // an empty slot, the landing recorded itself as the first route anyway, and
    // the destination read as the reader's own second route. Measured on the
    // iPhone 17 Pro simulator against a local production build on 7 September
    // 2026: the consent card sat on the first-run screen from 4403ms
    // (docs/proof/mobile-shells-refresh/).
    const store = memoryStorage();

    resetConsentWaitForEntryRewrite(ONBOARDING_PATH, store);
    noteConsentRouteVisited("/", store);
    noteConsentRouteVisited(ONBOARDING_PATH, store);

    expect(store.getItem(CONSENT_ANSWER_MOMENT_KEY)).toBeNull();
    // The destination is the arrival, so the reader's NEXT route is their first
    // real second route and the wait ends exactly one screen later.
    expect(store.getItem(CONSENT_FIRST_ROUTE_KEY)).toBe(ONBOARDING_PATH);
    noteConsentRouteVisited("/tonight", store);
    expect(store.getItem(CONSENT_ANSWER_MOMENT_KEY)).toBe("second-route");
  });

  it("keeps an answer the product actually gave", () => {
    const store = memoryStorage();
    noteConsentRouteVisited("/", store);
    markConsentAnswerMoment("venue-sheet", store);

    resetConsentWaitForEntryRewrite("/onboarding", store);

    expect(store.getItem(CONSENT_ANSWER_MOMENT_KEY)).toBe("venue-sheet");
  });
});
