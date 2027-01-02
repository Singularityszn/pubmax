// What this person shares now, noted on the device before anything is sent:
// which Plan, until when, and whether they asked to stop. It holds no position
// and no name of a person. The map draws its Stop control from this alone, so
// the control needs no network and no list of friends. With no note there is no
// share. Only a confirmed Stop, the night's end or a new tap on Share takes an
// asked Stop away.

import { LIVE_SHARE_MARK_EVENT, LIVE_SHARE_MARK_KEY } from "@/lib/liveLocationDeparture";
import { isPlanId } from "@/lib/planId";
import { safeLocalStorage, safeStorageGet } from "@/lib/safeStorage";

/** `held`: the server took a position, so its "not sharing" can end the note. Before that it may only be early. */
export type LiveShareMark = { planId: string; via: "plan" | "crew"; endsAt: string; title?: string; stopAsked: boolean; held?: boolean };

function parse(raw: string | null): LiveShareMark[] {
  if (!raw) return [];
  try {
    const rows: unknown = JSON.parse(raw);
    return Array.isArray(rows) ? rows.filter((row: Partial<LiveShareMark> | null): row is LiveShareMark =>
      isPlanId(row?.planId) && (row.via === "plan" || row.via === "crew") && typeof row.stopAsked === "boolean"
      && typeof row.endsAt === "string" && Date.parse(row.endsAt) > Date.now()) : [];
  } catch {
    return [];
  }
}

/** The raw stored string, stable between changes, for useSyncExternalStore. */
export function liveShareMarkSnapshot(): string {
  return safeStorageGet(safeLocalStorage(), LIVE_SHARE_MARK_KEY) ?? "";
}

export function readLiveShareMarks(snapshot = liveShareMarkSnapshot()): LiveShareMark[] {
  return parse(snapshot);
}

export function readLiveShareMark(planId: string): LiveShareMark | undefined {
  return readLiveShareMarks().find((mark) => mark.planId === planId);
}

function write(marks: LiveShareMark[]): void {
  const next = marks.length ? JSON.stringify(marks) : "";
  if (next === liveShareMarkSnapshot()) return;
  try {
    if (next) window.localStorage.setItem(LIVE_SHARE_MARK_KEY, next);
    else window.localStorage.removeItem(LIVE_SHARE_MARK_KEY);
  } catch {
    return;
  }
  window.dispatchEvent(new Event(LIVE_SHARE_MARK_EVENT));
}

/** False when the device refuses to keep it. */
export function keepLiveShareMark(mark: LiveShareMark): boolean {
  write([...readLiveShareMarks().filter((row) => row.planId !== mark.planId), mark]);
  const kept = readLiveShareMark(mark.planId);
  return kept?.stopAsked === mark.stopAsked && kept.held === mark.held && kept.endsAt === mark.endsAt;
}

/** Adds to a note that exists. It never makes one. */
export function amendLiveShareMark(planId: string, more: Partial<Omit<LiveShareMark, "planId" | "via">>): void {
  write(readLiveShareMarks().map((mark) => (mark.planId === planId ? { ...mark, ...more } : mark)));
}

export function dropLiveShareMark(planId: string): void {
  write(readLiveShareMarks().filter((mark) => mark.planId !== planId));
}

/** Another tab's change comes with its marks: a later change may already have replaced them in storage. */
export function subscribeLiveShareMarks(onChange: (fromAnotherTab?: LiveShareMark[]) => void): () => void {
  const here = () => onChange();
  const elsewhere = (event: StorageEvent) => { if (event.key === LIVE_SHARE_MARK_KEY) onChange(parse(event.newValue)); };
  window.addEventListener(LIVE_SHARE_MARK_EVENT, here);
  window.addEventListener("storage", elsewhere);
  return () => {
    window.removeEventListener(LIVE_SHARE_MARK_EVENT, here);
    window.removeEventListener("storage", elsewhere);
  };
}

/** Hands the notes to the sharing module. After a reload it knows nothing until then. */
export async function adoptLiveShareMarks(): Promise<void> {
  if (liveShareMarkSnapshot()) (await import("@/lib/planLiveLocationShare")).takeInLiveShareMarks();
}

/** The person's Stop. It is written down first, so a lost connection or a reload cannot lose it. */
export function askLiveShareStop(planId: string): void {
  const mark = readLiveShareMark(planId);
  if (!mark) return;
  amendLiveShareMark(planId, { stopAsked: true });
  void import("@/lib/planLiveLocationShare").then((share) => share.stopLiveLocationShare({ planId, via: mark.via }, { endsAt: mark.endsAt })).catch(() => undefined);
}
