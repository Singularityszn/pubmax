import Link from "next/link";
import { Button } from "@/components/ui/button";

export function ComparisonVoteLink({ ids, children }: { ids: string[]; children: string }) {
  return <Button asChild variant="secondary">
    <Link<string> href={`/plan?shortlist=1&comparison=${encodeURIComponent(ids.join(","))}`} prefetch={false}>{children}</Link>
  </Button>;
}
