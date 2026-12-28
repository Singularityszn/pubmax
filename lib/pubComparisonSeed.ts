import { parseComparisonVenueIds, parsePubComparisonSeed, type PubComparisonSeed } from "@/lib/pubComparison";
import { safeSessionStorage } from "@/lib/safeStorage";

const KEY = "pubmax:comparison-entry:v1";

export function saveComparisonSeed(seed: PubComparisonSeed): void {
  try { safeSessionStorage()?.setItem(KEY, JSON.stringify(seed)); } catch { /* Storage may be blocked. */ }
}

export function readComparisonSeed(): PubComparisonSeed | null {
  try {
    const raw = safeSessionStorage()?.getItem(KEY);
    return raw && raw.length <= 1000 ? parsePubComparisonSeed(JSON.parse(raw)) : null;
  } catch { return null; }
}

export function clearComparisonSeed(): void {
  try { safeSessionStorage()?.removeItem(KEY); } catch { /* Storage may be blocked. */ }
}

const PAL_KEY = "pubmax:pal-comparison:v1";

export function startPalComparison(owner: string, venueIds: string[], budgetPence: number | undefined) {
  try {
    safeSessionStorage()?.setItem(PAL_KEY, JSON.stringify({ owner, venueIds, budgetPence, at: Date.now() }));
  } catch { /* The comparison form can still open without a prefill. */ }
}

export function takePalComparison(owner: string) {
  try {
    const storage = safeSessionStorage();
    const raw = storage?.getItem(PAL_KEY);
    if (!raw) return null;
    storage?.removeItem(PAL_KEY);
    const seed = JSON.parse(raw);
    if (seed?.owner !== owner || !Number.isFinite(seed.at) || Date.now() - seed.at > 120000 || seed.at > Date.now()) return null;
    const venueIds = parseComparisonVenueIds(seed.venueIds, true);
    if (!venueIds) return null;
    const amount = seed.budgetPence;
    return { venueIds, budget: Number.isSafeInteger(amount) && amount > 0 && amount <= 1000000 ? (amount / 100).toFixed(2) : "" };
  } catch { return null; }
}
