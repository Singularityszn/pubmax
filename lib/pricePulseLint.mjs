import { importFenceRule } from "./importFenceLint.mjs";

// Price Pulse is research about other people's words, and nothing in it may
// feed a price surface (lib/pricePulse.ts owns the law). Only its own route,
// its share card and the sitemap may know it exists. A new importer is a
// review question, so it fails lint until it is named here.

const LIB = /^(?:@\/lib\/|(?:\.\.?\/)+(?:lib\/)?)/;
const pulseModule = (name) => new RegExp(`${LIB.source}${name}(?:\\.[cm]?[jt]sx?)?$`);

const fences = [
  {
    pattern: pulseModule("pricePulse(?:Editions|Explainer|\\.server)?"),
    allowedIn: [
      "app/price-pulse/page.tsx",
      "app/price-pulse/opengraph-image.tsx",
      "app/sitemap.ts",
      "lib/pricePulse.server.ts",
      "lib/pricePulseExplainer.ts",
    ],
    message: "Only the /price-pulse route, its share card and the sitemap may import Price Pulse. Nothing in it may feed a price surface.",
  },
  {
    // The share card carries no edition: an unapproved one must never render.
    pattern: pulseModule("pricePulseEditions"),
    allowedIn: ["app/price-pulse/page.tsx", "app/sitemap.ts"],
    message: "Only the /price-pulse page and the sitemap may read Price Pulse editions.",
  },
  {
    pattern: pulseModule("pricePulse"),
    importNames: ["publishedEditions"],
    allowedIn: ["app/price-pulse/page.tsx", "app/sitemap.ts"],
    message: "Only the /price-pulse page and the sitemap may read Price Pulse editions.",
  },
  {
    pattern: /^(?:@\/|(?:\.\.\/)+)data\/price-pulse\//,
    allowedIn: ["lib/pricePulseEditions.ts"],
    message: "Price Pulse edition files are registered in lib/pricePulseEditions.ts and read through it alone.",
  },
];

export const PRICE_PULSE_FENCE_CONFIG = [{
  files: ["{app,components,lib,scripts}/**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}"],
  plugins: { "price-pulse": { rules: { imports: importFenceRule(fences) } } },
  rules: { "price-pulse/imports": "error" },
}];
