import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { changeContribution, contributionTotal, suggestedShares, type PotEntry } from "@/lib/eventContributions";
import { feedbackSummary, formTables, reviewOffer } from "@/lib/hostedGroupPreview";
import { OUTING_ALBUM_LIMIT, OUTING_JPEG_URL_LIMIT, OUTING_PHOTO_AUDIENCES } from "@/lib/outingPhotoLimits";
import { albumRights, audiencePreview } from "@/lib/organiserAudience";

const key = z.string().min(1).max(80);
const request = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("optIn"), interests: z.array(key).max(5), excluded: z.array(key).max(20),
    accessibilityRequired: z.boolean(), zeroProof: z.boolean(), weatherShelterRequired: z.boolean() }),
  z.strictObject({ type: z.enum(["optOut", "withdrawFeedback"]) }),
  z.strictObject({ type: z.literal("offer"), candidates: z.array(key).min(2).max(6) }),
  z.strictObject({ type: z.enum(["accept", "decline"]), id: z.uuid() }),
  z.strictObject({ type: z.literal("feedback"), theme: z.enum(["group", "place", "timing"]), consented: z.literal(true) }),
  z.strictObject({ type: z.literal("volunteer") }),
  z.strictObject({ type: z.literal("reportPayment"), amountPence: z.number().int().positive().max(1_000_000) }),
  z.strictObject({ type: z.literal("withdrawContribution"), id: z.uuid() }),
  z.strictObject({ type: z.literal("confirmPayment"), id: z.uuid(), amountPence: z.number().int().positive().max(1_000_000) }),
  z.strictObject({ type: z.literal("photo"), jpeg: z.string().max(OUTING_JPEG_URL_LIMIT).startsWith("data:image/jpeg;base64,"), audience: z.enum(OUTING_PHOTO_AUDIENCES) }),
  z.strictObject({ type: z.literal("album"), enabled: z.boolean() }),
  z.strictObject({ type: z.enum(["removePhoto", "publish", "unshare"]), id: key }),
  z.strictObject({ type: z.enum(["preview", "import"]), rows: z.array(z.strictObject({
    name: z.string().max(60), address: z.string().max(254), source: z.string().max(80),
    permission: z.enum(["subscribed", "withdrawn", "unknown"]),
  })).max(100) }),
  z.strictObject({ type: z.literal("facilities"), stepFree: z.boolean(), sheltered: z.boolean(), zeroProof: z.boolean() }),
]);
type Guest = { id: string; name?: string };
type Choice = Parameters<typeof formTables>[1][number];
type Review = Parameters<typeof reviewOffer>[0];
const organiser = { state: "active", role: "owner" } as const;

