import type { Metadata } from "next";

import { gatedSocialPage } from "@/components/social/gatedSocialPage";
import { isMyListTab, myListPath, RANK_TWO_PATH, type MyListTab } from "@/lib/myListTabs";
import { loadZonePintIndex } from "@/lib/zonePintIndex.server";

import MyListClient from "./MyListClient";

// The reader's own lists, so there is nothing here for a crawler.
export const metadata: Metadata = {
  title: "My list",
  description: "The pubs you ranked, the ones you want to try and your crawls on PUBMAXX.",
  robots: { index: false, follow: false },
};

export default async function MyListPage({ searchParams }: PageProps<"/social/list">) {
  const { tab, rank } = await searchParams;
  const ranking = rank === "1";
  const active: MyListTab = ranking ? "been" : isMyListTab(tab) ? tab : "all";
  const zoneIndex = await loadZonePintIndex().catch(() => null);
  return gatedSocialPage(
    ranking ? RANK_TWO_PATH : myListPath(active),
    <MyListClient tab={active} ranking={ranking} zoneIndex={zoneIndex} />,
  );
}
