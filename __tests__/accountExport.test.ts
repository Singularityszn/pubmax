import { describe, expect, it, vi } from "vitest";

// (`lib/accountExport.server.ts`, over fake stores).
//
// What is pinned: every lane the promise names is present; the caller's OWN
// messages are exported and the other side's words are not; a read that could
// not be run is `unavailable` rather than an empty lane; an account with no
// handle still gets its Memories; and the cap says so when it bites.

vi.mock("server-only", () => ({}));

import {
  ACCOUNT_EXPORT_LANE_CAP,
  ACCOUNT_EXPORT_LANES,
  accountExportFilename,
  boundedLane,
  unavailableExportLanes,
  unavailableLane,
} from "@/lib/accountExport";
import { MessageReadUnavailableError } from "@/lib/messagesStore";

import {
  buildAccountExport,
  type AccountExportDeps,
} from "@/lib/accountExport.server";
import type { CommunityPriceObservation } from "@/lib/communityPriceStore";
import type { ConversationDTO, MessageDTO } from "@/lib/messages";
import type { CheckIn } from "@/lib/checkIn";
import type { NightMemory, NightMoment } from "@/lib/nightMemory";
import type { NightProfile } from "@/lib/nightProfile";
import type { PintDropDTO } from "@/lib/pintDropsStore";
import type { SocialPostDTO } from "@/lib/socialPosts";
import type { ProfileCoverPhoto } from "@/lib/profileCovers";
import type { SavedPubDTO } from "@/lib/savedPubs";
import type { PublicSocialConnection } from "@/lib/socialConnections";
import type { VenuePhoto } from "@/lib/venuePhotos";
import type { VisitReportDTO } from "@/lib/visitReports";
import type { DiaryEntryDTO } from "@/lib/diary";
import type { VenueSubmission } from "@/lib/venueSubmissions";
import type { TableRequest } from "@/lib/tableRequests";
import type { WantedDTO } from "@/lib/wanted";

const USER = "u0000000-0000-4000-8000-000000000001";
const PROFILE = "p0000000-0000-4000-8000-000000000002";
const NOW = new Date("2026-09-05T18:30:00.000Z");

const memory: NightMemory = {
  id: "mem-1",
  ownerId: USER,
  title: "Friday",
  planCompletionId: null,
  visibility: "private",
  createdAt: "2026-09-04T22:00:00.000Z",
  updatedAt: "2026-09-04T23:00:00.000Z",
};

const moment: NightMoment = {
  id: "mom-1",
  memoryId: "mem-1",
  ownerId: USER,
  kind: "photo",
  caption: "first pint",
  pintDropId: null,
  venueId: "venue-1f5ygjb",
  mediaObjectKey: `night-moments/${USER}/mem-1/photo.jpg`,
  occurredAt: null,
  visibility: "private",
  altText: null,
  createdAt: "2026-09-04T22:30:00.000Z",
  altTextConfirmedAt: null,
};

const price: CommunityPriceObservation = {
  id: "price-1",
  venueId: "venue-1f5ygjb",
  drinkCategory: "beer",
  priceGbp: 4.8,
  submittedAt: Date.parse("2026-09-05T12:00:00.000Z"),
  actor: `profile:${PROFILE}`,
  hidden: false,
};

const drop = {
  id: "drop-1",
  venueId: "venue-1f5ygjb",
  handle: "night_owl",
  drink: "Beer",
  priceGbp: 4.8,
  passedDownNote: "",
  era: "",
  provenance: "own",
  status: "visible",
  visibility: "public",
  createdAt: "2026-09-05T12:00:00.000Z",
  pintPhotoUrl: null,
  venuePhotoUrl: null,
  confirmation: { confirmedAt: "2026-09-05T13:00:00.000Z" },
} as unknown as PintDropDTO;

const conversation: ConversationDTO = {
  id: "conv-1",
  otherHandle: "bobpm",
  lastAt: "2026-09-05T12:05:00.000Z",
  lastFromMe: false,
  unread: 0,
};

const thread: MessageDTO[] = [
  {
    id: "msg-1",
    conversationId: "conv-1",
    senderHandle: "night_owl",
    body: "see you at eight",
    createdAt: "2026-09-05T12:00:00.000Z",
    read: true,
    flagged: false,
  },
  {
    id: "msg-2",
    conversationId: "conv-1",
    senderHandle: "bobpm",
    body: "bob's own words, not the caller's to export",
    createdAt: "2026-09-05T12:05:00.000Z",
    read: true,
    flagged: false,
  },
  {
    id: "msg-3",
    conversationId: "conv-1",
    senderHandle: "Night_Owl",
    body: "",
    createdAt: "2026-09-05T12:06:00.000Z",
    read: false,
    flagged: false,
    attachment: { kind: "venue", venueId: "venue-xjf3n0", card: null },
  },
];

const identity = {
  dateOfBirth: "1994-03-02",
  fullName: "Nadia Owl",
  sex: "female",
  gender: null,
  genderSelfDescribed: null,
  createdAt: "2026-08-01T10:00:00.000Z",
  updatedAt: "2026-08-02T10:00:00.000Z",
};

const visitReport = {
  id: "visit-1",
  venueId: "venue-1f5ygjb",
  handle: "night_owl",
  visitedAt: "2026-09-01",
  createdAt: "2026-09-01T22:00:00.000Z",
  note: "quiet on a Tuesday",
} as unknown as VisitReportDTO;

const wallPhoto = {
  id: "photo-1",
  venueId: "venue-1f5ygjb",
  wallCategory: "pint",
  placeLabel: "",
  authorActor: `profile:${PROFILE}`,
  authorProfileId: PROFILE,
  objectKey: "venue-photos/venue-1f5ygjb/photo-1.jpg",
  drinkCategory: null,
  caption: "the snug",
  width: 900,
  height: 1200,
  moderationState: "approved",
  createdAt: "2026-09-02T20:00:00.000Z",
} as unknown as VenuePhoto;

