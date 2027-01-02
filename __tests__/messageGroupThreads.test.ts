// GROUP THREADS: the rule, the store and the door.
//
// The store was 1:1 in its own type (`participants(): Promise<HandlePair>`) and
// the table said so in SQL. This holds the three halves of widening it
// (docs/adr/0015-group-message-threads.md): the pure policy, the membership
// seam every courtesy check now asks, and the two doors — opening a group whole
// and leaving one.
//
// THE LOAD-BEARING CLAIM is that a DIRECT conversation did not move. Its
// membership is still its own pair columns, nothing was backfilled into the
// members table, and every refusal a 1:1 made it still makes.

import { listCaption, sharedLists } from "@/lib/chatCollections";
import { composedBody } from "@/lib/messageComposer";
import { groupPicks, refreshShares } from "@/lib/groupPicks";
import { activityPoll, currentPoll, pollActivity, sharedRoute, wherePoll, groupMemories, groupPalPrompt } from "@/lib/groupChatIdeas";
import { routeAskDeterministically } from "@/lib/ask/router";
import type { MessageDTO } from "@/lib/messages";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  cleanGroupTitle,
  GROUP_EMPTY_NAME,
  GROUP_MAX_MEMBERS,
  GROUP_MIN_MEMBERS,
  GROUP_TITLE_MAX,
  groupThreadName,
  isGroupMember,
  normalizeGroupMembers,
} from "@/lib/messageGroupThread";
import {
  conversationRowName,
  isMember,
  membershipFromPair,
  otherMembers,
  type ConversationDTO,
} from "@/lib/messages";
import {
  __resetMemoryMessages,
  memoryMessagesStore,
} from "@/lib/messagesStore";

beforeEach(() => {
  __resetMemoryMessages();
});

it("lets a live member rename a group and records the change once", async () => {
  const store = memoryMessagesStore;
  const opened = await store.openGroupConversation("ken", ["ken", "sam", "jen"], "Friday");
  if (opened.status !== "opened") throw new Error("Couldn't open the group");
  const id = opened.conversationId;

  expect(await store.updateGroupDetails(id, "stranger", { title: "Other" })).toEqual({ status: "not-found" });
  await store.leaveGroupConversation(id, "jen");
  expect(await store.updateGroupDetails(id, "jen", { title: "Other" })).toEqual({ status: "not-found" });
  expect((await store.updateGroupDetails(id, "sam", { title: "Saturday" })).status).toBe("updated");
  expect((await store.updateGroupDetails(id, "sam", { title: "Saturday" })).status).toBe("unchanged");

  expect(await store.listMessages(id, "ken")).toEqual([
    expect.objectContaining({ groupEvent: true, body: "@sam renamed the group to “Saturday”." }),
  ]);
  expect((await store.listConversations("ken")).conversations[0]).toMatchObject({
    title: "Saturday",
    lastGroupEvent: true,
  });
  expect(await store.listMessages(id, "jen")).toBeNull();
});

it("cleans group names and refuses common profanity before and after trimming", () => {
  expect(cleanGroupTitle("  <At the Harp>  ")).toBe("At the Harp");
  expect(cleanGroupTitle("The FＵＣＫ Club")).toBeNull();
  expect(cleanGroupTitle(`${"x".repeat(GROUP_TITLE_MAX)} shit`)).toBeNull();
});

describe("the group vocabulary is a closed set with two caps", () => {
  it("floors at three, because two in a group is a DM wearing a title", () => {
    expect(GROUP_MIN_MEMBERS).toBe(3);
    // Two people already key uniquely as a pair, so a two-person group would
    // be a SECOND row for one pair and a reply could land in either.
    expect(normalizeGroupMembers("ken", ["sam"])).toBeNull();
    expect(normalizeGroupMembers("ken", ["sam", "jen"])).toEqual(["ken", "sam", "jen"]);
  });

  it("puts the creator first and never twice", () => {
    expect(normalizeGroupMembers("ken", ["@Ken", "sam", "SAM", "jen"])).toEqual([
      "ken",
      "sam",
      "jen",
    ]);
  });

  it("refuses a list past the ceiling rather than collecting it first", () => {
    const many = Array.from({ length: GROUP_MAX_MEMBERS + 4 }, (_, i) => `friend${i}`);
    expect(normalizeGroupMembers("ken", many)).toBeNull();
    const exact = Array.from({ length: GROUP_MAX_MEMBERS - 1 }, (_, i) => `friend${i}`);
    expect(normalizeGroupMembers("ken", exact)).toHaveLength(GROUP_MAX_MEMBERS);
  });

  it("refuses anything that is not a list of handles", () => {
    expect(normalizeGroupMembers("ken", "sam,jen")).toBeNull();
    expect(normalizeGroupMembers("", ["sam", "jen"])).toBeNull();
    expect(normalizeGroupMembers("ken", ["", "  ", "!!"])).toBeNull();
  });

  it("cleans a title to the cap, and nothing is a real answer", () => {
    expect(cleanGroupTitle("  Friday session  ")).toBe("Friday session");
    expect(cleanGroupTitle("   ")).toBeNull();
    expect(cleanGroupTitle(undefined)).toBeNull();
    expect((cleanGroupTitle("x".repeat(200)) ?? "").length).toBe(GROUP_TITLE_MAX);
  });
});