export function createOutingActivities(eventId: string, targetPence: number) {
  const apps = new Map<string, Choice>();
  const reviews = new Map<string, Review & { offerId: string }>();
  const feedback = new Map<string, Parameters<typeof feedbackSummary>[0][number]>();
  const payments = new Map<string, PotEntry>();
  // Deleting a registration removes the personal report without changing the pot's anonymous balance.
  let confirmedPence = 0;
  const album = new Map<string, { by: string; jpeg: string; share: boolean; published: boolean }>();
  const target = { eventId, targetPence };
  let facilities = { stepFree: false, sheltered: false, zeroProof: false };
  let preview: ReturnType<typeof audiencePreview> = null;
  let proposed: Parameters<typeof audiencePreview>[1] | null = null;
  let albumEnabled = false;
  let contacts: ReturnType<typeof audiencePreview> = null;
  let accepted: Parameters<typeof audiencePreview>[1] = [];
  let group: string[] = [];
  let blocks: readonly [string, string][] = [];

  function invalidate() {
    group = [];
    reviews.clear();
  }

  function leave(id: string) {
    if (apps.delete(id)) invalidate();
    feedback.delete(id);
    if (payments.get(id)?.state !== "confirmed") payments.delete(id);
    for (const [key, photo] of album) if (photo.by === id) album.delete(key);
  }
  function suggestion(members: Guest[]) {
    return formTables([{ id: eventId, seats: Math.min(6, members.length), ...facilities }],
      members.flatMap(({ id }) => {
        const application = apps.get(id);
        if (!application) return [];
        const excluded = blocks.flatMap(([a, b]) => a === id ? [b] : b === id ? [a] : []);
        return [{ ...application, excluded: [...application.excluded, ...excluded] }];
      })).tables[0]?.members ?? [];
  }

  function change(actor: string, owner: string, active: boolean, members: Guest[], now: number, end: number, visibility: "private" | "public", input: unknown) {
    const parsed = request.safeParse(input);
    if (!parsed.success || !active) return null;
    const a = parsed.data;
    if (a.type === "photo" && a.audience !== "group" && a.audience !== visibility) return null;
    switch (a.type) {
      case "optIn":
        if (now >= end) return null;
        if (group.includes(actor)) invalidate();
        apps.set(actor, { id: actor, sessions: [eventId], consented: true, interests: a.interests, excluded: a.excluded,
          accessibilityRequired: a.accessibilityRequired, zeroProof: a.zeroProof, weatherShelterRequired: a.weatherShelterRequired });
        break;
      case "optOut":
        if (apps.delete(actor) && group.includes(actor)) invalidate();
        break;
      case "facilities":
        if (actor !== owner) return null;
        facilities = { stepFree: a.stepFree, sheltered: a.sheltered, zeroProof: a.zeroProof };
        invalidate();
        break;
      case "offer": {
        if (actor !== owner || now >= end || group.length) return null;
        const next = suggestion(members);
        if (next.length !== a.candidates.length || next.some((id, index) => id !== a.candidates[index])) return null;
        group = next;
        for (const id of group) reviews.set(id, {
          ...reviewOffer({ kind: "review" }, { type: "offer", until: Math.min(end, now + 1800000) }, now, true),
          offerId: randomUUID(),
        });
        break;
      }
      case "accept":
      case "decline": {
        const current = reviews.get(actor);
        if (!current || current.kind !== "offered" || current.offerId !== a.id) return null;
        const next = reviewOffer(current, { type: a.type }, now, apps.has(actor));
        reviews.set(actor, { ...next, offerId: current.offerId });
        if (next.kind !== "accepted") { apps.delete(actor); invalidate(); }
        return next.kind;
      }
      case "feedback":
        if (now < end) return null;
        feedback.set(actor, { id: actor, consented: a.consented, theme: a.theme });
        break;
      case "withdrawFeedback": feedback.delete(actor); break;
      default: return groupResources(actor, owner, a);
    }
    return "updated";
  }

  function groupResources(actor: string, owner: string, a: z.infer<typeof request>) {
    switch (a.type) {
      case "volunteer":
      case "reportPayment":
      case "withdrawContribution":
      case "confirmPayment": {
        if (!targetPence || (actor === owner) !== (a.type === "confirmPayment")) return null;
        const member = a.type === "confirmPayment" ? [...payments].find(([, report]) => report.id === a.id)?.[0] : actor;
        if (!member) return null;
        const current = payments.get(member);
        const next = changeContribution(current, a, randomUUID());
        if (next === null) return null;
        if (next?.state === "confirmed" && current?.state === "reported") {
          const totals = contributionTotal(target, [{ ...next, eventId, state: "confirmed" }], confirmedPence);
          if (!totals) return null;
          confirmedPence = totals.confirmedPence;
        }
        if (next) payments.set(member, next);
        else payments.delete(member);
        return "updated";
      }
      default: return mediaAndContacts(actor, owner, a);
    }
  }

  function mediaAndContacts(actor: string, owner: string, a: z.infer<typeof request>) {
    switch (a.type) {
      case "album":
        if (actor !== owner) return null;
        albumEnabled = a.enabled;
        if (!albumEnabled) album.clear();
        break;
      case "photo":
        if (!albumEnabled || album.size >= OUTING_ALBUM_LIMIT) return null;
        album.set(randomUUID(), { by: actor, jpeg: a.jpeg, share: a.audience !== "group", published: false });
        break;
      case "unshare": {
        const photo = album.get(a.id);
        if (!photo || photo.by !== actor) return null;
        withdrawSharing(photo);
        break;
      }
      case "publish": {
        const photo = album.get(a.id);
        if (!photo || actor !== owner || !albumRights(organiser, true, {
          state: "approved", contributed: true, publicConsent: photo.share, withdrawn: false,
        }).publish) return null;
        photo.published = true;
        break;
      }
      case "removePhoto":
        if (!album.has(a.id) || (actor !== owner && album.get(a.id)?.by !== actor)) return null;
        album.delete(a.id);
        break;
      case "preview":
      case "import": {
        if (actor !== owner || a.rows.length + accepted.length > 500) return null;
        const rows = [...accepted, ...a.rows];
        const next = audiencePreview(organiser, rows);
        if (a.type === "preview") { preview = next; proposed = rows; }
        else {
          if (!next || preview?.csv !== next.csv || JSON.stringify(rows) !== JSON.stringify(proposed)) return null;
          accepted = rows;
          contacts = next;
          preview = null;
          proposed = null;
        }
        break;
      }
      default: return null;
    }
    return "updated";
  }

  function withdrawSharing(photo: { share: boolean; published: boolean }) {
    photo.share = false;
    photo.published = false;
  }
  function view(actor: string, owner: string, active: boolean, members: Guest[], now: number, end: number) {
    const host = actor === owner;
    const photos = [...album].flatMap(([id, photo]) => active || photo.published
      ? [{ id, jpeg: photo.jpeg, published: photo.published, remove: active && (host || photo.by === actor),
        unshare: active && photo.by === actor && photo.share, publish: host && photo.share && !photo.published }] : []);
    const current = reviews.get(actor);
    const expired = [...reviews.values()].some((r) => r.kind === "offered" && r.until <= now);
    if (expired) invalidate();
    const together = group.includes(actor) && group.every((id) => reviews.get(id)?.kind === "accepted");
    const totals = contributionTotal(target, [], confirmedPence);
    const volunteers = members.map(m => m.id).filter(id => payments.has(id) && payments.get(id)?.state !== "confirmed");
    const shares = totals ? suggestedShares({ eventId, targetPence: totals.remainingPence }, volunteers) : [];
    return {
      photos, albumEnabled, member: active ? {
        optedIn: apps.has(actor), review: expired || !current ? null : current,
        together: together ? members.filter((m) => m.id !== actor && group.includes(m.id)).flatMap((m) => m.name ?? []) : [],
        feedback: feedback.get(actor)?.theme, voluntary: totals ? {
          targetPence, totals, entry: payments.get(actor), volunteers: volunteers.length,
          suggestion: shares.find(s => s.id === actor)?.pence,
        } : null,
      } : null,
      host: host ? {
        candidates: group.length ? [] : suggestion(members), offered: group.length, facilities,
        feedback: now >= end ? feedbackSummary([...feedback.values()]) : null,
        payments: [...payments].flatMap(([member, p]) => p.state === "reported"
          ? [{ id: p.id, amountPence: p.amountPence, member }] : []), preview, contacts,
      } : null,
    };
  }
  function saved(id: string) {
    const photos = [...album].flatMap(([photoId, photo]) => photo.by === id
      ? [{ id: photoId, share: photo.share, published: photo.published }] : []);
    return { choice: apps.get(id), review: reviews.get(id), feedback: feedback.get(id), photos: photos.length ? photos : undefined };
  }
  function settings() {
    return { facilities, size: group.length, confirmedPence: confirmedPence || undefined, albumEnabled: albumEnabled || undefined };
  }
  function restore(stored: ReturnType<typeof settings>,
    members: { id: string; activity?: ReturnType<typeof saved>; contribution?: PotEntry }[],
    exclusions: readonly [string, string][] = []) {
    facilities = stored.facilities;
    confirmedPence = stored.confirmedPence ?? 0;
    albumEnabled = stored.albumEnabled ?? false;
    blocks = exclusions;
    for (const { id, activity, contribution } of members) {
      if (contribution) payments.set(id, contribution);
      if (albumEnabled) {
        for (const photo of activity?.photos ?? []) {
          album.set(photo.id, { by: id, jpeg: "", share: photo.share, published: photo.share && photo.published });
        }
      }
      if (activity?.choice) apps.set(id, activity.choice);
      if (activity?.feedback) feedback.set(id, activity.feedback);
      if (activity?.choice && activity.review) reviews.set(id, activity.review);
    }
    // Deleting an account must dissolve its group, never introduce a smaller group by accident.
    if (reviews.size !== stored.size || blocks.some(([a, b]) => reviews.has(a) && reviews.has(b))) invalidate();
    else group = [...reviews.keys()];
  }
  return { change, view, leave, saved, restore, settings, contribution: (id: string) => payments.get(id),
    withdrawSharing: () => album.forEach(withdrawSharing) };
}
