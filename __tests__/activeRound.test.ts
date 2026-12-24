import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { memoryStorage } from "@/__tests__/helpers/memoryStorage";
import {
  ACTIVE_ROUND_KEY,
  clearActiveRoundCode,
  normalizeRoundCodeForStorage,
  readActiveRoundCode,
  writeActiveRoundCode,
} from "@/lib/activeRound";

type WindowLike = { localStorage: Storage };

function installWindow(storage: Storage): void {
  (globalThis as { window?: WindowLike }).window = { localStorage: storage };
}

function clearWindow(): void {
  delete (globalThis as { window?: WindowLike }).window;
}

afterEach(() => {
  clearWindow();
});

describe("activeRound storage", () => {
  beforeEach(() => {
    installWindow(memoryStorage());
  });

  it("reads empty when unset", () => {
    expect(readActiveRoundCode()).toBe("");
  });

  it("round-trips a write", () => {
    writeActiveRoundCode("jxkq7m");
    expect(readActiveRoundCode()).toBe("JXKQ7M");
    expect(window.localStorage.getItem(ACTIVE_ROUND_KEY)).toBe("JXKQ7M");
  });

  it("normalizes for storage (trim + uppercase + alphabet filter)", () => {
    expect(normalizeRoundCodeForStorage(" jxkq-7m ")).toBe("JXKQ7M");
    writeActiveRoundCode(" jxkq7m ");
    expect(readActiveRoundCode()).toBe("JXKQ7M");
  });

  it("ignores invalid codes on write", () => {
    writeActiveRoundCode("short");
    expect(readActiveRoundCode()).toBe("");
    expect(window.localStorage.getItem(ACTIVE_ROUND_KEY)).toBeNull();
  });

  it("clears unconditionally", () => {
    writeActiveRoundCode("JXKQ7M");
    clearActiveRoundCode();
    expect(readActiveRoundCode()).toBe("");
    expect(window.localStorage.getItem(ACTIVE_ROUND_KEY)).toBeNull();
  });

  it("clear onlyIfMatches leaves other codes alone", () => {
    writeActiveRoundCode("JXKQ7M");
    clearActiveRoundCode("OTHER1");
    expect(readActiveRoundCode()).toBe("JXKQ7M");
    clearActiveRoundCode("jxkq7m");
    expect(readActiveRoundCode()).toBe("");
  });

  it("returns empty on SSR (no window)", () => {
    clearWindow();
    expect(readActiveRoundCode()).toBe("");
    writeActiveRoundCode("JXKQ7M");
    expect(readActiveRoundCode()).toBe("");
  });

  it("returns empty when storage throws", () => {
    const storage = memoryStorage();
    vi.spyOn(storage, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    installWindow(storage);
    expect(readActiveRoundCode()).toBe("");
  });
});
