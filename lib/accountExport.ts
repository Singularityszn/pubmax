import type { AccountActivityDay } from "@/lib/accountActivity.server";
import type { SeeAgainOwnRecord, SeeAgainVisibleConnection } from "@/lib/crewSeeAgain";
import type { NearbyVisit } from "@/lib/nearbyVisit";
// What an account's own export IS, in ONE place.
//
// UK GDPR gives a person the right to a portable copy of what is held about
// them, and until this door the only self-serve export was Pal memory JSON
// (`/api/pub-pal/memories/export`). This module owns the SHAPE the export
// route answers and every word the export surface prints, so the card, the
// route and the tests read one answer. It is pure: the reads live in
// `lib/accountExport.server.ts`.
//
// FIVE rules. (1) The export is the caller's own and nobody else's: the route
// derives the account from the verified bearer, like deletion does, and there
// is no field a caller could aim elsewhere. (2) Every lane says whether it
// answered whole: a read we could not run is `unavailable`, never an empty
// list presented as "nothing here", and the route refuses rather than hand
// over a partial export as if it were complete. (3) Nothing here is a second
// authority on any figure: prices and Pint Drops are exported as the stores
// project them. (4) No bytes: photos are named by their storage key and the
// Memory they sit in, and the words of a message thread are exported for the
// caller's own messages, never the other side's. (5) `ACCOUNT_EXPORT_LANES`
// names the included stores. Ownership tests cover the exported lanes.
// Review finding: the first cut of this door shipped four lanes and left the
// private card, the visit reports, the wall photos, the saved pubs, the Wanted
// list, the linked socials and the Night Profile out of it.

import type { PubListNightDraft } from "@/lib/pubListImport";
import type { LeagueExportRecord } from "@/lib/leagues";

import type { DealPrice } from "@/lib/dealPrice";
import type { DrinkCategory } from "@/lib/drinks";
import type { OccupancyLevel } from "@/lib/occupancy";
import type { ConversationKind } from "@/lib/messageGroupThread";
import type { CheckIn } from "@/lib/checkIn";
import type { NightMemory, NightMoment } from "@/lib/nightMemory";
import type { NightProfile } from "@/lib/nightProfile";
import type { SavedPubDTO } from "@/lib/savedPubs";
import type { DrinkWallCategory } from "@/lib/venuePhotos";
import type { PublicSocialConnection } from "@/lib/socialConnections";
import type { VisitReportDTO } from "@/lib/visitReports";
import type { DiaryEntryDTO } from "@/lib/diary";
import type { KitchenReportOwnerFields } from "@/lib/kitchenReports";
import type { RegularNightReportOwnerFields } from "@/lib/regularNightReports";
import type { PubVisitRecord } from "@/lib/pubRewardsStore";
import type { TableRequestOwnerFields } from "@/lib/tableRequests";
import type { VenueCorrectionOwnerFields } from "@/lib/venueCorrections";
import type { VenueSubmissionFileKind, VenueSubmissionPublicFields } from "@/lib/venueSubmissions";
import type { WantedDTO } from "@/lib/wanted";

/** The export document's version, bumped when a field changes meaning. */
export const ACCOUNT_EXPORT_VERSION = 1;

/** How many of each lane the export carries at most. A cap is a window, not a filter: `truncated` says when it bit. */
export const ACCOUNT_EXPORT_LANE_CAP = 1000;

/** The heading over the export control, signed in. */
export const ACCOUNT_EXPORT_TITLE = "Download your data";

/** One line under the heading. */
export const ACCOUNT_EXPORT_LEDE =
  "A JSON file with your profile and private details, Memories and Moments, prices, Pint Drops, visit reports, crowd reports, posts and photos, saved pubs and messages you sent. It does not include Plans, comments, quotes, recommendations or standalone ratings.";

/** The control that prepares the file. */
export const ACCOUNT_EXPORT_LABEL = "Download JSON";

/** Said while the request is in flight. */
export const ACCOUNT_EXPORT_BUSY_LINE = "Preparing your file.";

/** Said once the file has been handed to the browser. */
export const ACCOUNT_EXPORT_DONE_LINE = "Your file is ready.";

/** Said when the request could not be sent or the server could not answer. */
export const ACCOUNT_EXPORT_FAILED_LINE = "Your data could not be prepared. Try again.";