const coverPhoto = {
  id: "cover-1",
  profileId: PROFILE,
  position: 1,
  generation: "gen-1",
  objectKey: `covers/${PROFILE}/gen-1/cover.jpg`,
  moderationState: "approved",
  createdAt: "2026-08-20T10:00:00.000Z",
} as unknown as ProfileCoverPhoto;

const checkIn = {
  id: "checkin-1",
  handle: "night_owl",
  areaSlug: null,
  venueId: "venue-1f5ygjb",
  note: null,
  visibility: "public",
  createdAt: "2026-09-05T17:00:00.000Z",
  expiresAt: "2026-09-05T21:00:00.000Z",
} as unknown as CheckIn;

const savedPub = {
  venueId: "venue-1f5ygjb",
  venueName: "The Blackfriar",
  venueMapUrl: "/map?sel=venue-1f5ygjb",
  listType: "Sunday roast",
  savedAt: "2026-09-03T09:00:00.000Z",
} as unknown as SavedPubDTO;

const wantedRow = {
  id: "wanted-1",
  ownerActor: `profile:${PROFILE}`,
  venueId: "venue-xjf3n0",
  status: "open",
  createdAt: "2026-09-03T10:00:00.000Z",
  fulfilledAt: null,
  promotedListType: null,
  promotedAt: null,
} as unknown as WantedDTO;

const venueSubmissionRow = {
  id: "submission-1",
  ownerUserId: USER,
  name: "The Missing Crown",
  address: "1 Example Street, London",
  postcode: "SE1 9AA",
  latitude: null,
  longitude: null,
  website: "",
  menuUrl: "",
  openingHours: "",
  note: "",
  prices: [{ drinkCategory: "beer", drinkName: "", priceGbp: 5.2, measure: "pint" }],
  status: "pending",
  duplicateOfVenueId: null,
  reviewerNote: null,
  reviewedAt: null,
  createdAt: "2026-10-17T12:00:00.000Z",
  files: [{
    id: "file-1",
    submissionId: "submission-1",
    ownerUserId: USER,
    objectKey: `venue-submissions/${USER}/submission-1/file-1.jpg`,
    kind: "image",
    contentType: "image/jpeg",
    byteSize: 2048,
    sha256: "a".repeat(64),
    createdAt: "2026-10-17T12:01:00.000Z",
  }],
} as unknown as VenueSubmission;

const diaryRow = {
  id: "diary-1",
  ownerUserId: USER,
  venueId: "venue-xjf3n0",
  venueName: "The Blackfriar",
  visitedOn: "2026-09-04",
  rating: 4.5,
  review: "Back room was calm.",
  visibility: "private",
  createdAt: "2026-09-04T21:00:00.000Z",
} as unknown as DiaryEntryDTO;

const socialLink = {
  provider: "instagram",
  mode: "manual",
  accountKind: "personal",
  status: "connected",
  username: "nightowl",
  scopes: [],
} as unknown as PublicSocialConnection;

const nightProfileRow = {
  version: 1,
  cityId: "london",
  pubPalId: null,
  createdAt: "2026-08-10T10:00:00.000Z",
  updatedAt: "2026-08-10T10:00:00.000Z",
} as unknown as NightProfile;

const profileRow = {
  id: PROFILE,
  handle: "night_owl",
  displayName: "Night Owl",
  bio: "Cask ale, quiet snugs.",
  homeCity: "London",
  favouriteDrink: "Best bitter",
  interests: "pub quizzes, folk sessions",
  workplace: "A bakery in Peckham",
  foundingMemberNumber: 42,
  visibility: "public",
  createdAt: "2026-08-01T10:00:00.000Z",
  updatedAt: "2026-08-03T10:00:00.000Z",
};

const socialPost = {
  id: "post-1",
  kind: "standard",
  visibility: "friends",
  body: "Back room at the Blackfriar is calm tonight #snug",
  area: "soho",
  venueId: "venue-1f5ygjb",
  venueName: "The Blackfriar",
  venueProjected: true,
  hashtags: ["snug"],
  commentPolicy: "open",
  photo: { mediaId: "media-1", altText: "A back room with a fire" },
  moderationState: "approved",
  featureRequest: null,
  revision: 1,
  mutationVersion: 2,
  editedAt: "2026-09-04T22:00:00.000Z",
  createdAt: "2026-09-04T21:00:00.000Z",
  updatedAt: "2026-09-04T22:00:00.000Z",
  author: { handle: "night_owl", avatarUrl: "https://example.com/not-for-the-file.jpg" },
  ownedByViewer: true,
} as unknown as SocialPostDTO;

const crowdReport = {
  id: "crowd-1",
  venueId: "venue-1f5ygjb",
  level: "some-seats",
  reportedAt: "2026-09-05T19:00:00.000Z",
  reporterUserId: USER,
  source: "crowd",
  hiddenAt: null,
} as const;

/** A table request the caller sent: their own words, crew and the contact they gave. */
const ownTableRequest: TableRequest = {
  id: "table-1",
  venueId: "venue-2",
  requesterUserId: USER,
  name: "Night Owl",
  partySize: 8,
  date: "2026-11-14",
  time: "19:30",
  note: "A birthday, nothing loud.",
  contactKind: "email",
  contactValue: "owl@example.com",
  outcome: null, delivery: "emailed",
  revision: 0,
  createdAt: "2026-11-02T18:00:00.000Z",
  deliveredAt: "2026-11-02T18:00:01.000Z",
};

/** Another account's request for the same pub. It may never reach this file. */
const strangerTableRequest: TableRequest = {
  ...ownTableRequest,
  id: "table-stranger",
  requesterUserId: "stranger-account",
  name: "Somebody Else",
  contactKind: "phone",
  contactValue: "+447700900999",
  note: null,
};

