import type { Route } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

import GuidePubClicks from "@/components/guides/GuidePubClicks";
import PlacePhoto from "@/components/listing/PlacePhoto";
import Screen from "@/components/ui/screen";
import type { PlacePhoto as PlacePhotoData } from "@/components/listing/placePhotoRules";

// The head both borough surfaces share (docs/design/LAUNCH_SCREENS.md): the
// map door is the one primary action and "Find my pint" is the quiet way
// onward. The index and a borough chapter differ in what they name and
// where their map opens, so that difference rides as props and the action
// hierarchy is written once. The link stays bare `/near`: `?locate=1` is the
// geolocation ask and belongs to the two deliberate one-tap CTAs alone.
//
// A borough CHAPTER carries a photograph of London under its head (captain
// 6 Sep 2026): its own borough where lib/landingImagery.ts holds one, else the
// city. The INDEX passes none, being a directory of 33 boroughs rather than a
// place, and its LCP ceiling (perf/route-budgets.json) is the tightest of the
// two.
export default function BoroughScreen({
  kicker,
  title,
  lede,
  titleId,
  mapHref,
  mapLabel,
  photo,
  stationLink = false,
  children,
}: {
  kicker: ReactNode;
  title: ReactNode;
  lede?: ReactNode;
  titleId: string;
  mapHref: Route;
  mapLabel: string;
  /** The chapter's photograph. Absent on the index; see the note above. */
  photo?: PlacePhotoData;
  stationLink?: boolean;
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
      primary={<Link<string> prefetch={false} href={mapHref}>{mapLabel}</Link>}
      secondary={<>
        <Link prefetch={false} href="/near">Find my pint</Link>
        {stationLink ? <Link prefetch={false} href="/stations">Browse pubs by station</Link> : null}
      </>}
    >
      <GuidePubClicks />
      {photo ? (
        <PlacePhoto
          photo={photo}
          caption={photo.scope === "london" ? "London skyline" : undefined}
          sizes="(max-width: 1100px) 100vw, 1040px"
          priority
          className="boroughPhoto"
        />
      ) : null}
      {children}
    </Screen>
  );
}
