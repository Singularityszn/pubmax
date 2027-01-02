// The provider contract for the live What's On supplement (lib/out/loadOut.ts).
// A provider returns rows in the WhatsOnRow shape (lib/whatsOn.ts) with real
// provenance.

import type { WhatsOnRow } from "@/lib/whatsOn";

export type EventsProviderContext = {
  /** Absolute "now" (ms), injectable for deterministic tests. */
  now: number;
  /** Optional fetch override (tests). */
  fetchImpl?: typeof fetch;
  /**
   * City id the ask is about. Absent means London. A provider that can aim at a
   * point resolves the centre from the shared city table, so turning a city on
   * is data rather than code.
   */
  city?: string;
  /**
   * The window the CALLER will keep. Absent means tonight's service window. A
   * provider that can ask its upstream for a window uses this, so a request for
   * tomorrow does not spend an upstream call on rows the caller then discards.
   */
  window?: { startMs: number; endMs: number };
  /** Whether this call must bypass the shared provider response cache. */
  cache?: "default" | "bypass";
};

/** `at` is when the source gave this answer. A cached answer keeps its own time. */
export type ProviderListings = { rows: WhatsOnRow[]; withdrawnIds: string[]; at?: number };

/** A read that failed part way. What it had already read as off still comes down. */
export class RefreshReadError extends Error {
  constructor(error: unknown, readonly withdrawnIds: string[]) {
    super(error instanceof Error ? error.message : String(error));
  }
}

export type EventsProvider = {
  /** Stable, human-readable provider name (also the log/attribution tag). */
  readonly name: string;
  /** True when this provider has the credentials it needs to run at all. */
  isConfigured(): boolean;
  /**
   * Fetch this provider's tonight-window rows. MAY throw / reject; the
   * aggregator isolates the failure. MUST return rows in the WhatsOnRow shape
   * with real provenance, already narrowed to what the provider legally may
   * surface. `withdrawnIds` names the listings it says are off, so the caller
   * can take down an older copy.
   */
  fetchTonight(ctx: EventsProviderContext): Promise<WhatsOnRow[] | ProviderListings>;
};
