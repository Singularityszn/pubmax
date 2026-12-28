"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { Button } from "@/components/ui/button";
import { readProviderAccountRevision } from "@/lib/authProviderRevision";

export type Contribution = { body: string; venueId: string; venueName: string };
type Pending = { seed: Contribution; owner: string; revision: number; expires: number };

// Only this tab carries the suggestion. Never put a visit, price or note into a URL or a saved draft.
let pending: Pending | null = null;

export default function ContributionLink({ seed, revision }: { seed: Contribution; revision: number }) {
  const { user } = useAuth();
  if (!user || revision !== readProviderAccountRevision()) return null;
  return (
    <Button asChild variant="secondary">
      <Link href="/social#review-post" prefetch={false} onNavigate={() => {
        pending = { seed, owner: user.id, revision, expires: Date.now() + 60_000 };
      }}>Post to Social</Link>
    </Button>
  );
}

export function useContribution(owner: string | undefined, ready: boolean) {
  const [review, setReview] = useState<Pending | null>(null);
  useEffect(() => {
    if (!ready || !owner || !pending || location.hash !== "#review-post") return;
    const request = pending;
    pending = null;
    if (request.owner === owner && request.revision === readProviderAccountRevision() && request.expires > Date.now()) {
      queueMicrotask(() => setReview(request));
    }
  }, [ready, owner]);
  return {
    seed: review && review.owner === owner && review.revision === readProviderAccountRevision() ? review.seed : null,
    dismiss: () => setReview(null),
  };
}
