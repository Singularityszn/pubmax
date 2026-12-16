"use client";

import type { Route } from "next";
import { saveComparisonSeed } from "@/lib/pubComparisonSeed";
import { comparisonCatalogueServing, type PubComparisonSeed } from "@/lib/pubComparison";

const comparisonUrl = "/plan#compare-pubs" satisfies Route;

export default function ComparisonEntry({ seed, className }: { seed: PubComparisonSeed; className?: string }) {
  const serving = comparisonCatalogueServing({ ...seed, serving: seed.serving ?? null });
  if (!serving) return null;
  // A soft transition can leave the map open after Plan loads. Use a document
  // navigation and carry the selected serving in this tab's session storage.
  // eslint-disable-next-line @next/next/no-html-link-for-pages -- this handoff requires browser navigation.
  return <a href={comparisonUrl} className={className}
    onClick={() => saveComparisonSeed({ ...seed, serving })}>Compare nearby pubs</a>;
}
