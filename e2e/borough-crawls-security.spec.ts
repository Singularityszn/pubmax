import { test, expect } from "@playwright/test";

// Response security headers and closed reads, from a real server.

// The prerendered documents (proxy.ts, CDN_CACHED_DOCUMENT_PATHS): `/` and
// `/map` by captain decision 2026-08-09, `/near` by the 2026-09-05
// widening. A CDN copy cannot carry a per-request nonce, so the
// inline slot is 'unsafe-inline' on each — and a nonce would be worse than
// none, because the same one would go to everybody.
const CDN_CACHED_DOCUMENTS = ["/", "/map", "/near"];

test.describe("security headers", () => {
  for (const path of CDN_CACHED_DOCUMENTS) {
    test(`${path} serves the cached-document Content-Security-Policy`, async ({ page }) => {
      const response = await page.goto(path);
      expect(response?.status()).toBe(200);

      const csp = response?.headers()["content-security-policy"];
      expect(csp).toBeTruthy();
      // Sanity-check a couple of the load-bearing directives from proxy.ts
      // rather than pinning the whole string (which would make this test
      // brittle to any future directive tweak).
      expect(csp).toMatch(/default-src 'self'/);
      expect(csp).toMatch(/frame-ancestors 'none'/);
      expect(csp).toMatch(/object-src 'none'/);
      expect(csp).toMatch(/script-src[^;]*'unsafe-inline'/);
      expect(csp).not.toMatch(/script-src[^;]*'nonce-/);
      // A prerendered document is what `next start` serves as a static copy:
      // the response says so in its own cache header, where a per-request
      // render answers private, no-store.
      const cacheControl = response?.headers()["cache-control"] ?? "";
      expect(cacheControl, path).toMatch(/s-maxage=\d+/);
      expect(cacheControl, path).not.toMatch(/no-store/);
    });
  }

  test("a route that resolves identity still gets the per-request nonce", async ({
    page,
  }) => {
    // The other half of the same decision: the exception is a closed set of
    // public documents, and it may never spread to a route where a session is
    // resolved or a handle is printed.
    const response = await page.goto("/login");
    expect(response?.status()).toBe(200);

    const csp = response?.headers()["content-security-policy"];
    expect(csp).toMatch(/script-src[^;]*'nonce-[^']+'/);
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    expect(response?.headers()["cache-control"] ?? "").toMatch(/no-store/);
  });

  test("the prerendered documents name nobody", async ({ page }) => {
    // One prerendered copy is handed to every stranger, so the document itself
    // must carry no person. Everything about the viewer is fetched after load.
    for (const path of CDN_CACHED_DOCUMENTS) {
      const response = await page.goto(path);
      expect(response?.status(), path).toBe(200);
      // An object rendered as text arrives entity-escaped (&quot;), and a
      // query string in an attribute arrives with &amp;, so the document is
      // read with those decoded before any pattern looks at it.
      const html = ((await response?.text()) ?? "")
        .replace(/&quot;|&#0*34;|&#x0*22;/gi, '"')
        .replace(/&#0*39;|&#x0*27;|&apos;/gi, "'")
        .replace(/&amp;/gi, "&");
      expect(html, path).not.toMatch(/pubmax_handle/);
      expect(html, path).not.toMatch(/"handle":\s*"[^"]+"/);
      // A token VALUE is the leak. The names alone ride in the inline auth
      // callback check (callbackHash.get("access_token")), which reads the
      // reader's own URL in the browser and carries nothing.
      expect(html, path).not.toMatch(/\\?"(?:access|refresh)_token\\?"\s*:\s*\\?"[^"\\]+/);
      expect(html, path).not.toMatch(/(?:access|refresh)_token=[A-Za-z0-9._-]{8,}/);
      expect(html, path).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\./);
    }
  });

  test("/ sets X-Frame-Options DENY (aligned with CSP frame-ancestors 'none')", async ({ page }) => {
    const response = await page.goto("/");
    expect(response?.status()).toBe(200);

    const xfo = response?.headers()["x-frame-options"];
    // DENY is the canonical value; absent is acceptable only when CSP
    // frame-ancestors 'none' alone governs framing (we send both).
    if (xfo) {
      expect(xfo.toUpperCase()).toBe("DENY");
    }
  });

  test("GET /api/pint-drops does not expose Access-Control-Allow-Origin", async ({ request }) => {
    const response = await request.get("/api/pint-drops");
    expect(response.status()).toBeLessThan(500);
    expect(response.headers()["access-control-allow-origin"]).toBeUndefined();
  });

  test("/ serves HSTS and Cross-Origin-Opener-Policy when configured", async ({ page }) => {
    const response = await page.goto("/");
    expect(response?.status()).toBe(200);
    const headers = response?.headers() ?? {};
    // HSTS is set in next.config.mjs for production; preview may omit it.
    const hsts = headers["strict-transport-security"];
    if (hsts) {
      expect(hsts.toLowerCase()).toContain("max-age=");
    }
    const coop = headers["cross-origin-opener-policy"];
    if (coop) {
      expect(coop.toLowerCase()).toMatch(/same-origin/);
    }
  });

  test("unauthenticated admin session probe does not leak a session", async ({ request }) => {
    const response = await request.get("/api/admin/session");
    expect(response.status()).toBeLessThan(500);
    const body = (await response.json()) as { authenticated?: boolean };
    expect(body.authenticated).toBe(false);
  });

  test("GET /api/messages without identity stays closed or empty (no CORS)", async ({ request }) => {
    const response = await request.get("/api/messages");
    expect(response.status()).toBeLessThan(500);
    expect(response.headers()["access-control-allow-origin"]).toBeUndefined();
    // Anonymous may get 200 empty inbox, 400/401/403 depending on Wave I gate —
    // never a cross-origin allow header and never a 5xx from the ownership seam.
    expect([200, 400, 401, 403]).toContain(response.status());
  });
});
