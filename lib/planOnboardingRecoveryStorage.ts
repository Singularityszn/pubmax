import { parsePlanDraftEnvelope } from "@/lib/planDraft";
import { PLAN_DRAFT_KEY, PLAN_DRAFT_V2_KEY, PLAN_INTAKE_STORAGE_KEY, PLAN_LOCAL_KEYS, PLAN_ONBOARDING_ALTERNATIVE_KEY, PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY, PLAN_SESSION_KEYS, planEarlierKey } from "@/lib/planDraftStorage";
import { parsePlanIntakeDraft } from "@/lib/planIntake";
import { parsePlanningIntent } from "@/lib/planningIntent";
import { transitionPlanRecovery, type OnboardingAlternative, type PlanRecoveryRecords } from "@/lib/planOnboardingRecovery";
import { emptyDraft } from "@/lib/planOwnerHold";
import { parsePlanRouteDraftEnvelope, PLAN_ROUTE_DRAFT_TTL_MS } from "@/lib/planRouteDraft";
import { PLANNING_INTENT_STORAGE_KEY } from "@/lib/planStorageKeys";

const KEY = PLAN_ONBOARDING_ALTERNATIVE_KEY;
function serialize(value: OnboardingAlternative): string { return JSON.stringify({ version: 3, ...value }); }
function writeState(session: Storage, value: OnboardingAlternative): void {
  const encoded = serialize(value);
  session.setItem(KEY, encoded);
  if (session.getItem(KEY) !== encoded) throw new Error("Plan storage did not retain the change");
}
export function hasOnboardingAlternative(session: Storage | null): boolean {
  try { return Boolean(session?.getItem(KEY)); } catch { return false; }
}
function readRecords(session: Storage, local: Storage): PlanRecoveryRecords {
  return { session: Object.fromEntries(PLAN_SESSION_KEYS.map((key) => [key, session.getItem(key)])), local: Object.fromEntries(PLAN_LOCAL_KEYS.map((key) => [key, local.getItem(key)])) };
}
function emptyRecords(): PlanRecoveryRecords {
  return { session: Object.fromEntries(PLAN_SESSION_KEYS.map((key) => [key, null])), local: Object.fromEntries(PLAN_LOCAL_KEYS.map((key) => [key, null])) };
}
function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
type Ready = Extract<OnboardingAlternative, { phase: "ready" }>;
const plansOf = ({ other, otherRequestId, archived }: Ready) => [{ records: other, requestId: otherRequestId }, ...archived];
const same = (a: PlanRecoveryRecords, b: PlanRecoveryRecords) => JSON.stringify(a) === JSON.stringify(b);
/** False for a form that was left empty. */
export function recoveryHoldsPlan({ session, local }: PlanRecoveryRecords): boolean {
  return Object.entries({ ...session, ...local }).some(([key, value]) => value !== null && !emptyDraft(key, value));
}
/** An earlier Plan ends with its drafts, after a day, so the list on the device cannot grow without end. The first copy of a draft has no date. */
function opens(records: PlanRecoveryRecords): boolean {
  const { session, local } = records;
  const draft = session[PLAN_DRAFT_V2_KEY]!;
  const routeSavedAt = parsePlanRouteDraftEnvelope(local[PLAN_ROUTE_DRAFT_V2_KEY]!, local[PLAN_ROUTE_DRAFT_KEY]!)?.savedAt;
  return recoveryHoldsPlan(records) && Boolean(routeSavedAt && Date.now() < Date.parse(routeSavedAt) + PLAN_ROUTE_DRAFT_TTL_MS
    || parsePlanDraftEnvelope(draft, draft ? null : session[PLAN_DRAFT_KEY]!)
    || parsePlanIntakeDraft(local[PLAN_INTAKE_STORAGE_KEY]!) || parsePlanningIntent(session[PLANNING_INTENT_STORAGE_KEY] ?? ""));
}
function requestId(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}
function valid(records: unknown): records is PlanRecoveryRecords {
  if (!record(records) || !record(records.session) || !record(records.local)) return false;
  const session = records.session;
  const local = records.local;
  return [...PLAN_SESSION_KEYS.map((key) => session[key]), ...PLAN_LOCAL_KEYS.map((key) => local[key])]
    .every((item) => item === null || typeof item === "string");
}
function readReady(value: unknown, owner: string | null, legacy: boolean): Ready | null {
  if (!record(value) || value.owner !== owner || !valid(value.other)) return null;
  if (legacy && value.active !== "old" && value.active !== "new") return null;
  const ids = legacy
    ? { requestId: null, currentRequestId: null, otherRequestId: null }
    : { requestId: value.requestId, currentRequestId: value.currentRequestId, otherRequestId: value.otherRequestId };
  if (!requestId(ids.requestId) || !requestId(ids.currentRequestId) || !requestId(ids.otherRequestId)) return null;
  const entries = legacy && value.archived === undefined ? [] : value.archived;
  if (!Array.isArray(entries)) return null;
  const archived = [];
  for (const candidate of entries) {
    if (!record(candidate) || !valid(candidate.records)) return null;
    const id = legacy ? null : candidate.requestId;
    if (!requestId(id)) return null;
    archived.push({ records: candidate.records, requestId: id });
  }
  return { phase: "ready", owner, requestId: ids.requestId, currentRequestId: ids.currentRequestId, otherRequestId: ids.otherRequestId, other: value.other, archived };
}
function writeRecords(records: PlanRecoveryRecords, session: Storage, local: Storage, expected: PlanRecoveryRecords): void {
  for (const [store, keys, values, prior] of [[session, PLAN_SESSION_KEYS, records.session, expected.session], [local, PLAN_LOCAL_KEYS, records.local, expected.local]] as const) {
    for (const key of keys) {
      const value = values[key];
      if (value === undefined || store.getItem(key) !== prior[key]) throw new Error("The saved plan changed");
      if (value === null) store.removeItem(key); else store.setItem(key, value);
      if (store.getItem(key) !== value) throw new Error("Plan storage did not retain the change");
    }
  }
}
export function readOnboardingAlternative(session: Storage | null, owner: string | null, key: string = KEY): OnboardingAlternative | null {
  try {
    const raw: unknown = JSON.parse(session?.getItem(key) ?? "null");
    if (!record(raw) || (raw.version !== undefined && raw.version !== 2 && raw.version !== 3)) return null;
    const legacy = raw.version !== 3;
    const base = readReady(raw, owner, legacy);
    if (!base) return null;
    if (raw.version === undefined && !raw.phase) {
      if (!raw.pending) return base;
      if (!valid(raw.pending)) return null;
      return { ...base, phase: "pending", before: base.other, target: raw.pending, rollback: { ...base, other: raw.pending } };
    }
    if (raw.phase === "ready") return base;
    if ((raw.phase !== "pending" && raw.phase !== "deferred") || !valid(raw.before) || !valid(raw.target)
      || !record(raw.rollback) || raw.rollback.phase !== "ready") return null;
    const rollback = readReady(raw.rollback, owner, legacy);
    return rollback ? { ...base, phase: raw.phase, before: raw.before, target: raw.target, rollback } : null;
  } catch { return null; }
}
/** The earlier Plans that any tab of this owner left on the device, or null when none of them opens. */
export function readEarlierPlans(local: Storage | null, owner: string | null): Ready | null {
  const kept = readOnboardingAlternative(local, owner, planEarlierKey(owner));
  if (kept?.phase !== "ready") return null;
  const [first, ...archived] = plansOf(kept).filter(({ records }) => opens(records));
  return first ? { ...kept, other: first.records, otherRequestId: first.requestId, archived } : null;
}
/** Whether the Plan that "Restore previous plan" opens stays when this tab closes. */
export function previousPlanIsOnDevice(local: Storage | null, value: OnboardingAlternative): boolean {
  const kept = readEarlierPlans(local, value.owner);
  return Boolean(kept && plansOf(kept).some(({ records }) => same(records, value.other)));
}
/** A full device keeps what it has, and the page then does not call the Plan saved. */
function keepOnDevice(local: Storage, value: OnboardingAlternative): void {
  if (value.phase !== "ready") return;
  try { local.setItem(planEarlierKey(value.owner), serialize(value)); } catch {}
}
function execute(session: Storage, local: Storage, effect: ReturnType<typeof transitionPlanRecovery>["effect"]): boolean {
  if (!effect) return false;
  try {
    if (effect.type === "save") { writeState(session, effect.value); return true; }
    writeState(session, effect.staged);
    if (!readOnboardingAlternative(session, effect.staged.owner)) return false;
    writeRecords(effect.target, session, local, effect.expected);
    writeState(session, effect.completed);
    keepOnDevice(local, effect.completed);
    return true;
  } catch { return false; }
}
export function switchOnboardingPlan(session: Storage | null, local: Storage | null, owner: string | null, requestId: string | null = null, fresh = false, archiveIndex?: number): boolean {
  if (!session || !local) return false;
  try {
    const previous = session.getItem(KEY);
    const kept = readEarlierPlans(local, owner);
    // Without a request, a tab that switches for the first time restores what another tab left.
    const existing = readOnboardingAlternative(session, owner) ?? (previous || requestId ? null : kept);
    if (previous && !existing) return false;
    const empty = emptyRecords();
    const current = readRecords(session, local);
    const base: OnboardingAlternative = existing ?? { phase: "ready", owner, requestId: null, currentRequestId: null, otherRequestId: null, other: empty, archived: [] };
    // This tab writes the device's copy again, so it takes along what another tab put there.
    const known = [current, base.other, ...base.archived.map(({ records }) => records)];
    const state = { ...base, archived: [...base.archived, ...(kept ? plansOf(kept) : []).filter(({ records }) => !known.some((plan) => same(plan, records)))] };
    const transition = transitionPlanRecovery(state, { type: "switch", current, empty, requestId, fresh: !existing || fresh, initial: !existing, archiveIndex });
    const ok = execute(session, local, transition.effect);
    if (!ok) recoverOnboardingSwitch(session, local, owner, false);
    return ok;
  } catch { return false; }
}
export function recoverOnboardingSwitch(session: Storage | null, local: Storage | null, owner: string | null, finish: boolean): boolean {
  if (!session || !local) return false;
  try {
    const state = readOnboardingAlternative(session, owner);
    return Boolean(state && execute(session, local, transitionPlanRecovery(state, { type: "recover", current: readRecords(session, local), finish }).effect));
  } catch { return false; }
}
export function deferOnboardingSwitch(session: Storage | null, owner: string | null, review = false): boolean {
  if (!session) return false;
  const state = readOnboardingAlternative(session, owner);
  if (!state) return false;
  const effect = transitionPlanRecovery(state, { type: review ? "review" : "defer" }).effect;
  if (!effect || effect.type !== "save") return false;
  try { writeState(session, effect.value); return true; } catch { return false; }
}
