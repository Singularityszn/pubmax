import { parsePubComparisonSeed, type PubComparisonSeed } from "@/lib/pubComparison";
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
