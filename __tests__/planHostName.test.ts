// The plan composer asks for "Your name" once per device, not every night.
//
// The name is public (the plan, the share card, the unfurler), so it is
// remembered the way the other things that speak for a person are: in
// DEVICE_IDENTITY_LOCAL_KEYS, cleared when the account on the device changes
// or signs out. An email address is never remembered (battle test L05).

import { describe, expect, it } from "vitest";

import {
  clearDeviceAccountArtifacts,
} from "@/lib/deviceAccountIdentity";
import {
  PLAN_HOST_NAME_KEY,
  readRememberedPlanHostName,
  rememberPlanHostName,
} from "@/lib/planHostName";

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => { values.delete(key); },
    setItem: (key, value) => { values.set(key, String(value)); },
  };
}

describe("the remembered host name", () => {
  it("never remembers an email address, and never replays one already held", () => {
    const storage = memoryStorage();
    rememberPlanHostName(storage, "alice@example.com");
    expect(storage.getItem(PLAN_HOST_NAME_KEY)).toBeNull();
    storage.setItem(PLAN_HOST_NAME_KEY, "alice@example.com");
    expect(readRememberedPlanHostName(storage)).toBe("");
  });
});

describe("the remembered host name belongs to the person on the device", () => {
  it("goes when the account changes or signs out", () => {
    const storage = memoryStorage();
    rememberPlanHostName(storage, "Karan");
    clearDeviceAccountArtifacts(storage);
    expect(readRememberedPlanHostName(storage)).toBe("");
  });
});
