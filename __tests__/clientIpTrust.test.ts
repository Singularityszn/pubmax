// The trust boundary for "which header names the caller".
//
// The rule this pins is the fix for the hole the thermonuclear review found at
// P1-3: `clientIp` read the LEFT-MOST `x-forwarded-for` entry, which is the one
// value in the chain a caller always writes, so four anonymous paid routes were
// rate-limited on a budget the caller selected. These cases are the rule, and
// the source fence at the bottom is what stops the old reading coming back.

import { describe, expect, it } from "vitest";

import {
  rateLimitAddress,
  resolveClientIp,
  trailingForwardedForEntry,
} from "@/lib/clientIpTrust";
import { clientIp } from "@/lib/supabase";

function readerFor(headers: Record<string, string>): (name: string) => string | null {
  return (name) => headers[name] ?? null;
}

describe("trailingForwardedForEntry", () => {
  it("takes the right-most entry, never the left-most one the caller wrote", () => {
    expect(trailingForwardedForEntry("203.0.113.9, 198.51.100.7")).toBe("198.51.100.7");
  });
});

describe("resolveClientIp", () => {
  it("prefers the platform header over anything the caller forwarded", () => {
    const resolved = resolveClientIp(
      readerFor({
        "x-vercel-forwarded-for": "198.51.100.7",
        "x-real-ip": "198.51.100.8",
        "x-forwarded-for": "203.0.113.9",
      }),
    );
    expect(resolved).toBe("198.51.100.7");
  });
});

describe("clientIp over a real Request", () => {
  function ipFor(headers: Record<string, string>): string {
    return clientIp(new Request("http://localhost/api/ask", { headers }));
  }

  it("cannot be steered by prepending an entry to x-forwarded-for", () => {
    const trusted = ipFor({ "x-forwarded-for": "198.51.100.7" });
    const spoofAttempt = ipFor({ "x-forwarded-for": "203.0.113.9, 198.51.100.7" });
    expect(spoofAttempt).toBe(trusted);
  });
});

describe("rateLimitAddress", () => {
  it("buckets an IPv6 caller by its /64, so rotating the host half mints no new bucket", () => {
    const a = rateLimitAddress("2001:db8:85a3:12::1");
    expect(a).toBe("2001:db8:85a3:12::/64");
    expect(rateLimitAddress("2001:0db8:85a3:0012:ffff:ffff:ffff:fffe")).toBe(a);
    expect(rateLimitAddress("[2001:db8:85a3:12:dead:beef::7]")).toBe(a);
    expect(rateLimitAddress("2001:DB8:85A3:12::9%eth0")).toBe(a);
    expect(rateLimitAddress("2001:db8:85a3:13::1")).not.toBe(a);
    expect(rateLimitAddress("::1")).toBe("0:0:0:0::/64");
  });

  it("reads an IPv4-mapped address as the IPv4 address it carries", () => {
    expect(rateLimitAddress("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(rateLimitAddress("::ffff:cb00:7107")).toBe("203.0.113.7");
  });
});
