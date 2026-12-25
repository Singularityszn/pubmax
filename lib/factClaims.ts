// Where a value came from, strongest first. `official` is the venue/operator's
// own current statement or a first-party licensed source; `scraped` is an
// on-record dataset/third-party observation; `community` is a user report or
// vouch; `operator` is a verified venue operator's REVIEWED proposal
// (correction/event/offer) materialised through the admin acceptance seam
// (lib/operatorProposals.ts, Wayfinder 3.5).
type FactAuthority = "official" | "scraped" | "community" | "operator";

// One source standing behind one value.
export type FactSource<T> = {
  authority: FactAuthority;
  value: T;
  /**
   * Epoch ms the source observed the value. Use 0 for an undated, standing
   * "on record" source (a dataset baseline with no observation date): it is
   * never counted as "recent", but still serves when it wins by authority.
   */
  observedAt: number;
  /** Stable identity used for independence (distinct authority|publisher). */
  publisher?: string;
  /** Per-source confidence in [0,1]. Absent → the neutral default (0.5). */
  confidence?: number;
  /** A human explicitly reviewed/stood behind this source. */
  reviewed?: boolean;
};

/**
 * The ONE bridge that turns an admin-ACCEPTED operator proposal into a
 * `FactSource` (Wayfinder 3.5). `reviewed: true` records that a human (the owner/moderator) stood
 * behind it at acceptance. Pure: the caller supplies the value, the acceptance
 * time, and a stable publisher (e.g. `operator:<accountId>`). This lives here,
 * outside lib/operatorProposals.ts, so the proposal module and store cannot
 * import it. Only the admin acceptance path
 * calls this function.
 */
export function acceptedProposalFactSource<T>(input: {
  value: T;
  acceptedAt: number;
  publisher: string;
}): FactSource<T> {
  return {
    authority: "operator",
    value: input.value,
    observedAt: input.acceptedAt,
    publisher: input.publisher,
    reviewed: true,
  };
}
