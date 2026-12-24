import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import SiteNav from "@/components/nav/SiteNav";
import PubCompare from "@/components/profile/PubCompare";
import { gatedSocialPage } from "@/components/social/gatedSocialPage";
import { profilePath } from "@/lib/appLink";
import { normalizeHandle } from "@/lib/profiles";
import { loadZonePintIndex } from "@/lib/zonePintIndex.server";

import "../profile.css";

export const metadata: Metadata = {
  title: "Compare your pubs",
  robots: { index: false, follow: false },
};

export default async function ComparePage({ params }: PageProps<"/u/[handle]/compare">) {
  const handle = normalizeHandle((await params).handle);
  if (handle === "you") redirect("/social/list");
  if (!handle) notFound();
  const zoneIndex = await loadZonePintIndex().catch(() => null);
  return gatedSocialPage(
    `${profilePath(handle)}/compare`,
    <div className="lp profilePage">
      <SiteNav active="profile" />
      <main className="container profileMain" id="main-content">
        <Link<string> className="profileBackLink" prefetch={false} href={profilePath(handle)}>
          Back to the profile
        </Link>
        <PubCompare key={handle} handle={handle} zoneIndex={zoneIndex} />
      </main>
    </div>,
  );
}
