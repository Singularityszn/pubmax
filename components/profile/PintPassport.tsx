"use client";

import { MapPinned, Signpost, Ticket } from "lucide-react";
import type { CSSProperties } from "react";

import MapDoorLink from "@/components/nav/MapDoorLink";
import ShareBar from "@/components/share/ShareBar";
import { BRAND_NAME } from "@/lib/brandNaming";
import type { PassportData } from "@/lib/passport";
import type { discoveryBadges } from "@/lib/points";
import { formatCheapestPint, formatStatCount } from "@/lib/profiles";
import { buildPassportShareText } from "@/lib/shareArtifacts";

import { usePassportRead, type PassportBeenRead } from "./PassportData";

import "./discoveryBadges.css";

// The Pint Passport (user story 29): a collectible field-guide "passport page"
// that renders a handle's already-computed stats + badges as stamped identity.
// The page aggregates the data (lib/passport buildPassport) and hands it here. The
// owner's stamps come from the shared Been read. The same component renders the FIRST-RUN
// empty state (story 30): when `data.isEmpty`, the stat faces read zero and a
// "start your passport" call-to-action block is shown instead of a bare card.
//
// Design: keeps one stamped identity seal, while stats and badges stay calm and
// aligned so the passport reads like a field-guide page instead of a sheet of
// rubber stamps. All colour / spacing comes from existing tokens via profile.css.

type PintPassportProps = {
  // The @handle this passport belongs to (already normalized), for the header.
  handle: string;
  // The display name shown as the passport's "holder".
  displayName: string;
  data: PassportData;
  discovery?: ReturnType<typeof discoveryBadges>;
  // When true, this is the viewer's OWN passport (drives first-run CTA copy:
  // "start yours" vs a neutral empty state for someone else's fresh handle).
  isOwn?: boolean;
  // When true, lift the passport into the profile hero (own profile /u/you).
  hero?: boolean;
};

const badgeIcons = { "pub-explorer": Signpost, "across-town": MapPinned, "price-scout": Ticket };

function Stat({ label, value }: { label: string; value: string | number }) {
  // "None yet" is a word, and monospace is for figures alone.
  const word = typeof value === "string" && !/\d/.test(value);
  return (
    <div className="passportStat">
      <span className="passportStatValue" data-word={word ? "" : undefined}>{value}</span>
      <span className="passportStatLabel">{label}</span>
    </div>
  );
}

