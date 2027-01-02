import { describe, expect, it, vi } from "vitest";
import { createOutings } from "@/lib/hostedOutings.server";

vi.mock("server-only", () => ({}));

const early = Date.parse("2027-03-15T12:00Z");
const details = {
  title: "Sunday walk", format: "walk", meetingPoint: "Main gate", start: "2027-03-21T10:00",
  finish: "", visibility: "private", fallback: "Meet inside", hideGuests: true, after: "", capacity: 4, weeks: 3,
  organiser: "Sunday club", targetPence: 501, question: "Will you bring a bike?",
} as const;

function setup() {
  let now = early;
  const store = createOutings(() => now);
  const created = store.create("owner", details, "first")!;
  const { id, invitation } = created;
  const run = (actor: string, action: Record<string, unknown>, token = invitation) =>
    store.run(actor, id, token, action);
  return { created, store, run, at: (next: number) => { now = next; } };
}

describe("host, guest and door on the same Vibes date", () => {
  it("rejects a stale group preview and binds each response to one guest and offer", () => {
    const { run, store, created, at } = setup();
    const opt = { type: "optIn", interests: [], excluded: [], accessibilityRequired: false,
      weatherShelterRequired: false, zeroProof: false };
    const act = (actor: string, input: object) => run(actor, { type: "activity", input });
    run("guest", { type: "register", names: ["Lee"], standby: false });
    run("owner", { type: "approve", id: "guest" });
    act("owner", opt);
    act("guest", opt);
    const candidates = run("owner", { type: "read" })!.activities!.host!.candidates;
    expect(candidates).toHaveLength(2);
    expect(act("owner", { type: "offer", candidates: ["someone", "guest"] })).toBeNull();
    const offer = { type: "offer", candidates };
    expect(act("owner", offer)?.activities?.host?.offered).toBe(2);
    const id = run("guest", { type: "read" })?.activities?.member?.review?.offerId;
    expect(id).toBeTruthy();
    expect(act("owner", { type: "accept", id })).toBeNull();
    act("owner", { type: "optOut" });
    act("owner", opt);
    expect(act("owner", offer)?.activities?.host?.offered).toBe(2);
    expect(act("guest", { type: "accept", id })).toBeNull();
    const fresh = run("guest", { type: "read" })?.activities?.member?.review?.offerId;
    const again = createOutings(() => early, store.snapshot());
    expect(again.run("guest", created.id, created.invitation,
      { type: "activity", input: { type: "accept", id: fresh } })?.result).toBe("accepted");
    at(early + 1800001);
    expect(run("guest", { type: "read" })?.activities?.member?.review).toBeNull();
  });

  it("only posts the scheduled reminder to confirmed, still subscribed parties on this revision", () => {
    const { run, at, created, store } = setup();
    for (const id of ["one", "two", "three"]) {
      run(id, { type: "register", names: [id], standby: false });
      run("owner", { type: "approve", id });
      run(id, { type: "follow" });
    }
    const schedule = { type: "schedule", minutes: 60, revision: 0 };
    expect(run("one", schedule)).toBeNull();
    expect(run("owner", schedule)?.roster?.eligible).toBe(3);
    run("two", { type: "unfollow" });
    run("three", { type: "withdraw" });
    expect(run("one", { type: "read" })!.reminded).toBe(false);
    const due = Date.parse(created.date.start) - 3600000;
    const restored = createOutings(() => due, JSON.parse(JSON.stringify(store.snapshot())));
    const read = (id: string) => restored.run(id, created.id, created.invitation, { type: "read" })!;
    expect(read("one").reminded).toBe(true);
    expect(read("two").reminded).toBe(false);
    expect(read("three").reminded).toBe(false);
    expect(read("owner").roster?.parties.filter(p => p.reminded)).toHaveLength(1);
    run("owner", { type: "edit", edit: { ...details, start: "2027-03-22T12:00" }, revision: 0 });
    expect(run("owner", schedule)).toBeNull();
    expect(run("owner", { ...schedule, revision: 1 })?.roster?.scheduled).toBeTruthy();
    run("owner", { type: "unschedule", revision: 1 });
    at(Date.parse("2027-03-22T11:30Z"));
    expect(run("one", { type: "read" })!.reminded).toBe(false);
  });
  it("restores the guest, scoped staff role, entry code and private choices after a restart", () => {
    const { run, store, created } = setup();
    run("guest", { type: "register", names: ["Sam"], answer: true, standby: false });
    run("owner", { type: "approve", id: "guest" });
    run("owner", { type: "staff", id: "guest", enabled: true });
    run("guest", { type: "activity", input: { type: "optIn", interests: ["Walks"], excluded: [],
      accessibilityRequired: true, weatherShelterRequired: false, zeroProof: true } });
    const code = run("guest", { type: "read" })!.me!.codes[0]!;
    const restored = createOutings(() => early, JSON.parse(JSON.stringify(store.snapshot())));
    const read = (id: string) => restored.run(id, created.id, created.invitation, { type: "read" })!;
    expect(read("guest")).toMatchObject({ scan: true, me: { codes: [code] }, activities: { member: { optedIn: true } } });
    expect(read("outsider")).toMatchObject({ scan: false, roster: null, me: null, details: null });
    expect(JSON.stringify(read("owner"))).not.toContain("accessibilityRequired");
  });

  it("keeps a table request separate from a booking and hides the meeting after venue cancellation", () => {
    const { store, at } = setup();
    const party = { ...details, weeks: 1, capacity: 8, table: true, format: "dinner" };
    const { id, invitation } = store.create("owner", party, "dinner")!;
    const run = (actor: string, input: unknown) => store.run(actor, id, invitation, input);
    const request = { type: "table", command: { type: "request" } };
    const hold = { type: "table", command: { type: "hold", areaId: "snug", partySize: 8, revision: 0 } };
    const accept = { type: "table", command: { type: "accepted", revision: 1 } };
    expect(run("guest", request)).toBeNull();
    expect(run("owner", request)?.table?.status).toBe("sent");
    expect(run("owner", request)?.table?.revision).toBe(0);
    expect(run("owner", hold)?.table?.status).toBe("held");
    expect(run("owner", hold)).toBeNull();
    expect(run("guest", accept)).toBeNull();
    expect(run("guest", { type: "register", names: ["Sam"], standby: false })?.me).toBeNull();
    expect(run("owner", accept)?.table?.status).toBe("accepted");
    expect(run("guest", { type: "register", names: ["Sam"], standby: false })?.me?.status).toBe("pending");
    run("owner", { type: "approve", id: "guest" });
    const read = () => run("guest", { type: "read" })!;
    expect(read().details).toBeNull();
    expect(read().reveal?.status).toBe("scheduled");
    at(Date.parse("2027-03-21T09:15Z"));
    expect(read().details?.meetingPoint).toBe("Main gate");
    run("owner", { type: "table", command: { type: "cancelled", revision: 2 } });
    expect(read().details).toBeNull();
    expect(read().me?.codes).toHaveLength(0);
    expect(read().reveal?.status).toBe("unavailable");
  });

  it("limits each album to eight and clears invitation consent before widening a date's audience", () => {
    const { run, store, created } = setup();
    const act = (input: object) => run("owner", { type: "activity", input });
    const add = { type: "photo", jpeg: "data:image/jpeg;base64,abcd", audience: "private" };
    expect(act(add)).toBeNull();
    act({ type: "album", enabled: true });
    for (let i = 0; i < 8; i++) expect(act(add)?.activities?.photos).toHaveLength(i + 1);
    expect(act(add)).toBeNull();
    const id = run("owner", { type: "read" })!.activities!.photos[0]!.id;
    const publish = { type: "publish", id };
    expect(act(publish)).not.toBeNull();
    const records = store.snapshot();
    expect(JSON.stringify(records)).not.toContain("base64");
    const restored = createOutings(() => early, records);
    const second = records[1]!.info;
    expect(restored.run("owner", second.date.id, "", { type: "activity", input: { type: "removePhoto", id } })).toBeNull();
    expect(restored.run("visitor", created.id, created.invitation, { type: "read" })?.activities?.photos).toHaveLength(1);
    const edit = { ...details, visibility: "public" };
    expect(restored.run("owner", created.id, "", { type: "edit", revision: 0, edit })?.date.visibility).toBe("public");
    expect(restored.run("visitor", created.id, "", { type: "read" })?.activities?.photos).toEqual([]);
    expect(restored.run("owner", created.id, "", { type: "activity", input: publish })).toBeNull();
    const remove = { type: "activity", input: { type: "removePhoto", id } };
    expect(restored.run("owner", created.id, "", remove)).not.toBeNull();
    expect(restored.run("owner", created.id, "", { type: "activity", input: add })).toBeNull();
  });

  it("removes old door permissions, reminders, photos and choices when an approved party grows", () => {
    const { run } = setup();
    const register = { type: "register", names: ["Lee"], standby: false };
    run("guest", register);
    run("owner", { type: "approve", id: "guest" });
    run("owner", { type: "staff", id: "guest", enabled: true });
    run("guest", { type: "follow" });
    const add = { type: "activity", input: { type: "photo", jpeg: "data:image/jpeg;base64,abcd", audience: "private" } };
    const enable = { type: "activity", input: { type: "album", enabled: true } };
    expect(run("guest", add)).toBeNull();
    expect(run("guest", enable)).toBeNull();
    run("owner", enable);
    const photo = run("guest", add)!.activities!.photos[0]!;
    expect(run("outsider", { type: "read" })!.activities?.photos).toHaveLength(0);
    run("owner", { type: "activity", input: { type: "publish", id: photo.id } });
    expect(run("outsider", { type: "read" })!.activities?.photos).toHaveLength(1);
    run("guest", { type: "activity", input: { type: "unshare", id: photo.id } });
    expect(run("outsider", { type: "read" })!.activities?.photos).toHaveLength(0);
    expect(run("owner", { type: "read" })!.activities?.photos).toHaveLength(1);
    const changed = run("guest", { ...register, names: ["Lee", "Sam"] })!;
    expect(changed.me?.status).toBe("pending");
    expect(changed.scan).toBe(false);
    expect(changed.reminder).toBe(false);
    expect(run("owner", { type: "read" })?.activities?.photos).toHaveLength(0);
  });
  it("updates a subscriber's one date, then revokes only that subscriber's feed", () => {
    const { store, run, created } = setup();
    const { club } = created;
    const edit = { ...details, visibility: "public" };
    run("owner", { type: "edit", edit, revision: 0 });
    const key = store.subscribe("Lee", club, true)!.subscription!;
    const other = store.subscribe("Sam", club, true)!.subscription!;
    expect(other).not.toEqual(key);
    expect(store.home("visitor", club).subscription).toBeNull();
    expect(store.subscribe("Lee", club, true)?.subscription).toBe(key);
    run("owner", { type: "edit", edit: { ...edit, start: "2027-03-21T12:30" }, revision: 1 });
    const feed = store.calendar(club, key)!;
    expect(feed.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    expect(feed).toContain("DTSTART:20270321T123000Z");
    expect(feed).not.toContain(details.meetingPoint);
    store.subscribe("Lee", club, false);
    expect(store.calendar(club, key)).toBeNull();
    run("owner", { type: "cancel" });
    expect(store.calendar(club, other)).toContain("STATUS:CANCELLED");
  });

  it("accepts only active registration links and limits responses to the guest's own reply", () => {
    const { store, run, created } = setup();
    const edit = { ...details, visibility: "public" };
    run("owner", { type: "edit", edit, revision: 0 });
    const key = run("owner", { type: "registration", enabled: true })!.integration!.key;
    const submit = { type: "register", names: ["Lee"], standby: false, revision: 0 };
    const register = () => store.registration("guest", created.id, key, submit);
    expect(register()?.me?.status).toBe("pending");
    expect(register()?.me?.status).toBe("pending");
    expect(store.registration("guest", created.id, key, { ...submit, names: ["Changed"] })).toBeNull();
    expect(run("guest", { type: "read" })?.names).toEqual(["Lee"]);
    const pending = run("owner", { type: "read" })!.integration!.delivery!;
    expect(run("owner", { type: "acknowledge", reference: pending.reference, revision: pending.revision })?.integration?.delivery).toBeNull();
    expect(run("owner", { type: "approve", id: "guest" })?.integration?.delivery?.status).toBe("confirmed");
    const accepted = store.registration("guest", created.id, key, { type: "read" })!;
    expect(accepted.me?.status).toBe("confirmed");
    expect(accepted.me?.codes).toEqual([]);
    expect(accepted.details).toBeNull();
    expect(accepted.roster).toBeNull();
    expect(run("guest", { type: "read" })?.details?.meetingPoint).toBe("Main gate");
    run("guest", { type: "withdraw" });
    const saved = createOutings(() => early, store.snapshot());
    expect(saved.run("owner", created.id, "", { type: "read" })?.integration?.delivery?.status).toBe("cancelled");
    run("owner", { type: "registration", enabled: false });
    expect(register()).toBeNull();
    expect(run("owner", { type: "read" })?.roster?.totals.confirmed).toBe(1);
  });
  it("rotates a private invitation without granting attendance or leaking the calendar", () => {
    const { store, created, run } = setup();
    expect(store.create("owner", details, "first")?.id).toBe(created.id);
    expect(store.home("owner").mine).toHaveLength(3);
    expect(store.home("stranger").publicDates).toEqual([]);
    expect(run("stranger", { type: "read" }, "")).toBeNull();
    const guest = run("guest", { type: "register", names: ["Lee", "Sam"], standby: false, answer: true })!;
    expect(guest.me?.status).toBe("pending");
    expect(guest.roster).toBeNull();
    expect(run("guest", { type: "approve", id: "guest" })).toBeNull();
    expect(run("owner", { type: "approve", id: "guest" })?.roster?.totals.confirmed).toBe(3);
    expect(run("guest", { type: "read" })?.me?.codes).toHaveLength(2);
    expect(JSON.stringify(run("visitor", { type: "read" }))).not.toMatch(/Lee|Sam|Main gate/);
    const rotated = run("owner", { type: "rotate" })!;
    expect(rotated.invitation).not.toBe(created.invitation);
    expect(run("visitor", { type: "read" })).toBeNull();
    expect(run("guest", { type: "read" })).toBeNull();
    expect(run("guest", { type: "read" }, rotated.invitation)?.me?.status).toBe("confirmed");
  });

  it("moves one date, keeps the same link, separates replies and removes revoked public dates", () => {
    const { created, store, run } = setup();
    const [first, second, third] = store.home("owner").mine;
    expect(first?.start).toBe("2027-03-21T10:00:00.000Z");
    expect(second?.start).toBe("2027-03-28T09:00:00.000Z");
    expect(third?.start).toBe("2027-04-04T09:00:00.000Z");
    const edit = { ...details, visibility: "public", start: "2027-03-21T10:45", after: "The Lamb" };
    const moved = run("owner", { type: "edit", edit, revision: 0 })!;
    expect(moved.id).toBe(created.id);
    expect(moved.invitation).toBe(created.invitation);
    expect(run("owner", { type: "edit", edit, revision: 0 })).toBeNull();
    expect(store.calendar(moved.club)).toContain("DTSTART:20270321T104500Z");
    expect(store.home("visitor").publicDates.map((d) => d.id)).toEqual([created.id]);
    run("owner", { type: "cancel" });
    expect(run("guest", { type: "read" })?.date.cancelled).toBe(true);
    expect(store.calendar(moved.club)).toContain("STATUS:CANCELLED");
    expect(store.home("visitor").publicDates).toHaveLength(0);
    expect(store.home("owner").mine.filter((d) => !d.cancelled)).toHaveLength(2);
  });

  it("uses independent operator rights and never counts the same person twice", () => {
    const { run, at } = setup();
    for (const actor of ["door", "guest"]) {
      run(actor, { type: "register", names: [actor], standby: false });
      run("owner", { type: "approve", id: actor });
    }
    const code = run("guest", { type: "read" })!.me!.codes[0]!;
    at(Date.parse("2027-03-21T10:00Z"));
    const scan = { type: "scan", code, start: "2027-03-21T10:00:00.000Z" };
    expect(run("door", scan)).toBeNull();
    run("owner", { type: "staff", id: "door", enabled: true });
    expect(run("door", scan)?.result).toBe("attended");
    run("guest", { type: "register", names: ["Someone else"], standby: false });
    expect(run("guest", { type: "read" })?.names).toEqual(["guest"]);
    expect(run("owner", scan)?.result).toBe("used");
    run("owner", { type: "staff", id: "door", enabled: false });
    expect(run("door", scan)).toBeNull();
    expect(run("owner", { type: "read" })?.roster?.totals.arrived).toBe(1);
  });
});

it("finds the next public date by interest and keeps unrelated hosts and private meetings apart", async () => {
  const { publicGroups } = await import("@/lib/publicGroups");
  const { store } = setup();
  const one = store.create("one", { ...details, visibility: "public" }, "one")!;
  store.create("two", { ...details, visibility: "public" }, "two");
  const home = store.home("visitor");
  const publicDate = home.publicDates.find(date => date.id === one.id)!;
  const groups = publicGroups([
    { ...publicDate, id: "cancelled", cancelled: true },
    { ...publicDate, id: "hidden", visibility: "private" },
    { ...publicDate, id: "last", start: "2024-01-01T12:00Z" },
    ...home.publicDates.toReversed(),
  ], "  sunday WALK ", early);
  expect(groups).toHaveLength(2);
  expect(groups.find(group => group.next.id === one.id)?.later).toHaveLength(2);
  expect(publicGroups(home.publicDates, "concert", early)).toEqual([]);
  expect(publicGroups(home.publicDates, "walk", early)).toHaveLength(2);
});
