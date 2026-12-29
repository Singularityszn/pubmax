import { existsSync, readFileSync } from "node:fs";

import tsParser from "@typescript-eslint/parser";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

import { VOICE_HONESTY_FENCE_CONFIG } from "./lib/voiceHonestyLint.mjs";
import { ENV_COVERAGE_FENCE_CONFIG } from "./lib/envCoverageLint.mjs";
import { LINE_COUNT_BASELINE } from "./lib/lineCountBaseline.mjs";
import { ACCOUNT_SURFACE_FENCE_CONFIG } from "./lib/accountSurfaceLint.mjs";
import { AVATAR_EXCLUSION_FENCE_CONFIG, avatarExclusionFiles } from "./lib/avatarExclusionLint.mjs";
import { OPERATOR_FACTS_FENCE_CONFIG } from "./lib/operatorFactsLint.mjs";
import { PINT_DROP_FENCE_CONFIG } from "./lib/pintDropLint.mjs";
import { PRICE_AUTHORITY_FENCE_CONFIG } from "./lib/priceAuthorityLint.mjs";
import { PRICE_PULSE_FENCE_CONFIG } from "./lib/pricePulseLint.mjs";
import { PRICE_READ_FENCE_CONFIG, priceReadAllowanceFiles } from "./lib/priceReadLint.mjs";
import { AGENT_TOOLING_PATHS } from "./lib/agentToolingPaths.mjs";
import { importFenceRule } from "./lib/importFenceLint.mjs";
import { DEAL_HONESTY_FENCE_CONFIG, dealSurfaceFiles } from "./lib/dealHonestyLint.mjs";
import { ROUTER_CACHE_FENCE_CONFIG } from "./lib/routerCacheFence.mjs";
import { namedFiles, STATUS_WRITER_FENCE_CONFIG } from "./lib/statusWriterFence.mjs";
import { TIMEZONE_SUITE_FENCE_CONFIG } from "./lib/timezoneSuiteFence.mjs";
import { PAST_BUG_FENCE_CONFIG, suppressionCeilingErrors } from "./lib/pastBugFence.mjs";

const goneAvatarSurfaces = avatarExclusionFiles.filter((file) => !existsSync(new URL(file, import.meta.url)));
if (goneAvatarSurfaces.length > 0) {
  throw new Error(`lib/avatarExclusionLint.mjs names ${goneAvatarSurfaces.join(", ")}, which no longer exists.`);
}

const goneLifecycleFiles = namedFiles().filter((file) => !existsSync(new URL(file, import.meta.url)));
if (goneLifecycleFiles.length > 0) {
  throw new Error(
    `lib/statusWriterFence.mjs names ${goneLifecycleFiles.join(", ")}, which no longer exists. Move the owner to the file that writes it.`,
  );
}

const missingDealSurfaces = dealSurfaceFiles.filter((file) => !existsSync(new URL(file, import.meta.url)));
if (missingDealSurfaces.length > 0) {
  throw new Error(`lib/dealHonestyLint.mjs names ${missingDealSurfaces.join(", ")}, which no longer exists.`);
}

const missingPriceReadFiles = priceReadAllowanceFiles.filter((file) => !existsSync(new URL(file, import.meta.url)));
if (missingPriceReadFiles.length > 0) {
  throw new Error(`Remove stale price-read allowances for missing files: ${missingPriceReadFiles.join(", ")}`);
}

const suppressionErrors = suppressionCeilingErrors(
  JSON.parse(readFileSync(new URL("eslint-suppressions.json", import.meta.url), "utf8")),
);
if (suppressionErrors.length > 0) throw new Error(suppressionErrors.join("\n"));

