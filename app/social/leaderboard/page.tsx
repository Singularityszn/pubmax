import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { isCrewId } from "@/lib/socialCrewsUi";

import MatesBoardClient from "./MatesBoardClient";

// A per-reader board of the reader and their mates, so there is nothing here
// for a crawler.
export const metadata: Metadata = {
  title: "You and your mates",
  description: "You and your mates on PUBMAXX, ranked by total points.",
  robots: { index: false, follow: false },
};

export default async function MatesBoardPage({ searchParams }: PageProps<"/social/leaderboard">) {
  const { crew } = await searchParams;
  if (crew !== undefined && !isCrewId(crew)) notFound();
  return <MatesBoardClient key={crew ?? "mates"} crewId={crew} />;
}
