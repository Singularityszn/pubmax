import type { Metadata } from "next";

import { gatedSocialPage } from "@/components/social/gatedSocialPage";

import { isMyListTab, myListPath, type MyListTab } from "@/lib/myListTabs";

import MyListClient from "./MyListClient";

// The reader's own lists, so there is nothing here for a crawler.
export const metadata: Metadata = {
  title: "My list",
  description: "The pubs you ranked, the ones you want to try and your crawls on PUBMAXX.",
  robots: { index: false, follow: false },
};

export default async function MyListPage({ searchParams }: PageProps<"/social/list">) {
  const { tab } = await searchParams;
  const active: MyListTab = isMyListTab(tab) ? tab : "been";
  return gatedSocialPage(
    myListPath(active),
    <MyListClient key={active} tab={active} />,
  );
}