// Retired rollout flags. Every block that sets no-restricted-syntax spreads
// these, because a later block replaces the rule's options for its files.
const RETIRED_FLAG_SYNTAX = [
  {
    selector: "Identifier[name='PUBMAX_MAP_ROUTE_TRANSFER']",
    message: "PUBMAX_MAP_ROUTE_TRANSFER is a retired rollout flag.",
  },
  {
    selector: "Literal[value='PUBMAX_MAP_ROUTE_TRANSFER']",
    message: "PUBMAX_MAP_ROUTE_TRANSFER is a retired rollout flag.",
  },
  {
    selector: "Identifier[name='PUBMAX_TONIGHT_GROUPING']",
    message: "PUBMAX_TONIGHT_GROUPING is a retired rollout flag.",
  },
  {
    selector: "Literal[value='PUBMAX_TONIGHT_GROUPING']",
    message: "PUBMAX_TONIGHT_GROUPING is a retired rollout flag.",
  },
  {
    selector: "Identifier[name='PUBMAX_PAL_HANDOFF']",
    message: "PUBMAX_PAL_HANDOFF is a retired rollout flag.",
  },
  {
    selector: "Literal[value='PUBMAX_PAL_HANDOFF']",
    message: "PUBMAX_PAL_HANDOFF is a retired rollout flag.",
  },
];

// A price publisher link goes through lib/priceSourceLink.ts, which refuses
// unsafe URLs and says "Link unavailable." (docs/VOICE.md). Spread into every
// block that sets no-restricted-syntax for app/ and components/.
const PRICE_SOURCE_HREF_SYNTAX = [
  {
    selector:
      "JSXAttribute[name.name='href'] > JSXExpressionContainer :matches(JSXExpressionContainer > MemberExpression, ChainExpression > MemberExpression):matches([object.name='publisher'], [object.property.name='publisher'], [object.property.name='sourcedPrice'], [object.property.name='listed'])",
    message: "Check a price publisher link with safePriceSourceHref.",
  },
];

// A location request erases the tab's map view first. lib/mapLocationExposure.ts owns both calls.
const LOCATION_REQUEST_SYNTAX = [
  {
    selector: "CallExpression[callee.property.name=/^(getCurrentPosition|watchPosition)$/]",
    message: "Ask for location with requestCurrentPosition or watchCurrentPosition from lib/mapLocationExposure.ts.",
  },
];

const PHOTO_LIBRARY_SYNTAX = [
  {
    selector: "JSXOpeningElement[name.name='input'] > JSXAttribute[name.name='capture']",
    message: "On an iPhone, capture opens the camera and hides the photo library. Only a button that names the camera may use it.",
  },
];

// A typed-route call given a Route value names its type argument, so tsc
// skips inferring it against every route. The inference cost about 2 s a call
// and ran the full typecheck out of memory. A literal href keeps inference.
const TYPED_ROUTE_SYNTAX = [
  {
    selector:
      "JSXOpeningElement[name.name='Link']:not([typeArguments]) > JSXAttribute[name.name='href'] > JSXExpressionContainer > :not(Literal, TemplateLiteral, ObjectExpression)",
    message: "Write <Link<string> href={route}>: the href is already a Route.",
  },
  {
    selector:
      "CallExpression:not([typeArguments])[callee.property.name=/^(push|replace|prefetch)$/][callee.object.name=/[Rr]outer$/] > .arguments:first-child:not(Literal, TemplateLiteral)",
    message: "Write router.push<string>(route): the href is already a Route.",
  },
  {
    selector:
      "CallExpression:not([typeArguments])[callee.name=/^(redirect|permanentRedirect)$/] > .arguments:first-child:not(Literal, TemplateLiteral)",
    message: "Write redirect<string>(route): the href is already a Route.",
  },
  {
    selector:
      "CallExpression:not([typeArguments])[callee.name=/^warm(Nav|Map)Route$/] > .arguments:nth-child(2):not(Literal, TemplateLiteral)",
    message: "Write warmNavRoute<string>(router, route): the href is already a Route.",
  },
];

