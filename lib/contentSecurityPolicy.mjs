// THE ONE CONTENT-SECURITY-POLICY BUILDER, FOR THE PROXY AND FOR THE CONFIG.
//
// proxy.ts builds a policy per request with a fresh nonce. The five public
// documents in lib/cdnDocumentEdge.mjs never run the proxy on the canonical
// host (task vercel-f1-cdn-documents): their policy carries `'unsafe-inline'`
// in the nonce slot and is otherwise a pure function of the build's env, so
// next.config.mjs ships it as a static `headers()` rule with no function in
// the path. Both callers build it HERE, so the two copies cannot drift:
// `__tests__/cdnDocumentEdge.test.ts` holds the config header to the policy
// securityProxy answers for the same path under the same env.
//
// This is plain ESM with a `.d.mts` sidecar (the `lib/staticAssetPrefixes.mjs`
// pattern) because next.config.mjs cannot import TypeScript.
// lib/supabaseCsp.ts re-exports the Supabase parser below for TypeScript callers.

function supabaseOriginFromUrl(url) {
  const trimmed = url?.trim();
  if (!trimmed) return null;
  try {
    const { protocol, host } = new URL(trimmed);
    if (protocol !== "https:" && protocol !== "http:") return null;
    if (!host.endsWith(".supabase.co")) return null;
    return `${protocol}//${host}`;
  } catch {
    return null;
  }
}

/**
 * Exact Supabase origins for CSP connect-src / img-src. Wildcard `*.supabase.co`
 * would allow exfiltration to any tenant project; pin the configured project
 * host instead. Null when no Supabase project URL is set.
 */
export function supabaseCspOriginsFromEnv(env) {
  const https =
    supabaseOriginFromUrl(env.NEXT_PUBLIC_SUPABASE_URL) ??
    supabaseOriginFromUrl(env.SUPABASE_URL);
  if (!https) return null;
  const wss = https.replace(/^https:/, "wss:").replace(/^http:/, "ws:");
  return { https, wss };
}

/**
 * Local development may point NEXT_PUBLIC_SUPABASE_URL at an auth stack on
 * this machine (`supabase start`, or a stub GoTrue for keyless auth testing);
 * the `*.supabase.co` allowance never covers that origin, so browser sign-in
 * silently dies under the CSP. The extra origin joins connect-src only under
 * `next dev`: production builds never widen.
 */
export function devSupabaseConnectOrigin(env, isDev) {
  if (!isDev) return null;
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  if (!url) return null;
  try {
    const origin = new URL(url).origin;
    return origin.endsWith(".supabase.co") ? null : origin;
  } catch {
    return null;
  }
}

/**
 * The script slot a prerendered document takes instead of a nonce. A CDN copy
 * is handed to every visitor, so it cannot carry a per-request secret. What it
 * costs is exactly this: Next's own inline RSC bootstrap and our two inline
 * blocks in app/layout.tsx (speculation rules, site JSON-LD) are admitted by
 * being inline rather than by carrying a secret. Those documents render no
 * personal data and take no user input into markup.
 */
export const CDN_DOCUMENT_INLINE_SCRIPT_SOURCE = "'unsafe-inline'";

/**
 * The policy, as one string.
 *
 * `inlineScriptSource` is `'nonce-<value>'` on every per-request document and
 * CDN_DOCUMENT_INLINE_SCRIPT_SOURCE on a prerendered one; it is the ONLY input
 * that differs between them.
 */
