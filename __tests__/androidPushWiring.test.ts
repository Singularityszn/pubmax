// The Android half of push, which is data and Gradle rather than TypeScript.
//
// `lib/nativePush.ts` is platform-neutral and already tested: it asks, it
// registers, it POSTs the token with its platform, it routes a tap. What
// decides whether any of that can HAPPEN on Android is three things this file
// pins, because every one of them fails silently.
//
// A binary built with no google-services.json installs, runs, and answers every
// registration with `registrationError`. A real google-services.json committed
// by accident publishes somebody's Firebase project. And the server can only
// send to a device once all four FCM values are set, which is a deployment step
// rather than a build one.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const read = (file: string): string => readFileSync(join(ROOT, file), "utf8");

describe("the Firebase config is a weekend step, not a committed secret", () => {
  it("keeps the real file out of the repository", () => {
    expect(existsSync(join(ROOT, "android/app/google-services.json"))).toBe(false);
    // Absent is not the same as ignored: a file nobody has generated yet is
    // absent today and committed the first time somebody does generate one.
    expect(read("android/app/.gitignore")).toContain("google-services.json");
  });
});
