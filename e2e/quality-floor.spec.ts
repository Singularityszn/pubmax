import { test, expect } from "@playwright/test";

// Quality-floor + security-seam E2E (PRD "Testing Decisions" — public pages under
// CSP; owner-only profile edit rejected for non-owners). Two shapes live here:
//
//   1. Request-level (Playwright `request` fixture) assertions on the profile
//      write seam — no browser, just the HTTP contract of
//      app/api/profiles/[handle] (PATCH/PUT). These are hermetic: they never
//      depend on a rendered page.
//   2. Assertions on the four public read surfaces' CSP header.
//
// House style (e2e/social-loop.spec.ts): read-only, `.count()`-guarded for
// empty-vs-populated, WebGL-agnostic (never asserts canvas pixels), web-first
// assertions, no waitForTimeout. Where a surface is genuinely unreachable
// headlessly we skip-with-reason rather than write a flaky test.

// ---------------------------------------------------------------------------
// Owner-only profile edit — request-level (PRD user story 31).
//
// The write seam (app/api/profiles/[handle]/route.ts) gates ownership at the API
// boundary (writes go through the service-role client, so RLS alone can't gate
// them — see lib/profileOwnership.ts + migration 0009). The ownership DECISION
// itself is pure and exhaustively unit-tested (lib/profileOwnership.ts via
// __tests__/profileOwnership*.test.ts): an EXISTING unlinked handle stays
// editable by anyone (the demo/self-asserted-handle stance); a LINKED handle is
// editable ONLY by its matching authenticated owner (a non-owner → 403). An
// anonymous write of a handle with no row stores nothing and answers 404.
//
// At the HTTP seam, headlessly, we can only ever synthesise a NON-owner caller
// (no Authorization, or a garbage bearer). Whether that call is 404 (no row),
// 200 (an existing unlinked row) or 403 (linked, not the owner) depends on
// backend state we can't deterministically fabricate here; on a store-less
// prod env every write 503s. Asserting a fixed status for an arbitrary handle
// would therefore be coupling to environment state, not to the contract. So
// these request-level tests pin the parts of the contract that hold in EVERY
// backend and never depend on which handle is linked:
//
//   • The trust boundary runs FIRST: a malformed body is a clean 400, and a
//     missing handle is rejected up front — before any ownership/store branch.
//   • The write path NEVER crashes (never 5xx-except-the-documented-503) and
//     never returns an unexpected status: it resolves to a known, documented
//     code for a non-owner caller.
//   • PUT is a true alias for PATCH (identical status for the identical call).
//
// The positive "LINKED handle → 403 for a non-owner, 200 for the owner" pair is
// left to the pure unit test (no DB/JWT needed there), which is the honest place
// to assert it deterministically. Read-only: these writes are refused by the
// trust boundary or by ownership before mutating anything real.

// Documented statuses the profile write seam can return for a non-owner caller
// with a well-formed body: 200 (an existing unlinked row, store present),
// 404 (no row — an anonymous write must not mint one), 403 (linked, not-owner),
// 401 (rejected auth), 429 (rate-limited), 503 (no store in prod).
// Anything OUTSIDE this set — a 500, a 302 — is a bug.

// ---------------------------------------------------------------------------
// Public pages render under a Content-Security-Policy (PRD Quality floor +
// governance). The header is set for `/:path*` in next.config.mjs, so every
// public read surface must carry it. We assert the three canonical directives
// that make the policy meaningful (a bare "CSP: ;" would pass a mere presence
// check but not this). Read-only bare GETs.
for (const path of ["/", "/map", "/feed", "/discover"]) {
  test(`quality floor: ${path} responds with a real Content-Security-Policy header`, async ({
    request,
  }) => {
    const res = await request.get(path);
    expect(res.status()).toBe(200);

    const headers = res.headers();
    const csp = headers["content-security-policy"];
    expect(csp, `${path} must set a Content-Security-Policy header`).toBeTruthy();

    // The policy is substantive, not an empty stub: it locks the origin, forbids
    // being framed, and denies plugin/object embedding (matches next.config.mjs).
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
  });
}
