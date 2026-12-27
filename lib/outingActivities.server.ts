import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { contributionTotal, suggestedShares } from "@/lib/eventContributions";
import { feedbackSummary, formTables, reviewOffer } from "@/lib/hostedGroupPreview";
import { albumRights, audiencePreview } from "@/lib/organiserAudience";

const key = z.string().min(1).max(80);
const request = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("optIn"), interests: z.array(key).max(5), excluded: z.array(key).max(20),
    accessibilityRequired: z.boolean(), zeroProof: z.boolean(), weatherShelterRequired: z.boolean() }),
  z.strictObject({ type: z.enum(["optOut", "withdrawFeedback", "withdrawContribution"]) }),
  z.strictObject({ type: z.literal("offer"), candidates: z.array(key).min(2).max(6) }),
  z.strictObject({ type: z.enum(["accept", "decline"]), id: z.uuid() }),
  z.strictObject({ type: z.literal("feedback"), theme: z.enum(["group", "place", "timing"]), consented: z.literal(true) }),
  z.strictObject({ type: z.literal("reportPayment"), amountPence: z.number().int().positive().max(1_000_000) }),
  z.strictObject({ type: z.literal("confirmPayment"), id: key, amountPence: z.number().int().positive() }),
  z.strictObject({ type: z.literal("photo"), jpeg: z.string().max(180000).startsWith("data:image/jpeg;base64,"), share: z.boolean() }),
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
  const payments = new Map<string, Parameters<typeof contributionTotal>[1][number]>();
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

  function change(actor: string, owner: string, active: boolean, members: Guest[], now: number, end: number, input: unknown) {
    const parsed = request.safeParse(input);
    if (!parsed.success || !active) return null;
    const a = parsed.data;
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
      case "reportPayment":
        if (!targetPence || owner === actor || payments.get(actor)?.state === "confirmed") return null;
        payments.set(actor, { id: actor, eventId, state: "reported", amountPence: a.amountPence });
        break;
      case "withdrawContribution":
        if (payments.get(actor)?.state === "confirmed") return null;
        payments.delete(actor);
        break;
      case "confirmPayment": {
        const existing = payments.get(a.id);
        if (actor !== owner || !existing || existing.amountPence !== a.amountPence) return null;
        payments.set(a.id, { ...existing, state: "confirmed" });
        break;
      }
      default: return mediaAndContacts(actor, owner, a);
    }
    return "updated";
  }

  function mediaAndContacts(actor: string, owner: string, a: z.infer<typeof request>) {
    switch (a.type) {
      case "album":
        if (actor !== owner) return null;
        albumEnabled = a.enabled;
        if (!albumEnabled) album.clear();
        break;
      case "photo":
        if (!albumEnabled || album.size >= 8) return null;
        album.set(randomUUID(), { by: actor, jpeg: a.jpeg, share: a.share, published: false });
        break;
      case "unshare": {
        const photo = album.get(a.id);
        if (!photo || photo.by !== actor) return null;
        photo.share = false;
        photo.published = false;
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
        if (actor !== owner && album.get(a.id)?.by !== actor) return null;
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

  function view(actor: string, owner: string, active: boolean, members: Guest[], now: number, end: number) {
    const host = actor === owner;
    const photos = [...album].flatMap(([id, photo]) => active || photo.published
      ? [{ id, jpeg: photo.jpeg, remove: active && (host || photo.by === actor),
        unshare: active && photo.by === actor && photo.share, publish: host && photo.share && !photo.published }] : []);
    const current = reviews.get(actor);
    const expired = [...reviews.values()].some((r) => r.kind === "offered" && r.until <= now);
    if (expired) invalidate();
    const together = group.includes(actor) && group.every((id) => reviews.get(id)?.kind === "accepted");
    return {
      photos, albumEnabled, member: active ? {
        optedIn: apps.has(actor), review: expired || !current ? null : current,
        together: together ? members.filter((m) => m.id !== actor && group.includes(m.id)).flatMap((m) => m.name ?? []) : [],
        feedback: feedback.get(actor)?.theme, voluntary: targetPence > 0 ? {
          targetPence, totals: contributionTotal(target, [...payments.values()]), mine: payments.get(actor)?.amountPence,
          confirmed: payments.get(actor)?.state === "confirmed",
          suggestion: suggestedShares(target, [...payments.keys()]).find((s) => s.id === actor)?.pence,
        } : null,
      } : null,
      host: host ? {
        candidates: group.length ? [] : suggestion(members), offered: group.length, facilities,
        feedback: now >= end ? feedbackSummary([...feedback.values()]) : null,
        payments: [...payments.values()].filter((p) => p.state === "reported"), preview, contacts,
      } : null,
    };
  }
  function saved(id: string) {
    return { choice: apps.get(id), review: reviews.get(id), feedback: feedback.get(id) };
  }
  function restore(settings: typeof facilities, size: number, members: { id: string; activity?: ReturnType<typeof saved> }[],
    exclusions: readonly [string, string][] = []) {
    facilities = settings;
    blocks = exclusions;
    for (const { id, activity } of members) {
      if (activity?.choice) apps.set(id, activity.choice);
      if (activity?.feedback) feedback.set(id, activity.feedback);
      if (activity?.choice && activity.review) reviews.set(id, activity.review);
    }
    // Deleting an account must dissolve its group, never introduce a smaller group by accident.
    if (reviews.size !== size || blocks.some(([a, b]) => reviews.has(a) && reviews.has(b))) invalidate();
    else group = [...reviews.keys()];
  }
  return { change, view, leave, saved, restore, settings: () => ({ facilities, size: group.length }) };
}
