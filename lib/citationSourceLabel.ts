import type { HeritageFact } from "@/lib/heritage";
import { factCredit } from "@/lib/historicFilter";

export function citationSourceLabel(fact: Pick<HeritageFact, "source" | "sourceRef" | "paraphrase">): string {
  const credit = factCredit(fact);
  if (credit.kind === "cited") return credit.source;
  if (!credit.readMore) return credit.author;
  const label = credit.readMore.label;
  return label.includes(".") ? `${credit.author} · Read more` : `${credit.author} · Read more on ${label}`;
}
