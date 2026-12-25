import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  A2HS_DECLINE_COOLDOWN_DAYS,
  EMPTY_A2HS_STATE,
  dayBucketFromDate,
  detectA2hsPlatform,
  evaluateA2hs,
  hasProvenValue,
  readA2hsState,
  recordA2hsVisit,
  recordVisitDay,
  registerDecline,
  registerDismissedForever,
  registerInstalled,
  type A2hsState,
} from "@/lib/a2hsPrompt";

// --- shared memory-storage harness (mirrors cityPreference.test.ts) ---------

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (k: string) => void map.delete(k),
    setItem: (k: string, v: string) => void map.set(k, String(v)),
  };
}

function installWindow(storage: Storage): void {
  (globalThis as { window?: { localStorage: Storage } }).window = { localStorage: storage };
}

afterEach(() => {
  delete (globalThis as { window?: unknown }).window;
});

// UA fixtures
const UA = {
  iPhoneSafari:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
  iPhoneChrome:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0 Mobile/15E148 Safari/604.1",
  iPhoneInstagram:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Instagram 300.0",
  androidChrome:
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36",
  androidFacebook:
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36 [FBAN/EMA;FBAV/1.0]",
  desktopChrome:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120.0 Safari/537.36",
  iPadOs:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15",
};

describe("detectA2hsPlatform", () => {
  it("iPadOS (desktop UA + touch) → ios-safari", () => {
    expect(detectA2hsPlatform({ userAgent: UA.iPadOs, maxTouchPoints: 5 })).toBe("ios-safari");
  });
});

describe("hasProvenValue", () => {
  it("false on first day, no completion", () => {
    const s = recordVisitDay(EMPTY_A2HS_STATE, 100);
    expect(hasProvenValue(s, false)).toBe(false);
  });
});

describe("evaluateA2hs (the gate)", () => {
  const proven: A2hsState = { ...EMPTY_A2HS_STATE, firstDayBucket: 100, secondDayBucket: 101 };

  it("android needs a captured beforeinstallprompt", () => {
    const base = {
      platform: "android" as const,
      state: proven,
      todayBucket: 101,
      planCompleted: false,
      priceAnswerSeen: true,
    };
    expect(evaluateA2hs({ ...base, androidPromptReady: false }).show).toBe(false);
    expect(evaluateA2hs({ ...base, androidPromptReady: false }).reason).toBe(
      "android-prompt-unavailable",
    );
    expect(evaluateA2hs({ ...base, androidPromptReady: true })).toMatchObject({
      show: true,
      surface: "android",
    });
  });

  it("never shows when standalone / unsupported / already installed / dismissed", () => {
    const common = { state: proven, todayBucket: 101, planCompleted: true, androidPromptReady: true, priceAnswerSeen: true };
    expect(evaluateA2hs({ ...common, platform: "standalone" }).reason).toBe("standalone");
    expect(evaluateA2hs({ ...common, platform: "unsupported" }).reason).toBe(
      "unsupported-platform",
    );
    expect(
      evaluateA2hs({ ...common, platform: "ios-safari", state: registerInstalled(proven) }).reason,
    ).toBe("already-installed");
    expect(
      evaluateA2hs({
        ...common,
        platform: "ios-safari",
        state: registerDismissedForever(proven),
      }).reason,
    ).toBe("dismissed-forever");
  });

  it("honours the decline cooldown", () => {
    const declined = registerDecline(proven, 101);
    expect(
      evaluateA2hs({
        platform: "ios-safari",
        state: declined,
        todayBucket: 101 + 5,
        planCompleted: true,
        priceAnswerSeen: true,
        androidPromptReady: false,
      }).reason,
    ).toBe("decline-cooldown");
    expect(
      evaluateA2hs({
        platform: "ios-safari",
        state: declined,
        todayBucket: 101 + A2HS_DECLINE_COOLDOWN_DAYS,
        planCompleted: true,
        priceAnswerSeen: true,
        androidPromptReady: false,
      }).show,
    ).toBe(true);
  });
});

describe("storage-backed wrappers", () => {
  let storage: Storage;
  beforeEach(() => {
    storage = makeMemoryStorage();
    installWindow(storage);
  });

  it("recordA2hsVisit accrues the second-visit-day signal across days", () => {
    const day = (n: number) => new Date(n * 86_400_000);
    recordA2hsVisit(day(100));
    expect(readA2hsState().secondDayBucket).toBeNull();
    recordA2hsVisit(day(100)); // same day — no change
    expect(readA2hsState().secondDayBucket).toBeNull();
    recordA2hsVisit(day(101)); // next day — proven
    expect(readA2hsState().secondDayBucket).toBe(dayBucketFromDate(day(101)));
  });
});