/** Said when the browser session went away before the request could be signed. */
export const ACCOUNT_EXPORT_SESSION_LINE = "Sign in again, then download your data.";

/** A lane either answered whole or could not be run; there is no third word. */
type AccountExportLaneStatus = "complete" | "unavailable";

export type AccountExportMemory = NightMemory & {
  moments: NightMoment[];
};

/**
 * The private card: the details behind the owner-authenticated read, which no
 * public projection ever carries. It is the row a person is most obviously
 * owed a copy of, and it was the one lane the first cut of this door missed.
 */
export type AccountExportIdentity = {
  /** ISO 8601 date, `YYYY-MM-DD`, or null for an account that never gave one. */
  dateOfBirth: string | null;
  fullName: string | null;
  sex: string | null;
  gender: string | null;
  genderSelfDescribed: string | null;
  createdAt: string | null;
  updatedAt: string | null;
};

/**
 * The profile fields an account chose to fill in: the bio, the home city and
 * the three card lines. The handle and the display name are in the export's
 * `account` block already. The founding member number is the account's own and
 * the deletion copy promises it stays theirs, so it is in the file too.
 */
export type AccountExportProfile = {
  bio: string | null;
  homeCity: string | null;
  favouriteDrink: string | null;
  interests: string | null;
  workplace: string | null;
  foundingMemberNumber: number | null;
  /** The account's own public/private choice. */
  visibility: string | null;
  createdAt: string | null;
  updatedAt: string | null;
};

/** One Social post this account wrote, with the words it wrote. A photo is named by its media id, never its bytes. */
export type AccountExportSocialPost = {
  id: string;
  kind: string;
  visibility: string;
  body: string;
  areaSlug: string | null;
  venueId: string | null;
  hashtags: string[];
  commentPolicy: string;
  photo: { mediaId: string; altText: string } | null;
  /** The account's own score for the pub the post names (ADR 0017), or null. */
  review: { rating: number } | null;
  /** Photos 2 to 4, named by id, description and check state, never by bytes. */
  extraPhotos: Array<{ mediaId: string; slot: number; altText: string; moderationState: string }>;
  /** The post's video, named by its state rather than its bytes, or null. */
  video: { contentType: string; durationSeconds: number | null; reviewState: string } | null;
  /** `pending`, `approved` or `needs_review`: where the moderation lane last left it. */
  moderationState: string;
  createdAt: string;
  editedAt: string | null;
};

/** One pub in the account's own compared order (migration 0186). */
export type AccountExportPubRanking = {
  venueId: string;
  band: string;
  place: number;
  score: number;
};

/** One crowd reading this account gave for a pub. */
export type AccountExportCrowdReport = {
  id: string;
  venueId: string;
  level: OccupancyLevel;
  /** ISO 8601, server clock. */
  reportedAt: string;
  /** Hidden by a moderator; still the caller's own observation. */
  hidden: boolean;
};

/** One photo in this account's own cover rotation, named by its key. */
export type AccountExportCoverPhoto = {
  id: string;
  /** 1-based rotation position, the order the owner chose. */
  position: number;
  objectKey: string;
  createdAt: string;
};

/** One photo this account put on a pub wall or the Drink Wall, named by its key and never its bytes. */
export type AccountExportWallPhoto = {
  id: string;
  venueId: string | null;
  wallCategory: DrinkWallCategory;
  placeLabel: string;
  objectKey: string;
  caption: string;
  drinkCategory: DrinkCategory | null;
  /** `approved`, `hidden` or whatever the moderation lane last decided. */
  moderationState: string;
  createdAt: string;
};

export type AccountExportPrice = {
  id: string;
  venueId: string;
  drinkCategory: DrinkCategory;
  priceGbp: number;
  /** ISO 8601, server clock. */
  submittedAt: string;
  /** Hidden by a moderator; still the caller's own observation. */
  hidden: boolean;
};

export type AccountExportPintDrop = {
  id: string;
  venueId: string;
  drink: string;
  priceGbp: number | null;
  passedDownNote: string;
  era: string;
  visibility: string;
  createdAt: string;
  confirmedAt: string | null;
};