function fakeDeps(overrides: Partial<AccountExportDeps> = {}): AccountExportDeps {
  return {
    activityDays: async () => [],
    profileForUser: async () => profileRow,
    identity: async () => identity,
    memories: async () => [memory],
    moments: async () => [moment],
    visitReports: async () => ({ status: "ready" as const, reports: [visitReport] }),
    socialPosts: async () => [socialPost],
    crowdReports: async () => ({ degraded: false, reports: [crowdReport] }),
    wallPhotos: async () => ({ status: "ready" as const, photos: [wallPhoto] }),
    coverPhotos: async () => [coverPhoto],
    checkIns: async () => [checkIn],
    follows: async () => ["bobpm"],
    savedPubs: async () => ({ status: "ready" as const, rows: [savedPub] }),
    wanted: async () => ({ status: "ready" as const, wanteds: [wantedRow] }),
    diary: async (userId) => ({ status: "ready" as const, entries: userId === USER ? [diaryRow] : [] }),
    pubRankings: async () => [
      { venueId: "venue-2", band: "fine" as const, rankKey: 1, updatedAt: "2026-09-05T21:00:00.000Z" },
      { venueId: "venue-1f5ygjb", band: "loved" as const, rankKey: 1, updatedAt: "2026-09-05T21:00:00.000Z" },
    ],
    venueCorrections: async () => ({ status: "ready" as const, corrections: [] }),
    regularNightReports: async () => ({ status: "ready" as const, reports: [] }),
    kitchenReports: async (userId) => ({
      status: "ready" as const,
      reports:
        userId === USER
          ? [
              {
                id: "kitchen-1",
                venueId: "venue-2",
                state: "open" as const,
                reporterUserId: USER,
                reportedAt: "2026-10-30T19:00:00.000Z",
                confirmedBy: "other-account",
                confirmedAt: "2026-10-30T19:10:00.000Z",
              },
            ]
          : [],
    }),
    tableRequests: async (userId) => ({
      status: "ready" as const,
      requests: userId === USER ? [ownTableRequest, strangerTableRequest] : [strangerTableRequest],
    }),
    crewRemovalCorrections: async () => ({ status: "ready" as const, corrections: [] }),
    crewAttendance: async () => ({ status: "ready" as const, records: [] }),
    crewSeeAgain: async () => ({ status: "ready" as const, records: [] }),
    crewSeeAgainConnections: async () => ({ status: "ready" as const, records: [] }),
    pubListNightDrafts: async () => [],
    leagues: async () => [],
    pubVisits: async () => [], nearbyVisits: async () => [],
    venueSubmissions: async (userId) => ({
      status: "ready" as const,
      submissions: userId === USER ? [venueSubmissionRow] : [],
    }),
    socialLinks: async () => [socialLink],
    nightProfile: async () => nightProfileRow,
    priceAlert: async () => ({ area: "camden", thresholdPence: 500, token: "subscription-secret" }),
    prices: async () => ({ observations: [price], degraded: false }),
    deals: async () => [],
    pintDrops: async () => [drop],
    conversations: async () => ({ conversations: [conversation], status: "ready" as const }),
    messages: async () => thread,
    handlesForProfile: async () => ["night_owl"],
    ownMessageIds: async () => null,
    ...overrides,
  };
}

