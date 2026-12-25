import { describe, expect, it } from "vitest";

import {
  isValidEmail,
} from "@/lib/emailAddress";

// Carried from the retired emailSubscribers suite: the capture path went with
// the digest that never shipped, the address rules stayed because
// lib/areaDemand.ts still validates with them.
describe("email address validation", () => {
  it("accepts a plausible address once normalised", () => {
    expect(isValidEmail("you@example.com")).toBe(true);
    expect(isValidEmail("  You@Example.COM ")).toBe(true);
    expect(isValidEmail("a.b+tag@sub.example.co.uk")).toBe(true);
  });
});