export default function PintPassport({
  handle,
  displayName,
  data,
  discovery: ownerBadges,
  isOwn,
  hero = false,
}: PintPassportProps) {
  const {
    pubs,
    boroughs,
    beers,
    crawls,
    pints,
    cheapestPintGbp,
    storyPosts,
    badges,
    badgeEvents,
    isEmpty,
  } = data;

  // A visit needs no logged pint, so a passport with stamps in it is not blank.
  const been = usePassportRead<PassportBeenRead>("been", handle, Boolean(isOwn) && handle !== "you");
  const stamps = isOwn ? been.body?.count ?? 0 : 0;
  const mayHoldStamps = Boolean(isOwn) && handle !== "you" &&
    (stamps > 0 || been.status === "loading" || been.status === "unavailable");

  const shareUrl = `/u/${encodeURIComponent(handle)}`;
  const discovery = isOwn && ownerBadges ? ownerBadges : [];
  const cityVisited = boroughs.includes("City of London");
  const areaLabel = cityVisited ? "Boroughs + City" : "Boroughs";
  const shareTitle = `${displayName}'s Pint Passport. PUBMAXX`;
  const shareText = buildPassportShareText({
    displayName,
    pubs,
    boroughs: boroughs.length,
    cityVisited,
    pints,
    isEmpty,
  });

  return (
    <section
      className={`pintPassport${hero ? " pintPassport--hero" : ""}`}
      aria-labelledby="passportHeading"
    >
      <header className="passportHead">
        <div>
          <p className="passportKicker" aria-hidden="true">
            Pint Passport
          </p>
          <h2 id="passportHeading" className="passportHolder">
            {displayName}
          </h2>
          <p className="passportHandle">@{handle}</p>
        </div>
        {/* Straight seal — keep the ink-stamp border, skip the tilt so the
            wordmark reads level next to the passport title. */}
        <span className="passportSeal ink-stamp" aria-hidden="true">
          {BRAND_NAME}
        </span>
      </header>

      {isEmpty && discovery.length === 0 && !mayHoldStamps ? (
        <div className="passportFirstRun">
          <p className="passportFirstRunLead">
            {isOwn
              ? "Your passport is blank, for now."
              : "This passport is blank, for now."}
          </p>
          {/* A stranger's blank passport is its one line. The owner gets the
              reason to fill it and the two ways to start. */}
          {isOwn ? (
            <p className="passportFirstRunCopy">
              Every pint you log stamps a page: pubs visited, boroughs crossed, beers tried, the
              cheapest pint you&apos;ve found.
            </p>
          ) : null}
          {isOwn ? (
            <div className="passportFirstRunActions">
              <MapDoorLink className="passportCta passportCtaPrimary">
                Open the map
              </MapDoorLink>
              <MapDoorLink className="passportCta" door="/map?log=1">
                Log a pint
              </MapDoorLink>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* A blank passport shows no figures: eight tiles of zero beside the
          header's own zeros said the same nothing twice (taste plan, 18 Oct
          2026). The grid arrives with the first pint. */}
      {isEmpty ? null : (
      <div className="passportGrid" role="group" aria-label="Passport statistics">
        <Stat label="Pubs" value={pubs} />
        <Stat label={areaLabel} value={boroughs.length} />
        <Stat label="Beers" value={beers} />
        <Stat label="Crawls" value={formatStatCount(crawls)} />
        <Stat label="Pints" value={pints} />
        <Stat label="Cheapest pint" value={formatCheapestPint(cheapestPintGbp)} />
        <Stat label="Story posts" value={formatStatCount(storyPosts)} />
        <Stat label="Badges" value={badges.length + discovery.length} />
      </div>
      )}

      {stamps > 0 ? (
        <a className="passportCta" href="#passport-been">See your stamps</a>
      ) : null}

      {boroughs.length ? (
        <p className="passportBoroughs">
          <span className="passportBoroughsLabel">{areaLabel} crossed:</span>{" "}
          {boroughs.join(" · ")}
        </p>
      ) : null}

      {badgeEvents.length ? (
        <div className="passportQuestList" aria-label="Seasonal badge events">
          {badgeEvents.map((progress) => (
            <article key={progress.event.id} className="passportQuest">
              <div>
                <p className="passportQuestKicker">Seasonal quest</p>
                <h3 className="passportQuestTitle">{progress.event.label}</h3>
                <p className="passportQuestDescription">{progress.event.description}</p>
              </div>
              <div className="passportQuestProgress" aria-label={progress.label}>
                <span className="passportQuestProgressText">{progress.label}</span>
                <span
                  className="passportQuestProgressBar"
                  aria-hidden="true"
                  style={
                    {
                      "--quest-progress": `${(progress.current / progress.target) * 100}%`,
                    } as CSSProperties
                  }
                />
              </div>
            </article>
          ))}
        </div>
      ) : null}

      {discovery.length > 0 && (
        <section className="discoveryBadges" aria-labelledby="discovery-badges-title">
          <h3 id="discovery-badges-title">Your discovery badges</h3>
          <ul>
            {discovery.map((badge) => {
              const Icon = badgeIcons[badge.id];
              return (
                <li key={badge.id}>
                  <span className="discoveryBadgeMark" aria-hidden="true"><Icon size={20} /></span>
                  <div>
                    <strong>{badge.label}</strong>
                    <p>{badge.description}</p>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {badges.length ? (
        <ul className="passportBadges" aria-label="Badges earned">
          {badges.map((badge) => (
            <li
              key={badge.id}
              className="passportBadge"
              title={`${badge.label}: ${badge.description}`}
            >
              {badge.label}
            </li>
          ))}
        </ul>
      ) : null}

      {!isEmpty || isOwn ? (
        <div className="passportShare">
          <ShareBar url={shareUrl} title={shareTitle} text={shareText} />
        </div>
      ) : null}
    </section>
  );
}
