import type { Metadata } from "next";

import ContributorRecord from "@/components/contributors/ContributorRecord";
import SiteNav from "@/components/nav/SiteNav";
import { readWeeklyPriceHeroes } from "@/lib/pricePoints.server";
import {
  enrichContributorBoard,
  readContributorLeaderboard,
} from "@/lib/contributorLeaderboardStore";

import "./contributors.css";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export const metadata: Metadata = {
  title: "Contributor record",
  description:
    "PUBMAXX profiles ranked by their price logs, Visit Reports and Recommendations, over all time.",
  alternates: { canonical: "/contributors" },
};

export default async function ContributorsPage() {
  const [board, heroes] = await Promise.all([
    readContributorLeaderboard().then(enrichContributorBoard),
    readWeeklyPriceHeroes(),
  ]);
  return (
    <div className="contributorPage">
      <SiteNav active="profile" />
      <main id="main" className="contributorMain">
        <ContributorRecord board={board} heroes={heroes} />
      </main>
    </div>
  );
}