export type AccountExportMessage = {
  id: string;
  conversationId: string;
  body: string;
  createdAt: string;
  /**
   * What rode with the message, in the shape the person actually sent.
   *
   * A photo is named and not inlined (the bytes are the storage half of the
   * export). Every other kind carries the ID it stored rather than the card
   * that was resolved from it, because the card is a live read of somebody
   * else's row and a frozen copy of it in a file is a claim nobody can
   * correct. A poll carries its ballot and the EXPORTER'S OWN answer; no other
   * voter is named, exactly as no reader is ever told who voted.
   */
  attachment:
    | { kind: "photo" }
    | { kind: "venue"; venueId: string }
    | { kind: "contact"; handle: string }
    | { kind: "event"; planId: string }
    | {
        kind: "poll";
        question: string;
        options: string[];
        yourAnswer: number | null;
      }
    | null;
};

export type AccountExportConversation = {
  id: string;
  otherHandle: string;
  /**
   * WHAT KIND OF THREAD IT WAS. Absent means `direct`, so a file written before
   * group threads reads exactly as it did.
   *
   * A group carries its members and its title as well, because `otherHandle` on
   * a group row is only the FIRST other member - a nine-person thread exported
   * with that field alone reads back as a one-to-one with whoever happened to
   * sort first, which is a portable copy saying something untrue about the
   * person's own record.
   */
  kind?: ConversationKind;
  /** A group's own name, when it was given one. Absent on a direct row. */
  title?: string;
  /** Every live member at export time, the exporter included. Absent on a direct row. */
  memberHandles?: string[];
  /** The caller's OWN messages in the thread, oldest first. */
  messages: AccountExportMessage[];
};

/** A pub the account added. The owner and the stored file keys stay out: the file is the account's, the key is ours. */
export type AccountExportVenueSubmission = VenueSubmissionPublicFields & {
  files: { kind: VenueSubmissionFileKind; byteSize: number; createdAt: string }[];
};

export type AccountExportLane<T> = {
  status: AccountExportLaneStatus;
  /** True when the lane cap bit, so `items` is a window rather than the whole. */
  truncated: boolean;
  items: T[];
};

export type AccountExportCrewRemovalCorrection = {
  id: string;
  crewId: string;
  correctedAt: string;
  previousState: "removed";
  state: "left";
};

export type AccountExportPriceAlert = { area: string; thresholdPence: number };

/** A host or moderator's mark of this account on a crew's night, without who recorded it or why. */
export type AccountExportCrewAttendance = {
  id: string;
  crewId: string;
  revision: number;
  state: "attended" | "absent";
  recordedAt: string;
  recordedBy: "host" | "moderator";
  expiresAt: string;
  /** When this account reported this mark to a moderator, or null. */
  reportedAt: string | null;
};

