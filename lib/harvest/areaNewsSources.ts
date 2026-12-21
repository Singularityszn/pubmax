import type { HarvestSource } from "./sourceRegistry";

const AREA_NEWS_CHECKED_ON = "2026-12-21";

/** The search service and the publishers that `npm run refresh:area-news` may ask. */
export const areaNewsSources: readonly HarvestSource[] = [
  {
    id: "keenable-search",
    label: "Keenable",
    url: "https://api.keenable.ai/",
    kind: "search-service",
    firstParty: false,
    access: {
      allowed: false,
      reason: "terms-forbid-commercial-use",
      evidence:
        "https://keenable.ai/terms, read 21 Dec 2026, \"Commercial Use\": \"Unless otherwise expressly authorized herein or in the Service, you agree not to display, distribute, license, perform, publish, reproduce, duplicate, copy, create derivative works from, modify, sell, resell, grant access to, transfer, or otherwise use or exploit any portion of the Service for any commercial purposes. The Service is for your personal use only.\" The \"Keenable API\" clause licenses API output \"solely for your internal business purposes, but not (other than as permitted herein) for resale, sublicensing, or standalone distribution\". PubMaxx is commercial and shows the facts to the public.",
      checkedOn: AREA_NEWS_CHECKED_ON,
    },
    notes:
      "The only search and page reader of scripts/refresh_area_news.mjs. The job stops at its first search while this row is refused. A written permission or a captain ruling changes the row, never the job.",
  },
  {
    id: "clh-news",
    label: "CLH News",
    url: "https://catererlicensee.com/",
    kind: "area-news",
    firstParty: false,
    nonFirstPartyException:
      "FACTS ONLY plus a link out: the pub, what happened, its date and the article's address. Never the article's words, pictures or people. The publisher reserves all rights, so this row is no licence to reuse its text.",
    access: {
      allowed: true,
      evidence:
        "robots.txt, read 21 Dec 2026: `User-agent: *` disallows /wp-admin/ and /imunify-bot-check only and names no AI reader. https://catererlicensee.com/terms-and-conditions/, read the same day, holds conditions for advertisers. It states no bar on automated reading or on commercial use, and no licence to reuse: \"Copyright © 2026 RBC Publishing Ltd. Trading as CLH News. All rights reserved.\" Its sentence \"All material is assumed copyright free unless otherwise advised\" follows the words on contributions sent to the publisher, so it is not read as a licence.",
      checkedOn: AREA_NEWS_CHECKED_ON,
    },
    disallowedPaths: ["/wp-admin/", "/imunify-bot-check"],
    notes: "A trade paper for pubs and caterers across the UK, so few of its articles name a London pub.",
  },
];
