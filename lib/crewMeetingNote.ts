import { isCrewChatRevision } from "@/lib/crewChatLink";

export const CREW_MEETING_NOTE_MAX = 280;

/** What the host tells people who are in, and nobody else. Never the public message. */
export type CrewMeetingNote = { note: string | null; revision: number };

/** One tidy line, or null for no note. Undefined means it cannot be saved. */
export function cleanCrewMeetingNote(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== "string") return undefined;
  const note = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if ([...note].length > CREW_MEETING_NOTE_MAX) return undefined;
  return note || null;
}

export function parseCrewMeetingNote(value: unknown): CrewMeetingNote | undefined {
  if (!value || typeof value !== "object" || !("note" in value) || !("revision" in value)) return undefined;
  if (!isCrewChatRevision(value.revision)) return undefined;
  const note = cleanCrewMeetingNote(value.note);
  return note === undefined ? undefined : { note, revision: value.revision };
}
