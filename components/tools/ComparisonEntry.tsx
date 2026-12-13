"use client";

import Link from "next/link";
import { saveComparisonSeed } from "@/lib/pubComparisonSeed";
import type { PubComparisonSeed } from "@/lib/pubComparison";

export default function ComparisonEntry({ seed, className }: { seed: PubComparisonSeed; className?: string }) {
  return <Link href="/plan#compare-pubs" prefetch={false} className={className}
    onClick={() => saveComparisonSeed(seed)}>Compare nearby pubs</Link>;
}
