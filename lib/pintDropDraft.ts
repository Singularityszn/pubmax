import { isPintDropRating, type PintDropRating } from "@/lib/pintDropRating";
import { PINT_DROP_SIGN_IN_HANDOFF_KEY } from "@/lib/pintDropSignInKeys";
import type { PintDropServing } from "@/lib/pintDropServing";
import {
  cleanDrinkMeasure,
  cleanDrinkMeasureLabel,
  DEFAULT_DRINK_MEASURE,
  statedDrinkMeasure,
  type DrinkMeasure,
} from "@/lib/drinkMeasure";
import { noteTypedWork } from "@/lib/tabNotes";
import { VIBE_TAGS, cleanVisibility, type VibeTag, type Visibility } from "@/lib/pintDropShared";

export type PintDropDraftForm = {
  price: string;
  drink: string;
  /**
   * The SERVING the drafted price is about (battle test D04). A draft that
   * dropped this would resurrect a half as a pint on the next mount, which
   * is the same defect wearing a different door.
   */
  measure: DrinkMeasure;
  measureLabel: string;
  note: string;
  era: string;
  withWho: string;
};

export type PintDropDraft = {
  form: PintDropDraftForm;
  rating?: PintDropRating;
  visibility: Visibility;
  vibeTags: VibeTag[];
  updatedAt: string;
  /** The unconfirmed post that these details went out as. An edit makes a draft without it. */
  failedRequestId?: string;
  /** What that post carried and this draft cannot: photos and spoken words are never stored. */
  leftOut?: ("photo" | "note")[];
};
export type PintDropContent = Pick<PintDropDraft, "form" | "visibility" | "vibeTags"> & { rating?: number | null };
type PintDropDraftV2 = PintDropDraft & { version: 2 };

const DRAFT_KEY_PREFIX = "pubmax_pint_drop_draft:";
const MAX_FIELD_LENGTH = 500;
const MAX_VIBE_TAGS = 4;
const VIBE_TAG_SET: ReadonlySet<string> = new Set(VIBE_TAGS);

const EMPTY_FORM: PintDropDraftForm = {
  price: "",
  drink: "",
  measure: DEFAULT_DRINK_MEASURE,
  measureLabel: "",
  note: "",
  era: "",
  withWho: "",
};

function cleanField(value: unknown): string {
  return typeof value === "string" ? value.slice(0, MAX_FIELD_LENGTH) : "";
}

function cleanVibeTags(value: unknown): VibeTag[] {
  if (!Array.isArray(value)) return [];
  const out: VibeTag[] = [];
  for (const tag of value) {
    if (typeof tag !== "string" || !VIBE_TAG_SET.has(tag) || out.includes(tag as VibeTag)) {
      continue;
    }
    out.push(tag as VibeTag);
    if (out.length >= MAX_VIBE_TAGS) break;
  }
  return out;
}

function cleanUpdatedAt(value: unknown): string {
  if (typeof value !== "string") return new Date(0).toISOString();
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? new Date(0).toISOString() : parsed.toISOString();
}

/** The rating, visibility and tags are those of `stored`, or of a composer that was only opened. */
export function pintDropExtrasUnchanged(draft: PintDropDraft, stored: PintDropDraft | null): boolean {
  return draft.rating === stored?.rating
    && draft.visibility === (stored?.visibility ?? "public")
    && draft.vibeTags.join() === (stored?.vibeTags.join() ?? "");
}

function emptyPintDropDraftForm(): PintDropDraftForm {
  return { ...EMPTY_FORM };
}

/**
 * #1462 — what a venue's price field holds when the composer opens, given the
 * draft (if any) that venue has saved and the figure the log intent arrived
 * carrying. THE ONE RULE, in three parts. A saved draft is the drinker's own
 * unfinished work, so a price already in it always wins. A draft with no price
 * still takes the seed, because a half-typed note is not a decision about the
 * figure. And the seed is only ever a starting VALUE: nothing here submits, and
 * the field the reader lands on is theirs to change.
 *
 * It lives here, beside the draft shape, because the composer's own hydration
 * is where a venue's fields are decided; a seed written from anywhere else is
 * blanked by the `resetComposer()` that runs on that venue's mount.
 */
export function seededPintDropDraftForm(
  draftForm: PintDropDraftForm | null,
  priceSeed: string | null,
  servingSeed: PintDropServing | null = null,
): PintDropDraftForm | null {
  if (!draftForm) {
    if (!priceSeed && !servingSeed) return null;
    return { ...emptyPintDropDraftForm(), price: priceSeed ?? "", ...servingSeed };
  }
  if (draftForm.price || !priceSeed) return draftForm;
  return { ...draftForm, price: priceSeed };
}

