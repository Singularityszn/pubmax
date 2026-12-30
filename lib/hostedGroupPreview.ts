import type { MatePreference } from "@/lib/groupPrefs";

// Session-local choices only. A Night Profile or a friendship preference never opts someone in.
type Application = Pick<MatePreference, "accessibilityRequired" | "zeroProof" | "weatherShelterRequired"> & {
  id: string; consented: boolean; sessions: string[]; interests: string[]; excluded: string[];
};
type Session = { id: string; seats: number; stepFree?: boolean; sheltered?: boolean; zeroProof?: boolean };

function participation(input: Application) {
  if (!input.consented || !input.id.trim() || input.sessions.length === 0) return null;
  return {
    id: input.id, sessions: new Set(input.sessions), excluded: new Set(input.excluded),
    interests: new Set(input.interests.map((value) => value.trim().toLowerCase()).filter(Boolean)),
    accessibilityRequired: input.accessibilityRequired,
    zeroProof: input.zeroProof, weatherShelterRequired: input.weatherShelterRequired,
  };
}

type Candidate = NonNullable<ReturnType<typeof participation>>;

function suitable(person: Candidate, session: Session) {
  return person.sessions.has(session.id) && (!person.accessibilityRequired || session.stepFree === true)
    && (!person.weatherShelterRequired || session.sheltered === true)
    && (!person.zeroProof || session.zeroProof === true);
}

function overlap(member: Candidate, other: Candidate) {
  let count = 0;
  for (const interest of member.interests) if (other.interests.has(interest)) count++;
  return count;
}

function canJoin(person: Candidate, table: Candidate[]) {
  return table.every((other) => other.id !== person.id && !person.excluded.has(other.id) && !other.excluded.has(person.id));
}

/** Suggest one group per session. Never expose the preference that prevented a pairing. */
export function formTables(sessions: readonly Session[], pool: readonly Application[]) {
  const waiting = new Map<string, Candidate>();
  for (const application of pool) {
    const person = participation(application);
    if (person) waiting.set(person.id, person);
    else waiting.delete(application.id);
  }
  const tables: Array<{ sessionId: string; members: string[] }> = [];
  const used = new Set<string>();
  for (const session of sessions) {
    if (used.has(session.id) || !Number.isSafeInteger(session.seats) || session.seats < 2) continue;
    used.add(session.id);
    const eligible = [...waiting.values()].filter((person) => suitable(person, session));
    const first = eligible.find((a) => eligible.some((b) => canJoin(a, [b])));
    if (!first) continue;
    const table = [first];
    while (table.length < session.seats) {
      const next = eligible.filter((person) => canJoin(person, table))
        .map((person) => ({ person, score: table.reduce((sum, member) => sum + overlap(member, person), 0) }))
        .sort((a, b) => b.score - a.score)[0];
      if (!next) break;
      table.push(next.person);
    }
    const members = table.map((member) => member.id);
    tables.push({ sessionId: session.id, members });
    for (const id of members) waiting.delete(id);
  }
  const unmatched = [...waiting.values()].map((person) => ({
    id: person.id, reason: sessions.some((session) => suitable(person, session)) ? "no-compatible-group" : "no-suitable-session",
  }));
  return { tables, unmatched };
}

type Review = { kind: "review" | "declined" | "expired" | "withdrawn" | "accepted" } | { kind: "offered"; until: number };
type Action = { type: "accept" | "decline" | "appeal" } | { type: "offer"; until: number };

/** A curator offer is separate from Crew membership. Accepting never books a seat here. */
export function reviewOffer(state: Review, action: Action, now: number, eligible: boolean): Review {
  if (!eligible) return { kind: "withdrawn" };
  if (state.kind === "offered" && state.until <= now) return { kind: "expired" };
  if (state.kind === "declined" && action.type === "appeal") return { kind: "review" };
  if (state.kind === "review" && action.type === "offer" && Number.isFinite(action.until) && action.until > now) {
    return { kind: "offered", until: action.until };
  }
  if (state.kind === "offered" && action.type === "accept") return { kind: "accepted" };
  if ((state.kind === "review" || state.kind === "offered") && action.type === "decline") return { kind: "declined" };
  return state;
}

const prompts = [
  "Which street would you show a visitor first?",
  "What would you like to learn from someone at this table?",
  "Which place in town is worth the walk?",
  "What was the last thing you went out to see on a whim?",
];

export function groupPrompt(index: number, action: "show" | "next" | "exit") {
  if (action === "exit") return null;
  return prompts[index + Number(action === "next")] ?? null;
}

type Feedback = { id: string; theme: "timing" | "place" | "group"; consented: boolean };

// Preview thresholds for synthetic sessions. Never return individual responses or a singleton theme.
export function feedbackSummary(responses: readonly Feedback[]) {
  const latest = new Map(responses.map((row) => [row.id, row]));
  const willing = [...latest.values()].filter((row) => row.consented);
  if (willing.length < 5) return null;
  const counts = new Map<Feedback["theme"], number>();
  for (const { theme } of willing) counts.set(theme, (counts.get(theme) ?? 0) + 1);
  return Object.fromEntries([...counts].filter(([, total]) => total >= 2));
}