describe("a group is NAMED, never called Group", () => {

  it("says so when there is nobody else left", () => {
    expect(groupThreadName(null, ["ken"], "ken")).toBe(GROUP_EMPTY_NAME);
    expect(groupThreadName(null, ["ken", "x0123456789abcdef0123", "sam"], "ken")).toBe("Deleted user, @sam");
  });

  it("names an inbox row through ONE rule for both kinds", () => {
    const direct: ConversationDTO = {
      id: "c1",
      otherHandle: "sam",
      lastAt: "2026-09-17T10:00:00Z",
      lastFromMe: false,
    };
    const group: ConversationDTO = {
      ...direct,
      id: "c2",
      kind: "group",
      memberHandles: ["ken", "sam", "jen"],
    };
    expect(conversationRowName(direct, "ken")).toBe("@sam");
    expect(conversationRowName(group, "ken")).toBe("@sam, @jen");
    expect(conversationRowName({ ...group, title: "Friday" }, "ken")).toBe("Friday");
  });
});

describe("membership is the seam, and a pair is still a pair", () => {
  it("reads a direct conversation's membership off its own pair", () => {
    const membership = membershipFromPair({ handleA: "ken", handleB: "sam" });
    expect(membership).toEqual({ kind: "direct", handles: ["ken", "sam"], title: null });
    expect(isMember(membership, "@KEN")).toBe(true);
    expect(isMember(membership, "mallory")).toBe(false);
    expect(otherMembers(membership, "ken")).toEqual(["sam"]);
  });

  it("matches a group member through the same normalisation", () => {
    expect(isGroupMember(["ken", "sam"], "@Sam")).toBe(true);
    expect(isGroupMember(["ken", "sam"], "")).toBe(false);
  });
});

