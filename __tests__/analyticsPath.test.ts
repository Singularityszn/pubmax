import { describe, expect, it } from "vitest";

import {
  analyticsReferrerFromUrl,
} from "@/lib/analyticsPath";

describe("analytics referrer boundary", () => {
  it.each([
    [
      "https://pubmaxxing.com/u/private-handle?utm_source=secret#profile",
      "https://pubmaxxing.com/u/[handle]",
    ],
    [
      "https://pubmaxxing.com/rounds/secret-code?member=private",
      "https://pubmaxxing.com/rounds/[code]",
    ],
    [
      "https://pubmaxxing.com/map?ask=free-text#sheet",
      "https://pubmaxxing.com/map",
    ],
  ])("coarsens same-origin referrer %s", (referrer, expected) => {
    expect(analyticsReferrerFromUrl(referrer, "https://pubmaxxing.com/map")).toBe(expected);
  });
});
