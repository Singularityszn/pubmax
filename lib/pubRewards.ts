// Visits a pub confirms, and what it gives for them. One confirmed visit is one
// point, at most one a London day, spent only at the pub that confirmed it.
// Nothing here counts what a guest drinks, and nothing that ranks, colours or
// orders a venue may import it.

export const PUB_REWARD_LABELS = {
  soft_drink: "free soft drink",
  hot_drink: "free tea or coffee",
  snack: "free bar snack",
  pudding: "free pudding",
  drink: "free drink",
} as const;
export type PubRewardKind = keyof typeof PUB_REWARD_LABELS;
export const PUB_REWARD_KINDS = Object.keys(PUB_REWARD_LABELS) as PubRewardKind[];

export const PUB_REWARD_VISITS = [2, 3, 5, 8, 10, 15, 20] as const;
export const PUB_REWARD_MIN_VISITS = 2;
export const PUB_REWARD_MAX_VISITS = 20;
/** A pub offers a short list, so a guest can read it at the bar. */
export const PUB_REWARD_MAX_LIVE = 3;
export const PUB_CODE_MINUTES = 15;

export type PubReward = { id: string; kind: PubRewardKind; visits: number };
export type PubGuestRewards = {
  rewards: PubReward[];
  /** Points the viewer holds at this pub. Null when signed out. */
  visits: number | null;
  /** A code the viewer is showing has not been used yet. */
  waiting: boolean;
};

/** What happened when staff entered a code. `visits` is what the guest has left. */
export type PubCodeResult =
  | { outcome: "visit" | "already" | "no_reward"; visits: number; kind: null }
  | { outcome: "reward"; visits: number; kind: PubRewardKind };

/** No letter or digit that reads like another one across a bar. */
export const PUB_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const PUB_CODE_LENGTH = 6;

/** A code as typed or scanned, or null when it cannot be one. */
export function readPubCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const code = raw.toUpperCase().replace(/[\s-]/g, "");
  return code.length === PUB_CODE_LENGTH && [...code].every((letter) => PUB_CODE_ALPHABET.includes(letter)) ? code : null;
}

/** Names one check of a code, so a check whose answer was lost can be sent again. */
export function isPubCodeAttempt(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
}

export function isPubRewardKind(value: unknown): value is PubRewardKind {
  return typeof value === "string" && Object.hasOwn(PUB_REWARD_LABELS, value);
}

export function visitCount(visits: number): string {
  return `${visits} ${visits === 1 ? "visit" : "visits"}`;
}
