"use client";

import { use } from "react";
import SocialBeliHub from "@/components/social/SocialBeliHub";
import type { CuratedCrawl } from "@/lib/curatedCrawls";
import type { FeaturedOpenTableResult } from "@/lib/featuredOpenTable.server";
import type { SocialAlternatives } from "@/lib/socialAlternatives";
import type { TonightCheapPint } from "@/lib/tonightCheapPints";
import SocialLondonEmpty from "./SocialLondonEmpty";

export type PublicFeed = {
  publicPints: readonly TonightCheapPint[];
  publicCrawls: readonly CuratedCrawl[];
  publicAlternatives?: SocialAlternatives;
  featuredOpenTable?: FeaturedOpenTableResult;
};

export default function SocialPublicPanels({ feed, hub, checkingAccount }: {
  feed?: Promise<PublicFeed>;
  hub?: boolean;
  checkingAccount?: boolean;
}) {
  const content = feed ? use(feed) : null;
  if (hub) return <SocialBeliHub crawls={content?.publicCrawls ?? []} pints={content?.publicPints ?? []} />;
  if (!content?.publicAlternatives) return null;
  return <SocialLondonEmpty alternatives={content.publicAlternatives} openTable={content.featuredOpenTable} checkingAccount={checkingAccount} />;
}
