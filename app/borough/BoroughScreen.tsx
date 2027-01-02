import type { Route } from "next";
import Link from "next/link";
import PendingLink from "@/components/nav/PendingLink";
import type { ReactNode } from "react";

import GuideShare from "@/components/GuideShare";
import GuidePubClicks from "@/components/guides/GuidePubClicks";
import StartPlanLink from "@/components/plan/StartPlanLink";
import Screen from "@/components/ui/screen";

// The head both borough surfaces share (docs/design/LAUNCH_SCREENS.md): the
// map door is the one primary action and "Find my pint" is the quiet way
// onward. The index and a borough chapter differ in what they name and
// where their map opens, so that difference rides as props and the action
// hierarchy is written once. The link stays bare `/near`: `?locate=1` is the
// geolocation ask and belongs to the two deliberate one-tap CTAs alone.
export default function BoroughScreen({
  kicker,
  title,
  lede,
  titleId,
  mapHref,
  mapLabel,
  stationLink = false,
  nightHref = null,
  singlePub = null,
  share,
  children,
}: {
  kicker?: ReactNode;
  title: ReactNode;
  lede?: ReactNode;
  titleId: string;
  mapHref: Route;
  mapLabel: string;
  stationLink?: boolean;
  /** The planner with a first pub from this page. Not together with `stationLink`: the quiet row holds two doors. */
  nightHref?: Route | null;
  singlePub?: { id: string; name: string } | null;
  share?: { title: string; path: Route };
  children?: ReactNode;
}) {
  return (
    <Screen
      as="section"
      className="boroughScreen"
      kicker={kicker}
      title={title}
      lede={lede}
      titleId={titleId}
      primary={<PendingLink href={mapHref}>{mapLabel}</PendingLink>}
      secondary={<>
        {nightHref ? <Link<string> prefetch={false} href={nightHref} data-guide-plan>Plan a night</Link> : null}
        {singlePub && !nightHref ? (
          <StartPlanLink stops={[singlePub]} draftTitle={`Meet at ${singlePub.name}`} data-guide-plan>
            Meet at {singlePub.name}
          </StartPlanLink>
        ) : null}
        <Link prefetch={false} href="/near">Find my pint</Link>
        {share && <GuideShare copyOnDesktop label="Share guide" {...share} text={`${share.title}. Where shall we meet?`} />}
        {stationLink ? <Link prefetch={false} href="/stations">Browse pubs by station</Link> : null}
      </>}
    >
      <GuidePubClicks />
      {children}
    </Screen>
  );
}