describe("buildAccountExport", () => {
  it("marks an unreadable deal export unavailable and declares truncation", async () => {
    const failed = await buildAccountExport(USER, fakeDeps({ deals: async () => { throw new Error("offline"); } }), NOW);
    expect(unavailableExportLanes(failed)).toEqual(["deals"]);
    const deal = { id: "deal-export", venueId: "venue-1", drinkCategory: "beer" as const, drink: "Lager", measure: "pint" as const, measureLabel: "", priceGbp: 4.5, schedule: { days: [5], start: "16:00", end: "19:00" }, endDate: null, conditions: "", reportedAt: NOW.toISOString(), hidden: true };
    const full = await buildAccountExport(USER, fakeDeps({ deals: async () => Array.from({ length: ACCOUNT_EXPORT_LANE_CAP + 1 }, (_, index) => ({ ...deal, id: `deal-${index}` })) }), NOW);
    expect(full.deals.status).toBe("complete");
    expect(full.deals.truncated).toBe(true);
    expect(full.deals.items).toHaveLength(ACCOUNT_EXPORT_LANE_CAP);
  });

  it("exports only the owner's see-again fields and refuses a failed private export lane", async () => {
    const own = { crewId: "a2500000-0000-4000-8000-000000000001", pickedMemberId: "a2500000-0000-4000-8000-000000000002",
      context: "friendship" as const, choice: "chosen" as const, chosenAt: NOW.toISOString(), withdrawnAt: null,
      expiresAt: "2026-12-05T18:30:00Z", otherPrivateChoice: "chosen" };
    const document = await buildAccountExport(USER, fakeDeps({ crewSeeAgain: async () => ({ status: "ready", records: [own] }) }), NOW);
    expect(document.crewSeeAgain.items).toEqual([{ crewId: own.crewId, pickedMemberId: own.pickedMemberId, context: "friendship", choice: "chosen",
      chosenAt: own.chosenAt, withdrawnAt: null }]);
    const degraded = await buildAccountExport(USER, fakeDeps({ crewSeeAgain: async () => ({ status: "degraded", records: [] }) }), NOW);
    expect(degraded.crewSeeAgain.status).toBe("unavailable");
  });

  it("exports only a visible connection's permitted fields and refuses a failed visible projection", async () => {
    const visible = { crewId: "a2500000-0000-4000-8000-000000000001", memberId: "a2500000-0000-4000-8000-000000000002",
      context: "friendship" as const, formedAt: NOW.toISOString(), expiresAt: NOW.toISOString(), hiddenOutcome: true };
    const document = await buildAccountExport(USER, fakeDeps({ crewSeeAgainConnections: async () => ({ status: "ready", records: [visible] }) }), NOW);
    expect(document.crewSeeAgainConnections.items).toEqual([{ crewId: visible.crewId, memberId: visible.memberId, context: "friendship" }]);
    const degraded = await buildAccountExport(USER, fakeDeps({ crewSeeAgainConnections: async () => ({ status: "degraded", records: [] }) }), NOW);
    expect(degraded.crewSeeAgainConnections.status).toBe("unavailable");
  });

  it("carries every lane the promise names, with the caller's own rows", async () => {
    const document = await buildAccountExport(USER, fakeDeps(), NOW);

    expect(document.version).toBe(1);
    expect(document.exportedAt).toBe("2026-09-05T18:30:00.000Z");
    expect(document.account).toEqual({ userId: USER, handle: "night_owl", displayName: "Night Owl" });
    // lib/planLiveLocationStore.ts holds one fix for one night and deletes it
    // when sharing ends. This temporary Plan position has no lasting export lane.
    expect(Object.keys(document).sort()).toEqual([
      "version", "exportedAt", "account", "profile", "identity", "activityDays", "memories", "prices", "deals",
      "pintDrops", "visitReports", "crowdReports", "socialPosts", "wallPhotos", "coverPhotos",
      "checkIns", "follows", "savedPubs", "wanted", "diary", "pubRankings", "venueSubmissions",
      "venueCorrections", "regularNightReports", "kitchenReports", "tableRequests",
      "crewRemovalCorrections", "crewAttendance", "crewSeeAgain", "crewSeeAgainConnections", "pubListNightDrafts", "leagues", "pubVisits", "nearbyVisits", "socialLinks", "nightProfile", "priceAlert", "messages",
    ].sort());
    for (const lane of ACCOUNT_EXPORT_LANES) expect(document[lane].status).toBe("complete");

    expect(document.memories.items).toEqual([{ ...memory, moments: [moment] }]);
    expect(document.prices.items).toEqual([
      {
        id: "price-1",
        venueId: "venue-1f5ygjb",
        drinkCategory: "beer",
        priceGbp: 4.8,
        submittedAt: "2026-09-05T12:00:00.000Z",
        hidden: false,
      },
    ]);
    expect(document.pintDrops.items).toEqual([
      {
        id: "drop-1",
        venueId: "venue-1f5ygjb",
        drink: "Beer",
        priceGbp: 4.8,
        passedDownNote: "",
        era: "",
        visibility: "public",
        createdAt: "2026-09-05T12:00:00.000Z",
        confirmedAt: "2026-09-05T13:00:00.000Z",
      },
    ]);
    expect(unavailableExportLanes(document)).toEqual([]);
  });

  it("carries the lanes the first cut of this door left out", async () => {
    // The private card is the row a person is most obviously owed, and the
    // visit reports, the photos, the saved pubs, the Wanted list, the linked
    // socials, the check-ins, the follow list and the Night Profile are the
    // rest of what "your data" claims on the surface.
    const document = await buildAccountExport(USER, fakeDeps(), NOW);

    expect(document.identity.items).toEqual([identity]);
    expect(document.visitReports.items).toEqual([visitReport]);
    expect(document.wallPhotos.items).toEqual([
      {
        id: "photo-1",
        venueId: "venue-1f5ygjb",
        wallCategory: "pint",
        placeLabel: "",
        objectKey: "venue-photos/venue-1f5ygjb/photo-1.jpg",
        caption: "the snug",
        drinkCategory: null,
        moderationState: "approved",
        createdAt: "2026-09-02T20:00:00.000Z",
      },
    ]);
    expect(document.coverPhotos.items).toEqual([
      {
        id: "cover-1",
        position: 1,
        objectKey: `covers/${PROFILE}/gen-1/cover.jpg`,
        createdAt: "2026-08-20T10:00:00.000Z",
      },
    ]);
    expect(document.checkIns.items).toEqual([checkIn]);
    expect(document.follows.items).toEqual(["bobpm"]);
    expect(document.savedPubs.items).toEqual([savedPub]);
    expect(document.wanted.items).toEqual([wantedRow]);
    expect(document.diary.items).toEqual([diaryRow]);
    expect(document.venueSubmissions.items).toEqual([
      expect.objectContaining({
        id: "submission-1",
        name: "The Missing Crown",
        files: [{ kind: "image", byteSize: 2048, createdAt: "2026-10-17T12:01:00.000Z" }],
      }),
    ]);
    expect(JSON.stringify(document.venueSubmissions)).not.toContain("venue-submissions/");
    expect(document.venueSubmissions.items[0]).not.toHaveProperty("ownerUserId");
    // A kitchen tap: the word, the minute and whether one other confirmed it,
    // never who that other account was.
    expect(document.kitchenReports.items).toEqual([
      { id: "kitchen-1", venueId: "venue-2", state: "open", reportedAt: "2026-10-30T19:00:00.000Z", confirmed: true },
    ]);
    expect(JSON.stringify(document.kitchenReports)).not.toContain("other-account");
    // A table request: the caller's own name, crew, day, time, note, the contact
    // they gave and where it got to. Never the operator, never the account id.
    expect(document.tableRequests.items).toEqual([
      {
        id: "table-1",
        venueId: "venue-2",
        name: "Night Owl",
        partySize: 8,
        date: "2026-11-14",
        time: "19:30",
        note: "A birthday, nothing loud.",
        contactKind: "email",
        contactValue: "owl@example.com",
        status: "emailed", outcome: null,
        createdAt: "2026-11-02T18:00:00.000Z",
      },
    ]);
    expect(document.socialLinks.items).toEqual([socialLink]);
    expect(document.nightProfile.items).toEqual([nightProfileRow]);
    expect(document.priceAlert.items).toEqual([{ area: "camden", thresholdPence: 500 }]);
  });

  it("exports only the account's own crew correction outcome, without private review notes", async () => {
    const own = { id: "correction-own", crewId: "crew-one", subjectUserId: USER,
      correctedAt: "2026-11-17T12:00:00.000Z", reason: "private review note", staffDisplayName: "Private moderator" };
    const other = { ...own, id: "correction-other", subjectUserId: "another-user" };
    const document = await buildAccountExport(USER, fakeDeps({
      crewRemovalCorrections: async () => ({ status: "ready", corrections: [own, other] }),
    }), NOW);
    expect(document.crewRemovalCorrections).toEqual({ status: "complete", truncated: false, items: [{
      id: own.id, crewId: own.crewId, correctedAt: own.correctedAt, previousState: "removed", state: "left",
    }] });
    expect(JSON.stringify(document.crewRemovalCorrections)).not.toContain(own.reason);
    expect(JSON.stringify(document.crewRemovalCorrections)).not.toContain(own.staffDisplayName);
    expect(JSON.stringify(document.crewRemovalCorrections)).not.toContain(other.id);
  });

  it("exports the account's own host attendance records and when they reported one, without who recorded them or why", async () => {
    const own = { id: "attendance-own", crewId: "crew-one", subjectUserId: USER, revision: 2, state: "absent" as const,
      recordedAt: "2026-11-17T23:00:00.000Z", recordedBy: "moderator" as const, expiresAt: "2026-12-18T08:00:00.000Z",
      reportedAt: "2026-11-18T09:00:00.000Z" };
    const other = { ...own, id: "attendance-other", subjectUserId: "another-user" };
    const document = await buildAccountExport(USER, fakeDeps({
      crewAttendance: async () => ({ status: "ready", records: [own, other] }),
    }), NOW);
    expect(document.crewAttendance).toEqual({ status: "complete", truncated: false, items: [{
      id: own.id, crewId: own.crewId, revision: 2, state: "absent", recordedAt: own.recordedAt,
      recordedBy: "moderator", expiresAt: own.expiresAt, reportedAt: own.reportedAt,
    }] });
    const asked: number[] = [];
    const many = await buildAccountExport(USER, fakeDeps({
      crewAttendance: async (_userId, limit) => {
        asked.push(limit);
        return { status: "ready", records: Array.from({ length: limit }, (_, index) => ({ ...own, id: `attendance-${index}` })) };
      },
    }), NOW);
    expect(asked).toEqual([1001]);
    expect(many.crewAttendance).toMatchObject({ status: "complete", truncated: true });
    expect(many.crewAttendance.items).toHaveLength(1000);
  });

  it("carries the caller's own table request and never another account's", async () => {
    const document = await buildAccountExport(USER, fakeDeps(), NOW);
    expect(document.tableRequests.status).toBe("complete");
    expect(document.tableRequests.truncated).toBe(false);
    expect(document.tableRequests.items.map((item) => item.id)).toEqual(["table-1"]);
    const lane = JSON.stringify(document.tableRequests);
    for (const stranger of ["table-stranger", "stranger-account", "Somebody Else", "+447700900999"]) {
      expect(lane).not.toContain(stranger);
    }
    expect(document.tableRequests.items[0]).not.toHaveProperty("requesterUserId");
    expect(document.tableRequests.items[0]).not.toHaveProperty("deliveredAt");

    // Another account's export carries none of the caller's request either.
    const other = await buildAccountExport("stranger-account", fakeDeps({
      profileForUser: async () => null,
    }), NOW);
    expect(JSON.stringify(other.tableRequests)).not.toContain("table-1");
    expect(JSON.stringify(other.tableRequests)).not.toContain("owl@example.com");
  });

  it("carries the profile fields, the posts and the crowd reports the file used to leave out (F15)", async () => {
    // Public QA pass, Lane M: the file held identity, prices, drops, reports,
    // photos, saves, Wanted, diary, Night Profile and messages, and omitted the
    // bio, home city, favourite drink, interests and workplace, the account's
    // own posts and its crowd readings.
    const document = await buildAccountExport(USER, fakeDeps(), NOW);

    expect(document.profile.items).toEqual([
      {
        bio: "Cask ale, quiet snugs.",
        homeCity: "London",
        favouriteDrink: "Best bitter",
        interests: "pub quizzes, folk sessions",
        workplace: "A bakery in Peckham",
        foundingMemberNumber: 42,
        visibility: "public",
        createdAt: "2026-08-01T10:00:00.000Z",
        updatedAt: "2026-08-03T10:00:00.000Z",
      },
    ]);
    expect(document.socialPosts.items).toEqual([
      {
        id: "post-1",
        kind: "standard",
        visibility: "friends",
        body: "Back room at the Blackfriar is calm tonight #snug",
        areaSlug: "soho",
        venueId: "venue-1f5ygjb",
        hashtags: ["snug"],
        commentPolicy: "open",
        photo: { mediaId: "media-1", altText: "A back room with a fire" },
        review: null,
        extraPhotos: [],
        video: null,
        moderationState: "approved",
        createdAt: "2026-09-04T21:00:00.000Z",
        editedAt: "2026-09-04T22:00:00.000Z",
      },
    ]);
    expect(document.crowdReports.items).toEqual([
      {
        id: "crowd-1",
        venueId: "venue-1f5ygjb",
        level: "some-seats",
        reportedAt: "2026-09-05T19:00:00.000Z",
        hidden: false,
      },
    ]);
    // The viewer-shaped parts of a post DTO are not the account's data.
    expect(JSON.stringify(document.socialPosts)).not.toContain("not-for-the-file");
  });

  it("carries the account's own compared pub order with the place and score it derives", async () => {
    const document = await buildAccountExport(USER, fakeDeps(), NOW);
    expect(document.pubRankings.items).toEqual([
      { venueId: "venue-1f5ygjb", band: "loved", place: 1, score: 10 },
      { venueId: "venue-2", band: "fine", place: 2, score: 6.7 },
    ]);
  });

  it("marks a crowd report a moderator hid as hidden, and still exports it", async () => {
    const document = await buildAccountExport(
      USER,
      fakeDeps({
        crowdReports: async () => ({
          degraded: false,
          reports: [{ ...crowdReport, hiddenAt: "2026-09-05T20:00:00.000Z" }],
        }),
      }),
      NOW,
    );
    expect(document.crowdReports.items[0]?.hidden).toBe(true);
  });

  it("gives an account with no profile an empty profile lane, and asks no post read", async () => {
    const document = await buildAccountExport(
      USER,
      fakeDeps({
        profileForUser: async () => null,
        socialPosts: async () => {
          throw new Error("must not be asked without a profile");
        },
      }),
      NOW,
    );
    expect(document.profile).toEqual({ status: "complete", truncated: false, items: [] });
    expect(document.socialPosts).toEqual({ status: "complete", truncated: false, items: [] });
  });

  it("marks every profile- and handle-keyed lane unavailable when the profile read failed", async () => {
    const document = await buildAccountExport(
      USER,
      fakeDeps({
        profileForUser: async () => {
          throw new Error("profiles unreadable");
        },
      }),
      NOW,
    );

    expect(document.account).toEqual({ userId: USER, handle: null, displayName: null });
    expect(unavailableExportLanes(document).sort()).toEqual(
      [
        "profile",
        "prices",
        "pintDrops",
        "messages",
        "visitReports",
        "wallPhotos",
        "socialPosts",
        "coverPhotos",
        "checkIns",
        "follows",
        "savedPubs",
        "wanted",
        "pubRankings",
      ].sort(),
    );
    for (const lane of ["identity", "memories", "crowdReports", "diary", "socialLinks", "nightProfile"] as const) {
      expect(document[lane].status).toBe("complete");
    }
  });

  it("carries a Drink Wall photo's category and the place its author typed", async () => {
    const cityPhoto = {
      ...wallPhoto,
      id: "photo-2",
      venueId: null,
      wallCategory: "london",
      placeLabel: "Outside my flat, Tooley St",
      objectKey: "drink-wall/photo-2.jpg",
    } as unknown as VenuePhoto;
    const document = await buildAccountExport(
      USER,
      fakeDeps({ wallPhotos: async () => ({ status: "ready" as const, photos: [cityPhoto] }) }),
      NOW,
    );
    expect(document.wallPhotos.items).toEqual([
      expect.objectContaining({
        id: "photo-2",
        venueId: null,
        wallCategory: "london",
        placeLabel: "Outside my flat, Tooley St",
        objectKey: "drink-wall/photo-2.jpg",
      }),
    ]);
  });

  it("never carries a linked social's stored tokens", async () => {
    // `socialConnectionStore` rows hold `accessTokenCiphertext` and
    // `refreshTokenCiphertext`. The lane is the PUBLIC projection, so the
    // ciphertext cannot reach a file a person downloads and forwards.
    const document = await buildAccountExport(USER, fakeDeps(), NOW);
    const file = JSON.stringify(document);
    expect(file).not.toContain("accessTokenCiphertext");
    expect(file).not.toContain("refreshTokenCiphertext");
  });

  it("marks each new lane unavailable when its own read could not be run", async () => {
    const lanesUnderTest = {
      identity: { identity: async () => { throw new Error("private card unreadable"); } },
      visitReports: { visitReports: async () => ({ status: "degraded" as const, reports: [] }) },
      wallPhotos: { wallPhotos: async () => ({ status: "degraded" as const, photos: [] }) },
      savedPubs: { savedPubs: async () => ({ status: "unavailable" as const }) },
      wanted: { wanted: async () => ({ status: "degraded" as const, wanteds: [] }) },
      diary: { diary: async () => ({ status: "degraded" as const, entries: [] }) },
      pubRankings: { pubRankings: async () => { throw new Error("rankings unreadable"); } },
      socialLinks: { socialLinks: async () => { throw new Error("connections unreadable"); } },
      nightProfile: { nightProfile: async () => { throw new Error("night profile unreadable"); } },
      coverPhotos: { coverPhotos: async () => { throw new Error("covers unreadable"); } },
      checkIns: { checkIns: async () => { throw new Error("check-ins unreadable"); } },
      follows: { follows: async () => { throw new Error("follow graph unreadable"); } },
      socialPosts: { socialPosts: async () => { throw new Error("posts unreadable"); } },
      crowdReports: { crowdReports: async () => ({ degraded: true, reports: [] }) },
      tableRequests: { tableRequests: async () => ({ status: "degraded" as const, requests: [] }) },
      crewRemovalCorrections: { crewRemovalCorrections: async () => ({ status: "degraded" as const, corrections: [] }) },
      crewSeeAgainConnections: { crewSeeAgainConnections: async () => ({ status: "degraded" as const, records: [] }) },
      crewSeeAgain: { crewSeeAgain: async () => ({ status: "degraded" as const, records: [] }) },
      crewAttendance: { crewAttendance: async () => ({ status: "degraded" as const, records: [] }) },
      leagues: { leagues: async () => { throw new Error("leagues unreadable"); } },
      pubVisits: { pubVisits: async () => { throw new Error("pub visits unreadable"); } }, nearbyVisits: { nearbyVisits: async () => { throw new Error("nearby visits unreadable"); } },
    } satisfies Record<string, Partial<AccountExportDeps>>;

    for (const [lane, override] of Object.entries(lanesUnderTest)) {
      const document = await buildAccountExport(USER, fakeDeps(override), NOW);
      expect(unavailableExportLanes(document), `${lane} must refuse rather than empty`).toEqual([lane]);
    }
  });

  it("exports a GROUP as a group, never as a DM with whoever sorts first", async () => {
    // `otherHandle` on a group row is the first OTHER member. A file carrying
    // that alone hands somebody their nine-person thread back as a one-to-one,
    // which is a portable copy saying something untrue about their own record.
    const group: ConversationDTO = {
      id: "conv-2",
      otherHandle: "bobpm",
      kind: "group",
      title: "Friday session",
      memberHandles: ["night_owl", "bobpm", "jen"],
      lastAt: "2026-09-05T12:06:00.000Z",
      lastFromMe: true,
      unread: 0,
    };
    const document = await buildAccountExport(
      USER,
      fakeDeps({
        conversations: async () => ({
          conversations: [group],
          status: "ready" as const,
        }),
        messages: async () => thread,
      }),
      NOW,
    );
    expect(document.messages.items[0]).toMatchObject({
      id: "conv-2",
      kind: "group",
      title: "Friday session",
      memberHandles: ["night_owl", "bobpm", "jen"],
    });
  });

  it("says nothing about a KIND on a direct thread, so an old file still reads", async () => {
    const document = await buildAccountExport(USER, fakeDeps(), NOW);
    expect(document.messages.items[0]).not.toHaveProperty("kind");
    expect(document.messages.items[0]).not.toHaveProperty("memberHandles");
  });

  it("exports the caller's own messages and never the other side's words", async () => {
    const document = await buildAccountExport(USER, fakeDeps(), NOW);

    expect(document.messages.items).toEqual([
      {
        id: "conv-1",
        otherHandle: "bobpm",
        messages: [
          {
            id: "msg-1",
            conversationId: "conv-1",
            body: "see you at eight",
            createdAt: "2026-09-05T12:00:00.000Z",
            attachment: null,
          },
          {
            id: "msg-3",
            conversationId: "conv-1",
            body: "",
            createdAt: "2026-09-05T12:06:00.000Z",
            attachment: { kind: "venue", venueId: "venue-xjf3n0" },
          },
        ],
      },
    ]);
    expect(JSON.stringify(document)).not.toContain("bob's own words");
  });

  it("asks the stores for the caller as author and viewer, under the profile's actor", async () => {
    const asked: string[] = [];
    const deps = fakeDeps({
      prices: async (actor) => {
        asked.push(`prices:${actor}`);
        return { observations: [], degraded: false };
      },
      pintDrops: async (handle) => {
        asked.push(`drops:${handle}`);
        return [];
      },
      conversations: async (handle) => {
        asked.push(`inbox:${handle}`);
        return { conversations: [], status: "ready" as const };
      },
    });

    await buildAccountExport(USER, deps, NOW);

    expect(asked).toEqual([`prices:profile:${PROFILE}`, "drops:night_owl", "inbox:night_owl"]);
  });

  it("still exports Memories for an account that never claimed a handle, and asks no handle lane", async () => {
    const deps = fakeDeps({
      profileForUser: async () => null,
      prices: async () => {
        throw new Error("must not be asked without a profile");
      },
      pintDrops: async () => {
        throw new Error("must not be asked without a handle");
      },
      conversations: async () => {
        throw new Error("must not be asked without a handle");
      },
    });

    const document = await buildAccountExport(USER, deps, NOW);

    expect(document.account).toEqual({ userId: USER, handle: null, displayName: null });
    expect(document.memories.items).toHaveLength(1);
    expect(document.prices).toEqual({ status: "complete", truncated: false, items: [] });
    expect(document.pintDrops).toEqual({ status: "complete", truncated: false, items: [] });
    expect(document.messages).toEqual({ status: "complete", truncated: false, items: [] });
  });

  it("marks a lane unavailable when its read could not be run, rather than emptying it", async () => {
    const degraded = await buildAccountExport(
      USER,
      fakeDeps({ prices: async () => ({ observations: [], degraded: true }) }),
      NOW,
    );
    expect(degraded.prices).toEqual(unavailableLane());
    expect(unavailableExportLanes(degraded)).toEqual(["prices"]);

    const threw = await buildAccountExport(
      USER,
      fakeDeps({
        memories: async () => {
          throw new Error("night_memories unreadable");
        },
      }),
      NOW,
    );
    expect(unavailableExportLanes(threw)).toEqual(["memories"]);

    // The inbox named the thread as the caller's, so a refused thread read is
    // a failed read and not "not theirs".
    const refused = await buildAccountExport(USER, fakeDeps({ messages: async () => null }), NOW);
    expect(unavailableExportLanes(refused)).toEqual(["messages"]);
  });

  it("marks messages unavailable when a durable thread read fails", async () => {
    const document = await buildAccountExport(USER, fakeDeps({
      messages: async () => { throw new MessageReadUnavailableError(); },
    }), NOW);
    expect(document.messages).toEqual(unavailableLane());
    expect(unavailableExportLanes(document)).toEqual(["messages"]);
  });

  it("says when the cap bit rather than presenting a window as the whole", async () => {
    const many = Array.from({ length: ACCOUNT_EXPORT_LANE_CAP + 1 }, (_, i) => ({
      ...price,
      id: `price-${i}`,
    }));
    const document = await buildAccountExport(
      USER,
      fakeDeps({ prices: async () => ({ observations: many, degraded: false }) }),
      NOW,
    );

    expect(document.prices.truncated).toBe(true);
    expect(document.prices.items).toHaveLength(ACCOUNT_EXPORT_LANE_CAP);
    expect(document.pintDrops.truncated).toBe(false);
  });
});