export function buildContentSecurityPolicy({
  inlineScriptSource,
  isDev,
  supabase,
  devSupabaseConnect,
}) {
  const supabaseImg = supabase ? ` ${supabase.https}` : "";
  const supabaseConnect = supabase ? ` ${supabase.https} ${supabase.wss}` : "";
  let devConnect = "";
  if (isDev && devSupabaseConnect) {
    devConnect = ` ${devSupabaseConnect}`;
    // Realtime uses the local Auth server's port with a WebSocket scheme.
    if (/^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(devSupabaseConnect)) {
      devConnect += ` ${devSupabaseConnect.replace(/^http/, "ws")}`;
    }
  }

  // script-src: NO 'unsafe-inline' on a nonced document (browsers ignore
  //   'unsafe-inline' whenever a nonce is present anyway). 'self' covers the
  //   external theme-init + the async /_next/static chunk bundles;
  //   'nonce-<value>' covers Next's inline RSC bootstrap + hydration payload
  //   and our own nonce-stamped inline scripts. Local `next dev` additionally
  //   gets 'unsafe-eval' because React's development tooling uses eval for
  //   call-stack reconstruction; production never does.
  //   NB: no 'strict-dynamic' — it would make the browser ignore the 'self'
  //   source expression, blocking the parser-inserted external theme-init.js;
  //   Next's chunk loading is happy under plain 'self' + a nonce'd bootstrap.
  //   The external host is va.vercel-scripts.com for Vercel Analytics.
  //   Vercel injects its tag itself, so it carries no nonce of ours; the script
  //   is still consent-gated in the app (`beforeSend` cancels pre-consent
  //   pageviews — docs/OBSERVABILITY_CERTIFICATION.md), so allowing that origin
  //   does not widen what may be collected, only what may load.
  //   Speed Insights loads same-origin `/_vercel/speed-insights/*` (script +
  //   vitals beacon) under `'self'` in script-src and connect-src; it is also
  //   consent-gated in the app (`beforeSend` cancels pre-consent vitals).
  //   Voice AudioWorklets are same-origin files under /vendor/elevenlabs,
  //   copied by `npm run dev` and `npm run build` and passed as workletPaths
  //   when a session starts. data: and blob: are not script sources: a data:
  //   URL would run without a nonce.
  const scriptSrc = `script-src 'self' ${inlineScriptSource} https://va.vercel-scripts.com${isDev ? " 'unsafe-eval'" : ""}`;

  // The baseline non-script directives below follow the previous static CSP in
  // next.config.mjs. See that file's history for the per-directive rationale.
  return [
    "default-src 'self'",
    scriptSrc,
    "style-src 'self' 'unsafe-inline'",
    // img-src is deliberately MINIMAL — a "proxy-or-nothing" guard (image
    // rights audit U9, docs/IMAGE_RIGHTS_AUDIT_2026-07-21.md). Only origins the
    // BROWSER loads directly are listed: Wikimedia (landmark stories on the map
    // + /landmark/[id], via Special:FilePath, whose redirect chain ends on
    // thumb.wikimedia.org for a sized file and upload.wikimedia.org for the
    // original; MEASURED 2026-09-05, a width-sized request 302s to
    // Special:Redirect/file, then 301s to thumb.wikimedia.org, and a host
    // missing here drew every landmark hero as a broken-image glyph with the
    // credit bar still under it), the Greene King Sitecore DAM (the 4 food-menu tiles
    // MenuCategoryGrid renders raw), *.supabase.co (community Pint Drop photos +
    // user avatars, our own bucket) and *.googleusercontent.com (Google IdP
    // sign-in/profile avatars). Other venue photos load through the same-origin
    // /api/image-proxy under 'self' and need no entry here. The proxy's trust
    // contract is in docs/SECURITY_POSTURE.md.
    // The brand/platform origins that USED to be listed
    // (jdwetherspoon, greeneking, staticflickr, tripadvisor, squarespace-cdn,
    // inapub, wixstatic, whatpub S3, gstatic) were dead — never loaded directly —
    // and were removed so a future direct hotlink of unlicensed imagery fails
    // visibly instead of silently shipping. Do NOT re-add a third-party image
    // host here: route it through /api/image-proxy (and license it) instead.
    `img-src 'self' data: blob: https://commons.wikimedia.org https://upload.wikimedia.org https://thumb.wikimedia.org${supabaseImg} https://*.googleusercontent.com https://gkbr-p-001.sitecorecontenthub.cloud`,
    // media-src: a Social video plays from its same-origin door, which hands
    // a two-minute signed Storage URL on to the player (our own bucket, the
    // same origin img-src already admits), and from blob: for the composer's
    // local preview before upload. No third-party media host belongs here.
    `media-src 'self' blob:${supabaseImg}`,
    "font-src 'self' data: https://tiles.openfreemap.org",
    `connect-src 'self' https://tiles.openfreemap.org https://basemaps.cartocdn.com https://tiles.basemaps.cartocdn.com${supabaseConnect} wss://api.elevenlabs.io https://api.elevenlabs.io${devConnect}`,
    // MapLibre's tile workers and the offline service worker.
    "worker-src 'self' blob:",
    "child-src blob:",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join("; ");
}

/**
 * Every env-derived input to the policy, read from one env object. proxy.ts
 * passes `process.env` at request time; next.config.mjs passes it at build
 * time. On Vercel those are the same values: an env change needs a redeploy.
 */
export function contentSecurityPolicySources(env) {
  const isDev = env.NODE_ENV === "development";
  return {
    isDev,
    supabase: supabaseCspOriginsFromEnv(env),
    devSupabaseConnect: devSupabaseConnectOrigin(env, isDev),
  };
}

/** The whole policy a prerendered public document ships with. */
export function cdnDocumentContentSecurityPolicy(env) {
  return buildContentSecurityPolicy({
    ...contentSecurityPolicySources(env),
    inlineScriptSource: CDN_DOCUMENT_INLINE_SCRIPT_SOURCE,
  });
}
