// THE CDN DOCUMENTS ANSWER WITHOUT A FUNCTION, AND THEIR POLICY IS ONE POLICY.
//
// F1 item 3 of the Vercel insights read (15 Oct 2026): `/`, `/map`,
// `/tonight`, `/today` and `/near` were `x-vercel-cache: HIT` with no nonce,
// yet every request still ran proxy.ts and clerkMiddleware in front of the
// cache. The matcher now leaves them out on the canonical host, keeps the
// proxy only on the queries it acts on (the poster QR landing and the /map
// document twin), and next.config.mjs ships the same policy from `headers()`.
// lib/cdnDocumentEdge.mjs explains the rule; this file holds every copy of it
// to every other.

import { execFileSync } from "node:child_process";
import { join } from "node:path";

import { NextRequest } from "next/server";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  cdnEdgeHeaderRules,
  cdnEdgeProxyMatchers,
} from "@/lib/cdnDocumentEdge.mjs";
import { cdnDocumentContentSecurityPolicy } from "@/lib/contentSecurityPolicy.mjs";
import { MAP_DOCUMENT_QUERY_KEYS } from "@/lib/mapDocumentTwin";
import { config } from "@/proxy";

const ROOT = process.cwd();
const CANONICAL = "https://pubmaxxing.com";
// The captain's development instance key (a PUBLISHABLE key, safe to commit),
// the same one __tests__/clerkProxyCsp.test.ts uses.
const PUBLISHABLE_KEY = "pk_test_cmFyZS10cm91dC0yOS5jbGVyay5hY2NvdW50cy5kZXYk";
const SUPABASE_URL = "https://abcdefghijklmnop.supabase.co";

function matches(url: string, headers?: Record<string, string>): boolean {
  return unstable_doesMiddlewareMatch({
    config,
    url,
    headers: { host: new URL(url).host, ...headers },
  });
}

type HeaderRule = {
  source: string;
  has?: Array<{ type: string; key: string; value?: string }>;
  missing?: Array<{ type: string; key: string; value?: string }>;
  headers: Array<{ key: string; value: string }>;
};

/** next.config.mjs's headers(), evaluated in a clean Node with this env. */
function configHeaders(env: Record<string, string>): HeaderRule[] {
  const out = execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      "const m = await import(process.argv[1]);" +
        "console.log(JSON.stringify(await m.default('phase-production-server').headers()));",
      join(ROOT, "next.config.mjs"),
    ],
    {
      cwd: ROOT,
      encoding: "utf8",
      maxBuffer: 8 * 1024 * 1024,
      env: {
        PATH: process.env.PATH ?? "",
        HOME: process.env.HOME ?? "",
        NODE_ENV: "production",
        ...env,
      },
    },
  );
  return JSON.parse(out) as HeaderRule[];
}

function cspRules(rules: HeaderRule[]): HeaderRule[] {
  return rules.filter((rule) =>
    rule.headers.some((header) => header.key.toLowerCase() === "content-security-policy"),
  );
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("the CDN documents on the canonical host", () => {
  it("still run the proxy for the poster landing and every /map twin key", () => {
    expect(matches(`${CANONICAL}/?src=poster`)).toBe(true);
    expect(matches(`${CANONICAL}/?src=poster&utm_campaign=soho`)).toBe(true);
    for (const key of MAP_DOCUMENT_QUERY_KEYS) {
      expect(matches(`${CANONICAL}/map?${key}=x`), key).toBe(true);
    }
  });

  it("keeps the trailing-slash 308 and every other document on the proxy", () => {
    for (const path of ["/tonight", "/today", "/map/", "/tonight/", "/near/", "/nearby/", "/login", "/u/you", "/places", "/map/london", "/nearby/extra", "/todays", "/plan/0f8b7d2e-3c4a-4b5d-8e6f-1a2b3c4d5e6f", "/pal/chat", "/planner", "/palette"]) {
      expect(matches(`${CANONICAL}${path}`), path).toBe(true);
    }
  });
});

describe("one list, held in every place it is written", () => {
  it("is the set of query matchers proxy.ts writes out", () => {
    for (const entry of cdnEdgeProxyMatchers()) {
      expect(config.matcher, JSON.stringify(entry)).toContainEqual(entry);
    }
  });
});

describe("the static policy is the policy the proxy would have sent", () => {
  const envs: Array<[string, Record<string, string>]> = [
    ["no Clerk and no Supabase", {}],
    [
      "Clerk and Supabase configured",
      {
        NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: PUBLISHABLE_KEY,
        NEXT_PUBLIC_SUPABASE_URL: SUPABASE_URL,
      },
    ],
  ];

  it.each(envs)("with %s", async (_label, env) => {
    const rules = cspRules(configHeaders(env));
    expect(rules).toEqual(cdnEdgeHeaderRules(cdnDocumentContentSecurityPolicy({ NODE_ENV: "production", ...env })));

    vi.stubEnv("NODE_ENV", "production");
    for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
    vi.resetModules();
    const { securityProxy } = await import("@/proxy");

    for (const rule of rules) {
      const response = securityProxy(
        new NextRequest(`${CANONICAL}${rule.source}`, {
          headers: { host: "pubmaxxing.com", accept: "text/html" },
        }),
      );
      const proxyPolicy = response.headers.get("Content-Security-Policy");
      expect(proxyPolicy, rule.source).toBe(rule.headers[0]?.value);
      expect(proxyPolicy, rule.source).toContain("'unsafe-inline'");
      expect(proxyPolicy, rule.source).not.toContain("'nonce-");
    }
  });
});