describe("the store opens a group whole and lets anybody leave", () => {
  it("opens with its members and names itself by kind", async () => {
    const opened = await memoryMessagesStore.openGroupConversation(
      "ken",
      ["ken", "sam", "jen"],
      "Friday session",
    );
    expect(opened.status).toBe("opened");
    const id = opened.status === "opened" ? opened.conversationId : "";
    await expect(memoryMessagesStore.membership(id)).resolves.toEqual({
      kind: "group",
      handles: ["ken", "sam", "jen"],
      title: "Friday session",
    });
  });

  it("refuses a list the caps would not admit, before any row is written", async () => {
    await expect(
      memoryMessagesStore.openGroupConversation("ken", ["ken", "sam"], null),
    ).resolves.toEqual({ status: "invalid" });
    await expect(
      memoryMessagesStore.openGroupConversation("ken", ["sam", "jen"], null),
    ).resolves.toEqual({ status: "invalid" });
  });

  it("lets every member read and send, and nobody else", async () => {
    const opened = await memoryMessagesStore.openGroupConversation(
      "ken",
      ["ken", "sam", "jen"],
      null,
    );
    const id = opened.status === "opened" ? opened.conversationId : "";
    const sent = await memoryMessagesStore.send(id, "jen", "we on for Friday?");
    expect(sent?.membership.kind).toBe("group");
    expect(sent?.membership.handles).toEqual(["ken", "sam", "jen"]);
    await expect(memoryMessagesStore.listMessages(id, "sam")).resolves.toHaveLength(1);
    // THE COURTESY CHECK IS THE SAME ONE, widened past two.
    await expect(memoryMessagesStore.listMessages(id, "mallory")).resolves.toBeNull();
    await expect(memoryMessagesStore.send(id, "mallory", "hi")).resolves.toBeNull();
  });

  it("puts the group in every member's inbox and nobody else's", async () => {
    const opened = await memoryMessagesStore.openGroupConversation(
      "ken",
      ["ken", "sam", "jen"],
      "Friday",
    );
    const id = opened.status === "opened" ? opened.conversationId : "";
    await memoryMessagesStore.send(id, "ken", "pub?");
    for (const handle of ["ken", "sam", "jen"]) {
      const inbox = await memoryMessagesStore.listConversations(handle);
      expect(inbox.conversations.map((c) => c.id)).toContain(id);
      const row = inbox.conversations.find((c) => c.id === id);
      expect(row?.kind).toBe("group");
      expect(row?.title).toBe("Friday");
      expect(row?.memberHandles).toEqual(["ken", "sam", "jen"]);
    }
    await expect(memoryMessagesStore.listConversations("mallory")).resolves.toEqual({
      conversations: [],
      status: "ready",
    });
  });

  it("keeps one read mark per member, so the first reader clears nobody else's unread", async () => {
    const opened = await memoryMessagesStore.openGroupConversation(
      "ana",
      ["ana", "ben", "cal"],
      null,
    );
    const id = opened.status === "opened" ? opened.conversationId : "";
    await memoryMessagesStore.send(id, "ana", "first round is mine");
    await expect(memoryMessagesStore.markRead(id, "ben")).resolves.toBe(1);

    const unread = async (handle: string) =>
      (await memoryMessagesStore.listConversations(handle)).conversations.find((c) => c.id === id)
        ?.unread;
    await expect(unread("ben")).resolves.toBe(0);
    await expect(unread("cal")).resolves.toBe(1);
    const calThread = await memoryMessagesStore.listMessages(id, "cal");
    expect(calThread?.map((m) => m.read)).toEqual([false]);
    const benThread = await memoryMessagesStore.listMessages(id, "ben");
    expect(benThread?.map((m) => m.read)).toEqual([true]);

    // A second read with nothing new moves nothing.
    await expect(memoryMessagesStore.markRead(id, "ben")).resolves.toBe(0);
    await expect(memoryMessagesStore.markRead(id, "cal")).resolves.toBe(1);
    await expect(unread("cal")).resolves.toBe(0);
  });

  it("lets any member leave, however few are left, and never twice", async () => {
    const opened = await memoryMessagesStore.openGroupConversation(
      "ken",
      ["ken", "sam", "jen"],
      null,
    );
    const id = opened.status === "opened" ? opened.conversationId : "";
    await expect(memoryMessagesStore.leaveGroupConversation(id, "jen")).resolves.toBe("left");
    // The words stay; the way in does not.
    await expect(memoryMessagesStore.listMessages(id, "jen")).resolves.toBeNull();
    const inbox = await memoryMessagesStore.listConversations("jen");
    expect(inbox.conversations).toHaveLength(0);
    // A small group is no trap: the last two may go as well.
    await expect(memoryMessagesStore.leaveGroupConversation(id, "sam")).resolves.toBe("left");
    await expect(memoryMessagesStore.membership(id)).resolves.toMatchObject({
      handles: ["ken"],
    });
    // A second leave is the same answer, and it gives nobody a seat back.
    await expect(memoryMessagesStore.leaveGroupConversation(id, "jen")).resolves.toBe("left");
    await expect(memoryMessagesStore.listMessages(id, "jen")).resolves.toBeNull();
  });

  it("refuses to let anybody leave a DIRECT conversation", async () => {
    const id = (await memoryMessagesStore.openConversation("ken", "sam"))!;
    // Half of two people's record of talking to each other is not the leaver's
    // to take away, so it answers exactly as an outsider's attempt does.
    await expect(memoryMessagesStore.leaveGroupConversation(id, "ken")).resolves.toBe(
      "not-member",
    );
    await expect(memoryMessagesStore.leaveGroupConversation(id, "mallory")).resolves.toBe(
      "not-member",
    );
  });
});