const eslintConfig = [
  {
    ignores: [
      // The directories agent tooling writes into this checkout. One list,
      // shared with knip: see lib/agentToolingPaths.mjs for why.
      ...AGENT_TOOLING_PATHS,
      // This tree's own build output and generated artifacts.
      ".next/**",
      ".next-*/**",
      ".vercel/**",
      "node_modules/**",
      "desktop/target/**",
      "coverage/**",
      "public/data/**",
      "types/database.ts",
      // Copied from the pinned MapLibre and ElevenLabs packages by `npm run dev` and `npm run build`.
      "public/vendor/maplibre/**",
      "public/vendor/elevenlabs/**",
      "data/**",
      // Generated verification artifacts - never hand-authored source.
      "test-results/**",
      "playwright-report/**",
      // Local co-dev scratch probes (also gitignored); not part of the app.
      "scratch-*.mjs",
    ],
  },
  ...nextVitals,
  ...nextTypescript,
  {
    files: ["**/*.{js,jsx,mjs,cjs,ts,tsx}"],
    rules: { "max-lines": ["error", { max: 800 }] },
  },
  ...Object.entries(LINE_COUNT_BASELINE).map(([file, max]) => ({
    files: [file.replace(/[\[\]*?{}!()]/g, "\\$&")],
    rules: { "max-lines": ["error", { max }] },
  })),
  {
    // eslint-plugin-react still auto-detects React via the removed ESLint 10
    // RuleContext.getFilename() API (jsx-eslint/eslint-plugin-react#3977). Pin
    // the version so detect never runs. Drop once that plugin declares eslint 10.
    settings: {
      react: {
        version: "19",
      },
    },
  },
  {
    // eslint-config-next still parses JS/MJS with a Babel scope manager that
    // lacks ScopeManager#addGlobals (vercel/next.js#89764). Use the TS parser
    // for those extensions only; leave typescript-eslint's TS config alone.
    files: ["**/*.{js,mjs,cjs,jsx}"],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        ecmaFeatures: { jsx: true },
      },
    },
  },
  {
    // Code-quality signal, not a build gate. Keeping complexity as a warning
    // surfaces new sprawl without blocking existing code. Ratchet the threshold
    // down as functions get refactored.
    rules: {
      complexity: ["warn", 35],
    },
  },
  {
    // A stray `;` on its own line and an empty `{}` block are what a mechanical
    // edit leaves behind when it lifts a statement out and does not read the
    // line back. Both are errors because warnings do not fail lint.
    // docs/CI_RUNBOOK.md owns the merge requirements.
    // The matching export-list debris (`export { a, b,  }`) has no core rule.
    rules: {
      "no-empty": ["error", { allowEmptyCatch: true }],
      "no-extra-semi": "error",
    },
  },
  {
    files: [
      "app/**/*.{js,jsx,mjs,cjs,ts,tsx}",
      "components/**/*.{js,jsx,mjs,cjs,ts,tsx}",
      "lib/**/*.{js,jsx,mjs,cjs,ts,tsx}",
      "scripts/**/*.{js,jsx,mjs,cjs,ts,tsx}",
      "next.config.mjs",
      "playwright.config.ts",
      "proxy.ts",
    ],
    rules: {
      "no-restricted-syntax": ["error", ...RETIRED_FLAG_SYNTAX, ...TYPED_ROUTE_SYNTAX, ...LOCATION_REQUEST_SYNTAX],
    },
  },
  {
    files: ["lib/mapLocationExposure.ts"],
    rules: {
      "no-restricted-syntax": ["error", ...RETIRED_FLAG_SYNTAX, ...TYPED_ROUTE_SYNTAX],
    },
  },
  {
    files: ["app/**/*.{jsx,tsx}", "components/**/*.{jsx,tsx}"],
    rules: {
      "no-restricted-syntax": ["error", ...RETIRED_FLAG_SYNTAX, ...TYPED_ROUTE_SYNTAX, ...LOCATION_REQUEST_SYNTAX, ...PRICE_SOURCE_HREF_SYNTAX, ...PHOTO_LIBRARY_SYNTAX],
    },
  },
  {
    // /map revalidates, so its read of the eager cell also runs on the server,
    // which holds only the files Next traced. Next traces a path it can read
    // statically: string literals joined to process.cwd().
    files: ["lib/mapOpeningPreview.server.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...RETIRED_FLAG_SYNTAX,
        ...TYPED_ROUTE_SYNTAX,
        ...LOCATION_REQUEST_SYNTAX,
        {
          selector:
            "CallExpression:matches([callee.name='join'], [callee.property.name='join'])[arguments.0.callee.property.name='cwd'] > .arguments:not(:first-child):not(Literal)",
          message: "Spell this path as string literals so Next traces the file into the /map server bundle.",
        },
      ],
    },
  },
  {
    // lib/ sits below components/. mapWarmup's dynamic import warms the canvas chunk on purpose.
    files: ["lib/**/*.{js,jsx,mjs,cjs,ts,tsx}"],
    plugins: {
      "lib-layer": {
        rules: {
          imports: importFenceRule([
            {
              pattern: /^(?:@\/|(?:\.\.\/)+)components\//,
              allowedIn: ["lib/mapWarmup.ts"],
              message: "lib/ may not import from components/. Move the shared piece into lib/.",
            },
          ]),
        },
      },
    },
    rules: { "lib-layer/imports": "error" },
  },
  {
    // Each file needs one constant or one check. The module refused here owns it together with a
    // layer of data or code, and put 20 to 79 KB of script on a page's first load.
    files: ["lib/{wanted,loggedPints,openCrawl,socialCrew,addLink}.ts", "components/plan/PlanStopList.tsx"],
    plugins: {
      "first-load": {
        rules: {
          imports: importFenceRule(
            [
              [/^@\/lib\/ukBasePubs$/, ["lib/wanted.ts", "lib/loggedPints.ts"], "@/lib/cityVenueIds"],
              [/^@\/lib\/plan$/, ["lib/openCrawl.ts", "lib/socialCrew.ts"], "@/lib/planStopCount"],
              [/^@\/lib\/profiles$/, ["lib/addLink.ts"], "@/lib/profileHandle"],
              [/^@\/lib\/planComposerHandoff$/, ["components/plan/PlanStopList.tsx"], "@/lib/planCopy"],
            ].map(([pattern, onlyIn, leaf]) => ({
              pattern,
              onlyIn,
              valueOnly: true,
              message: `This import puts a whole layer on a page's first load. Read the value from ${leaf}.`,
            })),
          ),
        },
      },
    },
    rules: { "first-load/imports": "error" },
  },
  {
    // fast-check 5 returns a promise from fc.assert. A call that is neither
    // awaited nor returned lets a failing property pass its test.
    files: ["__tests__/**/*.{ts,tsx}", "e2e/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": ["error", {
        selector: "ExpressionStatement > CallExpression[callee.object.name='fc'][callee.property.name='assert']",
        message: "Await fc.assert. fast-check 5 returns a promise, so an unawaited property cannot fail its test.",
      }],
    },
  },
  {
    // Schema-generated output grows with migrations, not hand-written module complexity.
    files: ["types/database.ts"],
    rules: { "max-lines": "off" },
  },
  // The client router cache is only safe while no page reads the request's
  // credential and nothing calls router.refresh(). See lib/routerCacheFence.mjs.
  ...VOICE_HONESTY_FENCE_CONFIG,
  ...ENV_COVERAGE_FENCE_CONFIG,
  ...ROUTER_CACHE_FENCE_CONFIG,
  ...AVATAR_EXCLUSION_FENCE_CONFIG,
  // One writer module per persisted lifecycle. See lib/statusWriterFence.mjs.
  ...STATUS_WRITER_FENCE_CONFIG,
  ...PRICE_READ_FENCE_CONFIG,
  ...PRICE_AUTHORITY_FENCE_CONFIG,
  ...PRICE_PULSE_FENCE_CONFIG,
  ...ACCOUNT_SURFACE_FENCE_CONFIG,
  ...OPERATOR_FACTS_FENCE_CONFIG,
  ...PINT_DROP_FENCE_CONFIG,
  ...DEAL_HONESTY_FENCE_CONFIG,
  ...TIMEZONE_SUITE_FENCE_CONFIG,
  ...PAST_BUG_FENCE_CONFIG,
];

export default eslintConfig;
