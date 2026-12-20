import { safeLocalStorage, safeSessionStorage } from "@/lib/safeStorage";

export const PLAN_DRAFT_KEY = "pubmaxx:plan-draft:v1";
export const PLAN_DRAFT_V2_KEY = "pubmax:plan-draft:v2";
export const PLAN_ROUTE_DRAFT_KEY = "pubmaxx:plan-route-draft:v1";
export const PLAN_ROUTE_DRAFT_V2_KEY = "pubmax:plan-route-draft:v2";
export const PLAN_INTAKE_STORAGE_KEY = "pubmax:plan-intake:v1";
export const PLAN_ONBOARDING_ALTERNATIVE_KEY = "pubmax:plan-onboarding-alternative:v1";

/** Remove both versions so a surviving draft cannot restore the previous Plan. */
export function clearPersistedPlanDrafts(
  storages: {
    planDraft?: Pick<Storage, "removeItem"> | null;
    routeDraft?: Pick<Storage, "removeItem"> | null;
  } = {},
): void {
  for (const [storage, key] of [
    [storages.planDraft, PLAN_DRAFT_KEY],
    [storages.planDraft, PLAN_DRAFT_V2_KEY],
    [storages.routeDraft, PLAN_ROUTE_DRAFT_KEY],
    [storages.routeDraft, PLAN_ROUTE_DRAFT_V2_KEY],
  ] as const) {
    try { storage?.removeItem(key); } catch {}
  }
}

export function clearPlanIntakeDraft(storage?: Storage | null): void {
  const store = storage ?? safeLocalStorage();
  if (!store) return;
  try {
    store.removeItem(PLAN_INTAKE_STORAGE_KEY);
  } catch {
    // Storage failures must not interrupt account departure or Plan cleanup.
  }
}

// A guest's Plan in a tab released from an account (lib/deviceAccountIdentity.ts).
// Device Plan drafts written from that tab are the guest's, and only those.
/** Set on a tab whose Plan a guest started after releasing an account's tab. */
export const TAB_GUEST_PLAN_KEY = "pubmax:tab-guest-plan:v1";
/** The device Plan drafts a guest-marked tab wrote: storage key to its `savedAt`. */
export const GUEST_DEVICE_PLAN_KEY = "pubmax:guest-device-plan:v1";

type MarkStorage = Pick<Storage, "getItem" | "setItem"> & Partial<Pick<Storage, "removeItem">>;

function readMarks(local: Pick<Storage, "getItem">): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(local.getItem(GUEST_DEVICE_PLAN_KEY) ?? "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, string> : {};
  } catch {
    return {};
  }
}

/** Each device Plan draft writer reports its write. Any write from an unmarked tab makes that draft nobody's guest's. */
export function noteDevicePlanWrite(
  local: MarkStorage | null,
  keys: readonly string[],
  savedAt: string,
  session: Pick<Storage, "getItem"> | null = safeSessionStorage(),
): void {
  if (!local) return;
  try {
    const marks = readMarks(local);
    const guest = Boolean(session?.getItem(TAB_GUEST_PLAN_KEY));
    for (const key of keys) {
      if (guest) marks[key] = savedAt;
      else delete marks[key];
    }
    if (Object.keys(marks).length) local.setItem(GUEST_DEVICE_PLAN_KEY, JSON.stringify(marks));
    else local.removeItem?.(GUEST_DEVICE_PLAN_KEY);
  } catch {}
}

/** Drops each device Plan draft that is still the guest's own write, then the marks. */
export function dropGuestDevicePlan(local: Pick<Storage, "getItem" | "removeItem"> | null): void {
  if (!local) return;
  for (const [key, savedAt] of Object.entries(readMarks(local))) {
    try {
      const raw = local.getItem(key);
      if (raw && (JSON.parse(raw) as { savedAt?: unknown }).savedAt === savedAt) local.removeItem(key);
    } catch {}
  }
}