describe("the group door", () => {
  const post = async (body: Record<string, unknown>) => {
    const { POST } = await import("@/app/api/messages/route");
    return POST(
      new Request("http://localhost/api/messages", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    );
  };

  beforeEach(() => {
    vi.resetModules();
  });

  it("refuses an unsigned caller before it reads a participant list", async () => {
    const res = await post({ action: "open-group", handle: "ken", participants: ["sam", "jen"] });
    expect(res.status).toBe(401);
  });
});

it("keeps earlier shares through a refresh and starts again after a gap or a removed message", () => {
  const row = (n: number) => ({ id: `m${n}`, visibilitySequence: String(n) }) as MessageDTO;
  const ids = (pages: { rows: readonly MessageDTO[] }) => pages.rows.map(({ id }) => id);
  const held = { rows: [row(7), row(8)], latest: [row(9), row(10), row(11)], more: true, run: 0 };
  const moved = refreshShares(held, [row(10), row(11), row(12)], true);
  expect([ids(moved), moved.run]).toEqual([["m7", "m8", "m9"], 0]);
  expect(ids(refreshShares(held, [row(8), row(9), row(11)], true))).toEqual(["m7"]);
  expect(refreshShares(held, [row(20), row(21), row(22)], true)).toMatchObject({ rows: [], more: true, run: 1 });
});

it("counts distinct senders for the same resolved pub without restoring hidden messages or other chats", () => {
  const card = { venueId: "venue-angel", name: "The Angel", area: "Islington", priceGbp: null, mapUrl: "/map" } as const;
  const shared: MessageDTO = {
    id: "a", conversationId: "group", senderHandle: "ken", createdAt: "2026-12-01", read: true, flagged: false, body: "",
    attachment: { kind: "venue", venueId: "old-angel", card },
  };
  const result = groupPicks("group", [
    shared, { ...shared, id: "b", senderHandle: "KEN" },
    { ...shared, id: "c", senderHandle: "tom", attachment: { kind: "venue", venueId: card.venueId, card } },
    { ...shared, id: "d", senderHandle: "ana", flagged: true },
    { ...shared, id: "e", senderHandle: "sue", unsent: true },
    { ...shared, id: "f", senderHandle: "sam", conversationId: "other" },
    { ...shared, id: "g", senderHandle: "jo", attachment: { kind: "venue", venueId: "closed", card: null } },
  ]);
  expect(result.places).toEqual([{ card, people: new Set(["ken", "tom"]) }]);
  expect(result.nights).toEqual([]);
});

it("only prepares a walk and poll from current, distinct places and never pulls in an unrelated chat photo", () => {
  const card = { venueId: "venue-114", name: "The Angel", area: "Islington", priceGbp: null, mapUrl: "/map", planUrl: "/plan" } as const;
  const sameName = { ...card, venueId: "venue-116", area: "Soho" };
  const otherCity = { ...card, venueId: "venue-mcr-12" };
  const closed = { ...card, venueId: "venue-143", planUrl: undefined };
  const cards = [card, sameName, otherCity, closed];
  expect(sharedRoute(cards, ["venue-116", "venue-114"])?.stops.map(stop => stop.id)).toEqual(["venue-116", "venue-114"]);
  for (const id of ["venue-143", "venue-100", "venue-mcr-12", "venue-114"]) {
    expect(sharedRoute(cards, ["venue-114", id])).toBeNull();
  }
  const ballot = wherePoll([card, sameName], [card, sameName])!;
  expect(ballot.options).toEqual(["The Angel · Islington", "The Angel · Soho"]);
  // A third pub that reads the same as one choice arrives while the poll is open.
  expect(currentPoll(ballot, [card, sameName, { ...card, venueId: "venue-117" }]).options).toEqual(["The Angel · Soho", ""]);
  const rugby = { ...card, name: "The Rugby Tavern" };
  const ask = groupPalPrompt([rugby, sameName], ["venue-114", "venue-116"])!;
  expect(ask).toBe("What's on near Islington?");
  expect(routeAskDeterministically(ask).map(call => call.name)).toEqual(["whats_on"]);
  expect(groupPalPrompt(cards, ["venue-mcr-12"])).toBe("What's on in Manchester?");
  expect(groupPalPrompt(cards, ["venue-143"])).toBeNull();
  expect(wherePoll([card, sameName], [card, sameName, { ...sameName, venueId: "venue-118" }])).toBeNull();
  const photo: MessageDTO = {
    id: "a", conversationId: "group", senderHandle: "ken", createdAt: "2026-12-01", read: true, flagged: false, body: "",
    attachment: { kind: "photo", url: "/api/messages/abc", width: 300, height: 300 },
  };
  const rows: MessageDTO[] = [photo, { ...photo, id: "b", flagged: true }, { ...photo, id: "c", unsent: true },
    { ...photo, id: "d", conversationId: "other" }];
  expect(groupMemories("group", rows).photos).toEqual([photo]);
  const activity = (votes: number[], labels: readonly string[] = activityPoll.options, question: string = activityPoll.question): MessageDTO => ({
    ...photo, id: "vote", attachment: { kind: "poll", poll: {
      question, totalVotes: votes.reduce((sum, count) => count + sum, 0), viewerOptionIndex: 0,
      options: labels.map((label, index) => ({ index, label, votes: votes[index] ?? 0 })),
    } },
  });
  const lead = activity([0, 2, 1]);
  const choice = pollActivity([lead]);
  expect(choice).toEqual({ pollId: "vote", activity: "Live music" });
  const tools = ["whats_on", "whats_on", "find_desk", "search_venues", "search_venues"];
  for (const [index, label] of activityPoll.options.entries()) {
    const ask = groupPalPrompt(cards, ["venue-114"], label)!;
    expect(routeAskDeterministically(ask).map(call => call.name), ask).toEqual([tools[index]]);
  }
  expect(groupPalPrompt([rugby, sameName], ["venue-114", "venue-116"], "Live music")).toBe("Live music near Islington?");
  const city = { ...sameName, area: "City of London" };
  expect(groupPalPrompt([city], ["venue-116"], "Walk and a coffee")).toBeNull();
  expect(groupPalPrompt([city, card], ["venue-116", "venue-114"], "Walk and a coffee")).toBe("Where can we walk for coffee near Islington?");
  expect(groupPalPrompt(cards, ["venue-mcr-12"], "Walk and a coffee")).toBeNull();
  expect(pollActivity([activity([0, 2], activityPoll.options, "What shall we do on Friday?"), lead])).toBeNull();
  expect(pollActivity([activity([3, 0], ["Lunch", "Dinner"], "Which meal should we skip?"), lead])).toEqual(choice);
  expect(pollActivity([activity([3, 0], ["Lunch", "Dinner"]), lead])).toBeNull();
  expect(pollActivity([activity([1, 2, 2]), lead])).toBeNull();
  expect(pollActivity([activity([0, 1])])).toBeNull();
  expect(pollActivity([activity([3, 1], ["Private detail", "Walk"])])).toBeNull();
  expect(pollActivity(groupMemories("group", [{ ...lead, unsent: true }, { ...lead, flagged: true },
    { ...lead, conversationId: "another" }]).polls)).toBeNull();
});

it("keeps list names and distinct supporters with the same visible pub card and group", () => {
  const card = { venueId: "venue-114", name: "The Angel", area: "Islington", priceGbp: null, mapUrl: "/map" } as const;
  const saved: MessageDTO = {
    id: "a", conversationId: "group", senderHandle: "ken", createdAt: "2026-12-01", read: true, flagged: false,
    body: listCaption("  Summer  ideas  "), attachment: { kind: "venue", venueId: card.venueId, card },
  };
  const rows: MessageDTO[] = [saved,
    { ...saved, id: "b", body: listCaption("SUMMER ideas"), senderHandle: "jo" },
    { ...saved, id: "c", body: listCaption("Other group"), conversationId: "other" },
    { ...saved, id: "d", body: listCaption("Old"), unsent: true },
    { ...saved, id: "e", body: listCaption("Text"), attachment: undefined },
    { ...saved, id: "f", body: listCaption("Hidden"), flagged: true },
    { ...saved, id: "g", body: "Fancy summer ideas?", senderHandle: "sam" },
  ];
  expect(listCaption(" ")).toBe("");
  const named = (...bodies: string[]) => [...sharedLists("group", bodies.map((body, i) => ({ ...saved, id: `n${i}`, body }))).values()].map(list => list.name);
  expect(named("List · Birthday", "List · Birthday · Sunday", "List · Lunch·Dinner")).toEqual(["Birthday", "Birthday · Sunday", "Lunch·Dinner"]);
  const noted = (note: string, caption: string) => composedBody(note, { kind: "venue", venue: { id: "v", name: "V", area: "" }, caption });
  const marked = noted("Bring cash · and a coat", listCaption("Birthday · Sunday"));
  expect(named("List · Birthday", marked)).toEqual(["Birthday", "Birthday · Sunday"]);
  expect(listCaption("Birthday\u2063")).toBe(listCaption("Birthday"));
  expect(noted("<", "List · Birthday")).toBe("List · Birthday");
  const lists = sharedLists("group", rows);
  expect([...lists.keys()]).toEqual(["summer ideas"]);
  expect(lists.get("summer ideas")?.name).toBe("Summer ideas");
  expect(groupPicks("group", lists.get("summer ideas")!.messages).places[0]?.people.size).toBe(2);
  expect(groupPicks("group", rows).places[0]?.people.size).toBe(3);
});
