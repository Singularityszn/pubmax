"use client";

import Link from "next/link";
import { saveComparisonSeed } from "@/lib/pubComparisonSeed";
import { comparisonCatalogueServing, type PubComparisonSeed } from "@/lib/pubComparison";

export default function ComparisonEntry({ seed, className }: { seed: PubComparisonSeed; className?: string }) {
  const serving = comparisonCatalogueServing({ ...seed, serving: seed.serving ?? null });
  if (!serving) return null;
  return <Link href="/plan#compare-pubs" prefetch={false} className={className}
    onClick={() => saveComparisonSeed({ ...seed, serving })}>Compare nearby pubs</Link>;
}
