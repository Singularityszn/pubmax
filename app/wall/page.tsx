import type { Metadata } from "next";

import DrinkWall from "@/components/drink-wall/DrinkWall";
import SiteNav from "@/components/nav/SiteNav";
import "@/components/listing/listing.css";

export const metadata: Metadata = {
  title: "Photos from drinkers",
  description: "Photos of drinks, pubs and London, posted on PUBMAXX.",
  alternates: { canonical: "/wall" },
};

export default function WallPage() {
  return (
    <main id="main" className="wallPage listingShell">
      <SiteNav />
      <div className="wallPageBody listingSection">
        <DrinkWall />
      </div>
    </main>
  );
}
