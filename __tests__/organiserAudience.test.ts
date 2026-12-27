import { expect, it } from "vitest";
import { albumRights, audiencePreview, deliveryPreview, eventTotals, guestPreview } from "@/lib/organiserAudience";

const guest = { role: "member", state: "active" } as const;
const owner = { role: "owner", state: "active" } as const;
const removed = { ...guest, state: "removed" } as const;
const replies = { counts: { going: 1, maybe: 0 }, guests: [{ displayName: "Sam", status: "going" as const, id: "private" }] };

it("keeps names and activity off previews even when members may see them", () => {
  const policy = { names: true, count: true, activity: false };
  expect(guestPreview(replies, policy, guest, "preview")).toEqual({});
  expect(guestPreview(replies, policy, removed, "event")).toEqual({});
  expect(guestPreview(replies, { ...policy, names: false }, guest, "event")).toEqual({ counts: replies.counts });
  expect(guestPreview(replies, policy, guest, "event").names).toEqual(["Sam"]);
  expect(guestPreview(replies, policy, guest, "calendar")).toEqual({});
});

it("checks current revision and permission before each reminder", () => {
  const job = { eventId: "quiz", revision: 2, channel: "push" as const, when: 60 };
  const member = { id: "a", state: "active" as const, reply: "going" as const, channels: ["push" as const] };
  const event = { id: "quiz", revision: 2, cancelled: false, start: 100 };
  expect(deliveryPreview(job, event, [member, member], 65)).toEqual(["a"]);
  expect(deliveryPreview({ ...job, revision: 1 }, event, [member], 65)).toEqual([]);
  expect(deliveryPreview(job, event, [{ ...member, reply: "declined" }], 65)).toEqual([]);
  expect(deliveryPreview(job, event, [member, { ...member, state: "left" }], 65)).toEqual([]);
  expect(deliveryPreview(job, event, [{ ...member, channels: [] }, member], 65)).toEqual([]);
  expect(deliveryPreview(job, { ...event, cancelled: true }, [member], 65)).toEqual([]);
  expect(deliveryPreview({ ...job, channel: "email" }, event, [member], 65)).toEqual([]);
});

it("withdraws an album item from member and public views", () => {
  const item = { state: "approved" as const, contributed: true, publicConsent: true, withdrawn: false };
  expect(albumRights(guest, true, item)).toEqual({ add: true, view: true, publish: false });
  expect(albumRights(owner, true, item).publish).toBe(true);
  expect(albumRights(owner, true, { ...item, withdrawn: true }).view).toBe(false);
  expect(albumRights(removed, true, item)).toEqual({ add: false, view: false, publish: false });
});

it("deduplicates a mailing preview without restoring an unsubscribe", () => {
  const row = { address: "a@example.org", name: "=1+2", permission: "subscribed" as const, source: "club form" };
  expect(audiencePreview(guest, [row])).toBeNull();
  const out = audiencePreview(owner, [row, row])!;
  expect(out.count).toBe(1);
  expect(out.csv).toContain("'=1+2");
  expect(audiencePreview(owner, [{ ...row, address: "A@example.org", permission: "withdrawn" }, row])?.count).toBe(0);
});

it("counts guests once and leaves absent measurements unknown", () => {
  const record = { guestId: "a", revision: 1, reply: "maybe" as const, seats: 0, attendance: null };
  const latest = { ...record, revision: 2, reply: "going" as const, seats: 2, attendance: "attended" as const };
  expect(eventTotals(owner, null, [latest, record], null)).toEqual({
    views: null, replies: 1, confirmedSeats: 2, arrivals: 1, returns: null,
  });
  expect(eventTotals(guest, 12, [latest], null)).toBeNull();
});