export type AccountExport = {
  version: typeof ACCOUNT_EXPORT_VERSION;
  /** ISO 8601, server clock. */
  exportedAt: string;
  account: {
    userId: string;
    handle: string | null;
    displayName: string | null;
  };
  /** At most one row, because an account has at most one profile. */
  profile: AccountExportLane<AccountExportProfile>;
  /** At most one row, because an account has at most one private card. */
  identity: AccountExportLane<AccountExportIdentity>;
  activityDays: AccountExportLane<AccountActivityDay>;
  memories: AccountExportLane<AccountExportMemory>;
  prices: AccountExportLane<AccountExportPrice>;
  deals: AccountExportLane<DealPrice & { hidden: boolean }>;
  pintDrops: AccountExportLane<AccountExportPintDrop>;
  visitReports: AccountExportLane<VisitReportDTO>;
  crowdReports: AccountExportLane<AccountExportCrowdReport>;
  socialPosts: AccountExportLane<AccountExportSocialPost>;
  wallPhotos: AccountExportLane<AccountExportWallPhoto>;
  coverPhotos: AccountExportLane<AccountExportCoverPhoto>;
  checkIns: AccountExportLane<CheckIn>;
  /** The handles this account follows. Who follows it is their action, not its data. */
  follows: AccountExportLane<string>;
  savedPubs: AccountExportLane<SavedPubDTO>;
  wanted: AccountExportLane<WantedDTO>;
  /** The account's own diary: private visits, each with its day and optional half-star rating. */
  diary: AccountExportLane<DiaryEntryDTO>;
  /** The account's own pub order, built by comparing pubs: band, place and the 0-10 it derives. */
  pubRankings: AccountExportLane<AccountExportPubRanking>;
  /** Pubs the account added, with their prices and what each menu file was. */
  venueSubmissions: AccountExportLane<AccountExportVenueSubmission>;
  /** "That's wrong" notes the account sent about a pub, with where each one got to. */
  venueCorrections: AccountExportLane<VenueCorrectionOwnerFields>;
  /** Regular nights the account added at a pub, with where each one got to. The board photo is not in the file. */
  regularNightReports: AccountExportLane<RegularNightReportOwnerFields>;
  /** "Still serving" and "Kitchen closed" taps the account made, each with its minute and whether one other confirmed it. */
  kitchenReports: AccountExportLane<KitchenReportOwnerFields>;
  /** "Ask the pub for a table" requests the account sent: its own name, crew, day, time, note and the contact it gave, and whether the email to the pub went. Nothing about the operator. */
  tableRequests: AccountExportLane<TableRequestOwnerFields>;
  /** Visits a pub confirmed, each with its London day, and rewards the pub gave. */
  pubVisits: AccountExportLane<PubVisitRecord>;
  crewRemovalCorrections: AccountExportLane<AccountExportCrewRemovalCorrection>;
  crewAttendance: AccountExportLane<AccountExportCrewAttendance>;
  crewSeeAgain: AccountExportLane<SeeAgainOwnRecord>;
  crewSeeAgainConnections: AccountExportLane<SeeAgainVisibleConnection>;
  pubListNightDrafts: AccountExportLane<PubListNightDraft>;
  leagues: AccountExportLane<LeagueExportRecord>;
  nearbyVisits: AccountExportLane<NearbyVisit>;
  socialLinks: AccountExportLane<PublicSocialConnection>;
  /** At most one row, the same way `identity` is. */
  nightProfile: AccountExportLane<NightProfile>;
  priceAlert: AccountExportLane<AccountExportPriceAlert>;
  messages: AccountExportLane<AccountExportConversation>;
};

/** The lanes an export carries, so a refusal can name the one that could not answer. */
export const ACCOUNT_EXPORT_LANES = [
  "profile",
  "identity",
  "activityDays",
  "memories",
  "prices",
  "deals",
  "pintDrops",
  "visitReports",
  "crowdReports",
  "socialPosts",
  "wallPhotos",
  "coverPhotos",
  "checkIns",
  "follows",
  "savedPubs",
  "wanted",
  "diary",
  "pubRankings",
  "venueSubmissions",
  "venueCorrections",
  "regularNightReports",
  "kitchenReports",
  "tableRequests",
  "pubVisits",
  "crewRemovalCorrections",
  "crewAttendance",
  "crewSeeAgain",
  "crewSeeAgainConnections",
  "pubListNightDrafts",
  "leagues",
  "nearbyVisits",
  "socialLinks",
  "nightProfile",
  "priceAlert",
  "messages",
] as const;
export type AccountExportLaneName = (typeof ACCOUNT_EXPORT_LANES)[number];

/** The lanes that could not be run, in table order. Empty means the export is whole. */
export function unavailableExportLanes(
  document: Pick<AccountExport, AccountExportLaneName>,
): AccountExportLaneName[] {
  return ACCOUNT_EXPORT_LANES.filter((lane) => document[lane].status === "unavailable");
}

/** The file name the browser is handed: the handle when there is one, else the day. */
export function accountExportFilename(handle: string | null, exportedAt: string): string {
  const stem = handle ? handle.toLowerCase().replace(/[^a-z0-9_]+/g, "-") : "account";
  const day = exportedAt.slice(0, 10);
  return `pubmaxx-${stem}-${day}.json`;
}

/** A lane bounded to the cap, saying so when it bit. */
export function boundedLane<T>(items: readonly T[]): AccountExportLane<T> {
  return {
    status: "complete",
    truncated: items.length > ACCOUNT_EXPORT_LANE_CAP,
    items: items.slice(0, ACCOUNT_EXPORT_LANE_CAP),
  };
}

/** The one shape a lane that could not be read takes. */
export function unavailableLane<T>(): AccountExportLane<T> {
  return { status: "unavailable", truncated: false, items: [] };
}