describe("the export's own helpers", () => {
  it("names the file after the handle and the day, and falls back to the account", () => {
    expect(accountExportFilename("Night_Owl", "2026-09-05T18:30:00.000Z")).toBe(
      "pubmaxx-night_owl-2026-09-05.json",
    );
    expect(accountExportFilename(null, "2026-09-05T18:30:00.000Z")).toBe(
      "pubmaxx-account-2026-09-05.json",
    );
  });

  it("bounds a lane to the cap and says so", () => {
    expect(boundedLane([1, 2, 3])).toEqual({ status: "complete", truncated: false, items: [1, 2, 3] });
    const over = boundedLane(Array.from({ length: ACCOUNT_EXPORT_LANE_CAP + 5 }, (_, i) => i));
    expect(over.truncated).toBe(true);
    expect(over.items).toHaveLength(ACCOUNT_EXPORT_LANE_CAP);
  });
});

describe("buildAccountExport reads every handle the account has held (LIB-S5)", () => {
  // A handle is text stamped on a row when it is written, and a rename never
  // rewrites an authored row. The export used to read every handle-keyed lane
  // by the CURRENT handle alone and still label each one `complete`, so a
  // person who had ever renamed was handed a subject-access file that silently
  // left out everything they wrote before it.
  const OLD = "old_owl";
  const oldDrop = { ...drop, id: "drop-old", handle: OLD } as unknown as PintDropDTO;
  const oldReport = { ...visitReport, id: "visit-old", handle: OLD } as unknown as VisitReportDTO;
  const oldCheckIn = { ...checkIn, id: "checkin-old", handle: OLD } as unknown as CheckIn;
  const oldSave = { ...savedPub, venueId: "venue-xjf3n0", venueName: "The Harp" } as unknown as SavedPubDTO;
  const oldConversation: ConversationDTO = {
    id: "conv-old",
    otherHandle: "jen",
    lastAt: "2026-08-01T12:05:00.000Z",
    lastFromMe: true,
    unread: 0,
  };
  const oldThread: MessageDTO[] = [
    {
      id: "msg-old-1",
      conversationId: "conv-old",
      senderHandle: OLD,
      body: "written before the rename",
      createdAt: "2026-08-01T12:00:00.000Z",
      read: true,
      flagged: false,
    },
    {
      id: "msg-old-2",
      conversationId: "conv-old",
      senderHandle: "jen",
      body: "jen's own words, not the caller's to export",
      createdAt: "2026-08-01T12:05:00.000Z",
      read: true,
      flagged: false,
    },
  ];

  const renamedDeps = (overrides: Partial<AccountExportDeps> = {}): AccountExportDeps =>
    fakeDeps({
      handlesForProfile: async (profileId) => (profileId === PROFILE ? ["night_owl", OLD] : []),
      pintDrops: async (handle) => (handle === OLD ? [oldDrop] : handle === "night_owl" ? [drop] : []),
      visitReports: async (handle) => ({
        status: "ready" as const,
        reports: handle === OLD ? [oldReport] : [visitReport],
      }),
      checkIns: async (handle) => (handle === OLD ? [oldCheckIn] : [checkIn]),
      follows: async (handle) => (handle === OLD ? ["jen", "bobpm"] : ["bobpm"]),
      savedPubs: async (handle) => ({
        status: "ready" as const,
        rows: handle === OLD ? [oldSave, savedPub] : [savedPub],
      }),
      conversations: async (handle) => ({
        conversations: handle === OLD ? [oldConversation, conversation] : [conversation],
        status: "ready" as const,
      }),
      messages: async (conversationId, handle) =>
        conversationId === "conv-old" ? (handle === OLD ? oldThread : null) : thread,
      ...overrides,
    });

  it("exports the rows written under an earlier handle in every handle-keyed lane", async () => {
    const document = await buildAccountExport(USER, renamedDeps(), NOW);

    expect(document.account.handle).toBe("night_owl");
    expect(document.pintDrops.items.map((item) => item.id).sort()).toEqual(["drop-1", "drop-old"]);
    expect(document.visitReports.items.map((item) => item.id).sort()).toEqual(["visit-1", "visit-old"]);
    expect(document.checkIns.items.map((item) => item.id).sort()).toEqual(["checkin-1", "checkin-old"]);
    // One follow held under both handles is one follow.
    expect([...document.follows.items].sort()).toEqual(["bobpm", "jen"]);
    expect(document.savedPubs.items.map((item) => item.venueId).sort()).toEqual([
      "venue-1f5ygjb",
      "venue-xjf3n0",
    ]);
    for (const lane of ACCOUNT_EXPORT_LANES) expect(document[lane].status).toBe("complete");
  });

  it("exports a conversation joined under an earlier handle, with the account's own words only", async () => {
    const document = await buildAccountExport(USER, renamedDeps(), NOW);

    // conv-1 is listed under both handles and exported once.
    expect(document.messages.items.map((item) => item.id).sort()).toEqual(["conv-1", "conv-old"]);
    const old = document.messages.items.find((item) => item.id === "conv-old");
    expect(old?.messages.map((message) => message.body)).toEqual(["written before the rename"]);
    expect(JSON.stringify(document)).not.toContain("jen's own words");
  });

  it("keeps a message the account sent by its profile id, whatever handle text it carries", async () => {
    const stray: MessageDTO = {
      id: "msg-stray",
      conversationId: "conv-1",
      senderHandle: "handle_nobody_recorded",
      body: "sent by this account",
      createdAt: "2026-09-05T12:07:00.000Z",
      read: true,
      flagged: false,
    };
    const document = await buildAccountExport(
      USER,
      renamedDeps({
        messages: async (conversationId, handle) =>
          conversationId === "conv-old" ? (handle === OLD ? oldThread : null) : [...thread, stray],
        ownMessageIds: async (profileId, conversationIds) => {
          expect(profileId).toBe(PROFILE);
          expect([...conversationIds].sort()).toEqual(["conv-1", "conv-old"]);
          return new Set(["msg-stray"]);
        },
      }),
      NOW,
    );
    const current = document.messages.items.find((item) => item.id === "conv-1");
    expect(current?.messages.map((message) => message.body)).toContain("sent by this account");
    expect(JSON.stringify(document)).not.toContain("bob's own words");
  });

  it("refuses every handle-keyed lane when the handles it held cannot be read", async () => {
    const document = await buildAccountExport(
      USER,
      renamedDeps({
        handlesForProfile: async () => {
          throw new Error("alias table unreadable");
        },
      }),
      NOW,
    );
    expect([...unavailableExportLanes(document)].sort()).toEqual(
      ["checkIns", "follows", "messages", "pintDrops", "savedPubs", "visitReports"].sort(),
    );
  });

  it("refuses the messages lane when the sender read fails, rather than handing over a partial thread", async () => {
    const document = await buildAccountExport(
      USER,
      renamedDeps({
        ownMessageIds: async () => {
          throw new Error("messages unreadable");
        },
      }),
      NOW,
    );
    expect(unavailableExportLanes(document)).toEqual(["messages"]);
  });

  it("refuses the lane when any one handle's read is degraded", async () => {
    const document = await buildAccountExport(
      USER,
      renamedDeps({
        visitReports: async (handle) =>
          handle === OLD
            ? { status: "degraded" as const, reports: [] }
            : { status: "ready" as const, reports: [visitReport] },
        conversations: async (handle) =>
          handle === OLD
            ? { conversations: [], status: "degraded" as const }
            : { conversations: [conversation], status: "ready" as const },
      }),
      NOW,
    );
    expect([...unavailableExportLanes(document)].sort()).toEqual(["messages", "visitReports"]);
  });
});
