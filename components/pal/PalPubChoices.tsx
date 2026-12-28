import Link from "next/link";
import { Button } from "@/components/ui/button";
import { ComparisonVoteLink } from "@/components/tools/ComparisonVoteLink";
import { roundAmount } from "@/lib/concierge/roundBudget";
import { PUB_COMPARISON_MAX_VENUES } from "@/lib/pubComparison";
import { startPalComparison } from "@/lib/pubComparisonSeed";
import type { PalCard } from "@/lib/palChat";

export function PalPubChoices({ cards, query, owner }: { cards: PalCard[]; query: string; owner: string }) {
  const amount = roundAmount(query);
  const ids = [...new Set(cards.map((card) => card.venueId).filter((id): id is string => Boolean(id)))];
  if (amount === undefined && ids.length < 2) return null;
  const choices = ids.slice(0, PUB_COMPARISON_MAX_VENUES);
  const subset = ids.length > choices.length;
  return (
    <div>
      <Button asChild variant="ghost">
        <Link href="/plan#compare-pubs" prefetch={false}
          onClick={() => startPalComparison(owner, choices, amount)}>
          {subset ? "Compare the first 3 pubs" : amount === undefined ? "Compare drinks" : "Compare a mixed round"}
        </Link>
      </Button>
      {choices.length > 1 ? <ComparisonVoteLink ids={choices}>{subset ? "Vote on the first 3" : "Vote on these pubs"}</ComparisonVoteLink> : null}
    </div>
  );
}
