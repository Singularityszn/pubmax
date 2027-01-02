import { readFileSync } from "node:fs";

export const PLATFORM_OWNED = {
  // Set by the Node runtime and by the test runners.
  NODE_ENV: "Node runtime / test runner",
  VITEST: "vitest",
  VITEST_WORKER_ID: "vitest",
  // Set by Next.js itself during build and at runtime.
  NEXT_PHASE: "Next.js build phase marker",
  NEXT_RUNTIME: "Next.js runtime target (nodejs / edge / client)",
  NEXT_DEPLOYMENT_ID: "Next.js deployment marker",
  NEXT_DIST_DIR: "Next.js build directory (npm scripts pass it)",
  NEXT_PUBLIC_MAPLIBRE_VERSION: "next.config.mjs env, from the installed maplibre-gl package",
  NEXT_PUBLIC_MAPLIBRE_BUNDLE: "next.config.mjs env, from the MapLibre browser build",
  NEXT_PUBLIC_VENUE_ALIASES: "next.config.mjs env, from the flattened venue redirects",
  // Set by the Vercel platform on a deployment.
  VERCEL: "Vercel platform",
  VERCEL_ENV: "Vercel platform",
  VERCEL_URL: "Vercel platform deployment hostname",
  VERCEL_BRANCH_URL: "Vercel platform branch hostname",
  VERCEL_DEPLOYMENT_ID: "Vercel platform",
  // Injected by next.config.mjs from lib/buildInfo.mjs at build time.
  PUBMAX_BUILD_COMMIT_SHA: "next.config.mjs env, from lib/buildInfo.mjs",
  PUBMAX_BUILD_COMMIT_SHA_SOURCE: "next.config.mjs env, from lib/buildInfo.mjs",
  PUBMAX_BUILD_TIME: "next.config.mjs env, from lib/buildInfo.mjs",
  PUBMAX_UK_OSM_DIGEST: "next.config.mjs env, from the UK OSM source at build time",
  // Injected by next.config.mjs from lib/analyticsAttribution.mjs at build time.
  PUBMAX_ANALYTICS_ENVIRONMENT: "next.config.mjs env, from lib/analyticsAttribution.mjs",
  // Set by the Playwright harness (playwright.config.ts webServer.env).
  PUBMAX_E2E_SOCIAL_FIXTURE: "playwright.config.ts webServer.env",
  PUBMAX_E2E_SOCIAL_PROFILE_DIR: "playwright.config.ts webServer.env",
  PW_NEXT_DIST_DIR: "playwright.config.ts",
  NEXT_PUBLIC_POSTHOG_E2E_ALLOW_BOT: "playwright.config.ts webServer.env",
  PUBMAX_E2E_RATE_LIMIT_MAX:
    "playwright.config.ts webServer.env (test-only limiter allowance)",
  // Test seam: redirects the generated venue-detail read at a fixture tree.
  PUBMAX_VENUE_DETAIL_DIR: "test seam (lib/venueDetailArtifact.server.ts)",
};


export function envCoverageRule(documented, platformOwned = PLATFORM_OWNED) {
  const allowed = new Set([...documented, ...Object.keys(platformOwned)]);
  const isEnv = (node) => node?.type === "MemberExpression" && !node.computed &&
    node.object.type === "Identifier" && node.object.name === "process" &&
    node.property.name === "env";
  return {
    meta: { type: "problem", schema: [], messages: { undocumented: "Document {{name}} in .env.example or identify its platform owner." } },
    create(context) {
      const check = (node, name) => {
        if (typeof name === "string" && !allowed.has(name)) {
          context.report({ node, messageId: "undocumented", data: { name } });
        }
      };
      return {
        MemberExpression(node) {
          if (!isEnv(node.object)) return;
          if (!node.computed && node.property.type === "Identifier") check(node, node.property.name);
          if (node.computed && node.property.type === "Literal") check(node, node.property.value);
          if (node.computed && node.property.type === "TemplateLiteral" && node.property.expressions.length === 0) {
            check(node, node.property.quasis[0].value.cooked);
          }
        },
        VariableDeclarator(node) {
          if (!isEnv(node.init) || node.id.type !== "ObjectPattern") return;
          for (const property of node.id.properties) {
            if (property.type !== "Property") continue;
            if (!property.computed && property.key.type === "Identifier") check(property, property.key.name);
            if (property.key.type === "Literal") check(property, property.key.value);
          }
        },
      };
    },
  };
}

const example = readFileSync(new URL("../.env.example", import.meta.url), "utf8");
const documented = [...example.matchAll(/^\s*([A-Z][A-Z0-9_]*)=/gm)].map((match) => match[1]);
export const ENV_COVERAGE_FENCE_CONFIG = [{
  files: ["app/**/*.{js,jsx,mjs,cjs,ts,tsx}", "lib/**/*.{js,jsx,mjs,cjs,ts,tsx}"],
  plugins: { "env-coverage": { rules: { documented: envCoverageRule(documented) } } },
  rules: { "env-coverage/documented": "error" },
}];