function pintDropDraftStorageKey(venueId: string): string {
  return `${DRAFT_KEY_PREFIX}${encodeURIComponent(venueId)}`;
}

export function normalisePintDropDraft(value: unknown): PintDropDraft | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as {
    version?: unknown;
    form?: Partial<Record<keyof PintDropDraftForm, unknown>>;
    rating?: unknown;
    visibility?: unknown;
    vibeTags?: unknown;
    updatedAt?: unknown;
    failedRequestId?: unknown;
    leftOut?: unknown;
  };
  const form = raw.form ?? {};
  return {
    form: {
      price: cleanField(form.price),
      drink: cleanField(form.drink),
      // An unknown or absent measure collapses to `pint`, the same
      // forgiving reading the write path and the row mapper take.
      measure: cleanDrinkMeasure(form.measure),
      measureLabel: cleanDrinkMeasureLabel(form.measureLabel),
      note: raw.version === 2 ? cleanField(form.note) : "",
      era: cleanField(form.era),
      withWho: cleanField(form.withWho),
    },
    ...(isPintDropRating(raw.rating) ? { rating: raw.rating } : {}),
    visibility: cleanVisibility(raw.visibility),
    vibeTags: cleanVibeTags(raw.vibeTags),
    updatedAt: cleanUpdatedAt(raw.updatedAt),
    ...(typeof raw.failedRequestId === "string" ? { failedRequestId: raw.failedRequestId } : {}),
    ...(Array.isArray(raw.leftOut) ? { leftOut: (["photo", "note"] as const).filter((part) => (raw.leftOut as unknown[]).includes(part)) } : {}),
  };
}

export function isEmptyPintDropDraft(draft: PintDropDraft): boolean {
  return (
    draft.form.price.trim() === "" &&
    draft.form.drink.trim() === "" &&
    draft.form.note.trim() === "" &&
    draft.form.era.trim() === "" &&
    draft.form.withWho.trim() === "" &&
    !isPintDropRating(draft.rating) &&
    draft.vibeTags.length === 0 &&
    draft.visibility === "public"
  );
}

export function readPintDropDraft(
  storage: Pick<Storage, "getItem"> | null | undefined,
  venueId: string,
): PintDropDraft | null {
  if (!storage || !venueId) return null;
  try {
    const raw = storage.getItem(pintDropDraftStorageKey(venueId));
    if (!raw) return null;
    return normalisePintDropDraft(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function writePintDropDraft(
  storage: Pick<Storage, "removeItem" | "setItem"> | null | undefined,
  venueId: string,
  draft: PintDropDraft,
): void {
  if (!venueId) return;
  const key = pintDropDraftStorageKey(venueId);
  const empty = isEmptyPintDropDraft(draft);
  noteTypedWork("price", !empty);
  try {
    if (empty) return storage?.removeItem(key);
    if (!storage) return;
    storage.setItem(key, JSON.stringify({ ...draft, version: 2 } satisfies PintDropDraftV2));
    noteTypedWork("price", true, true);
  } catch {
    // Storage can be unavailable or full in private/locked-down contexts. Draft
    // persistence is a convenience; the composer must still work without it.
  }
}

/** Voice transcripts are never written; only the pre-dictation typed note is recoverable. */
export function pintDropDraftForPersistence(draft: PintDropDraft, transientVoiceNoteBaseline: string | null): PintDropDraft {
  return transientVoiceNoteBaseline === null
    ? draft
    : { ...draft, form: { ...draft.form, note: transientVoiceNoteBaseline } };
}

export function clearPintDropDraft(
  storage: Pick<Storage, "removeItem"> | null | undefined,
  venueId: string,
): void {
  noteTypedWork("price", false);
  if (!storage || !venueId) return;
  try {
    storage.removeItem(pintDropDraftStorageKey(venueId));
  } catch {
    // Same storage-failure posture as writes: fail soft.
  }
}

export function samePintDropContent(a: PintDropContent, b: PintDropContent): boolean {
  return (Object.keys(EMPTY_FORM) as (keyof PintDropDraftForm)[]).every((field) => a.form[field] === b.form[field])
    && (a.rating ?? null) === (b.rating ?? null)
    && a.visibility === b.visibility
    && a.vibeTags.join() === b.vibeTags.join();
}

/** The draft to give back if this post fails. A spoken note is never kept, so the note is the stored one. */
export function pintDropDraftToHold(
  storage: Pick<Storage, "getItem"> | null,
  venueId: string,
  typed: PintDropContent,
  requestId: string,
  hasPhoto: boolean,
): PintDropDraft {
  const note = readPintDropDraft(storage, venueId)?.form.note ?? "";
  const leftOut = [...(hasPhoto ? ["photo" as const] : []), ...(note === typed.form.note ? [] : ["note" as const])];
  return {
    form: { ...typed.form, note },
    ...(isPintDropRating(typed.rating) ? { rating: typed.rating } : {}),
    visibility: typed.visibility, vibeTags: typed.vibeTags, updatedAt: new Date().toISOString(), failedRequestId: requestId,
    ...(leftOut.length ? { leftOut } : {}),
  };
}

/** A resend takes the draft that its failure gave back, and leaves a newer one alone. */
export function takeBackPintDropDraft(storage: Storage | null, venueId: string, requestId: string): void {
  if (readPintDropDraft(storage, venueId)?.failedRequestId === requestId) clearPintDropDraft(storage, venueId);
}

/** An unconfirmed post hands its draft back, unless a different one is there. */
export function restorePintDropDraft(storage: Storage | null, venueId: string, draft: PintDropDraft): void {
  const stored = readPintDropDraft(storage, venueId);
  if (!stored || samePintDropContent(stored, draft)) writePintDropDraft(storage, venueId, draft);
}

const LAST_LOGGED_DRINK_KEY = "pubmax:last-logged-drink:v1";

/** A drink with its measure, or null. A drink alone would be taken for a pint. */
export function readLoggedDrink(value: unknown): PintDropServing | null {
  const raw = value as Partial<Record<keyof PintDropServing, unknown>> | null | undefined;
  const drink = typeof raw?.drink === "string" ? raw.drink.trim().slice(0, MAX_FIELD_LENGTH) : "";
  const measure = statedDrinkMeasure(raw?.measure);
  return drink && measure ? { drink, measure, measureLabel: measure === "other" ? cleanDrinkMeasureLabel(raw?.measureLabel) : "" } : null;
}

export function readLastLoggedDrink(storage: Pick<Storage, "getItem"> | null, accountId: string | null): PintDropServing | null {
  if (!storage || !accountId) return null;
  try {
    const saved = JSON.parse(storage.getItem(LAST_LOGGED_DRINK_KEY) ?? "null");
    return saved?.accountId === accountId ? readLoggedDrink(saved) : null;
  } catch {
    return null;
  }
}

export function writeLastLoggedDrink(storage: Pick<Storage, "setItem"> | null, accountId: string | null, serving: PintDropServing): void {
  const logged = readLoggedDrink(serving);
  if (!storage || !accountId || !logged) return;
  try {
    storage.setItem(LAST_LOGGED_DRINK_KEY, JSON.stringify({ accountId, ...logged }));
  } catch { /* Storage may be unavailable. */ }
}

export { PINT_DROP_SIGN_IN_HANDOFF_KEY, PINT_DROP_SIGN_IN_RETURN_PARAM } from "@/lib/pintDropSignInKeys";
const SIGN_IN_HANDOFF_LIFETIME = 30 * 60_000;

export function writePintDropSignInHandoff(storage: Pick<Storage, "setItem"> | null, venueId: string, draft: PintDropDraft, token: string, now = Date.now()): void {
  if (!storage || !venueId || !token) return;
  try { storage.setItem(PINT_DROP_SIGN_IN_HANDOFF_KEY, JSON.stringify({ venueId, token, draft: { ...draft, version: 2 }, savedAt: now })); } catch { /* Storage may be unavailable. */ }
}

export function takePintDropSignInHandoff(storage: Pick<Storage, "getItem" | "removeItem"> | null, venueId: string, token: string | null, now = Date.now()): PintDropDraft | null {
  if (!storage || !venueId) return null;
  try {
    const saved = JSON.parse(storage.getItem(PINT_DROP_SIGN_IN_HANDOFF_KEY) ?? "null");
    if (!saved || typeof saved.savedAt !== "number" || now < saved.savedAt || now - saved.savedAt > SIGN_IN_HANDOFF_LIFETIME) {
      storage.removeItem(PINT_DROP_SIGN_IN_HANDOFF_KEY);
      return null;
    }
    if (!token || saved.token !== token) return null;
    if (saved.venueId !== venueId) return null;
    const draft = normalisePintDropDraft(saved.draft);
    storage.removeItem(PINT_DROP_SIGN_IN_HANDOFF_KEY);
    return draft;
  } catch { return null; }
}
