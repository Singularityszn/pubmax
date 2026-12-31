/**
 * A CEILING NO HEADER CAN WIDEN.
 *
 * Paid routes carry a deployment-wide spend ceiling: `/api/ask` calls Claude
 * when keyed. Signed-in chat provider selection
 * belongs to `app/api/pub-pal/chat/route.ts`. `/api/pub-pal/voice-token`
 * issues the signed ElevenLabs voice session the provider bills by the minute.
 * Each was rate-limited on the hashed caller address ALONE, so the budget an
 * attacker got was the budget they chose: a different `x-forwarded-for` value
 * is a different bucket, and 200 values are 200 budgets. `lib/clientIpTrust.ts`
 * closes the header half of that, but a rule about which header to read is
 * still a rule about one signal. This module is the other half, and it is the
 * load-bearing one: ONE ceiling per lane for the WHOLE deployment, keyed on the
 * lane and nothing else, so no header, address, account or body can widen it.
 *
 * Plan generation is NOT a lane. It calls no paid model, and its one provider
 * (OpenRouteService walking legs) spends its own fail-soft `ors-global` budget
 * in `lib/walkRouteBudget.ts`. A lane there defended no spend, and one address
 * could spend it and refuse every other planner caller for a rolling day
 * (audit finding lib/paidSpendBudget:lane-ceiling-single-shared-allocation).
 *
 * FIVE rules.
 *
 * (1) THE LANES ARE A CLOSED SET. `PAID_SPEND_LANES` is every route that may
 *     spend, so a fifth paid route is a row here rather than a fifth opinion,
 *     and `__tests__/anonymousPaidRoutes.test.ts` imports every API route,
 *     requires a no-session probe for each one that loads a paid client, and
 *     fails when a probe reaches a paid provider.
 *
 * (2) IT RIDES THE LIMITER THAT IS ALREADY DEPLOYED. The budget is spent through
 *     the durable `check_rate_limit` RPC of migration 0003, with an IP-free key
 *     and a rolling 24 hour window. That is deliberate: a counter table would
 *     store the tally more cheaply, but it would be a migration, and a migration
 *     the captain has not applied yet is a hole that stays open until they do.
 *     This fix is live the moment the code deploys. The cost of riding the older
 *     shape is one array of at most `budget` timestamps on one row, which is why
 *     the ceilings below are sized in the low thousands rather than left open;
 *     a lane that ever needs a six-figure ceiling is the day to add the counter.
 *
 * (3) IT FAILS CLOSED. The per-lane consumption passes `failClosed`, so a
 *     configured Supabase whose limiter cannot answer refuses rather than
 *     dropping to a per-instance budget an attacker can multiply by cold starts.
 *     Keyless (no Supabase at all) keeps the in-memory budget, which is the dev
 *     and e2e posture and spends no money either way.
 *
 * (4) A CEILING IS OPERABLE. Each lane reads one environment override, so a
 *     launch night can raise or drop a ceiling without a deploy, and 0 is a
 *     legitimate value: it is the kill switch for one paid lane.
 *
 * (5) ONE ADDRESS GETS A SHARE, NEVER THE LANE. A lane any anonymous caller can
 *     reach spends the caller address's share BEFORE the ceiling, so an
 *     address over its share is refused without touching the lane, and a new
 *     address buys only a new share of the same ceiling. Without it one
 *     address could spend the whole ceiling and switch the route off for
 *     everybody else. Where a deterministic or grounded answer exists, a spent
 *     share or ceiling withholds the model rather than refusing the caller.
 *
 * A pure leaf: policy, names and copy only. The consumption is
 * `lib/paidSpendBudget.server.ts`.
 */

/** Every route that may spend money. */
export const PAID_SPEND_LANES = [
  "ask",
  "pub-pal-chat",
  "pub-pal-voice",
  "pub-list-import",
  "board-read",
  "bill-read",
  "invoice-read",
  "typesafe",
] as const;

export type PaidSpendLane = (typeof PAID_SPEND_LANES)[number];

/** Rolling window the ceiling covers. A rolling day, so midnight is not a burst. */
export const PAID_SPEND_BUDGET_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Request counts only. A full or closed lane uses the existing refusal alert. */
export function paidSpendWarningThreshold(used: number, budget: number): 80 | 90 | null {
  if (budget <= 0 || used >= budget || used < Math.ceil(budget * 0.8)) return null;
  return used >= Math.ceil(budget * 0.9) ? 90 : 80;
}

/**
 * Calls each lane may make in one rolling day across the WHOLE deployment.
 * Generous against real use and small against a script: `/api/ask` at 1,000 is
 * a call every 86 seconds sustained, well past anything this city produces, and
 * far below what a scripted flood would spend in an hour.
 */
export const PAID_SPEND_DEFAULT_DAILY_BUDGET: Record<PaidSpendLane, number> = {
  ask: 1_000,
  "pub-pal-chat": 2_000,
  // Signed voice sessions. Each is real ElevenLabs minutes, capped per account at
  // a monthly allowance but never across accounts until this ceiling.
  "pub-pal-voice": 200,
  "pub-list-import": 1_000,
  // One photo of a price board read by a vision model (review item A4). An
  // image call costs more than a text one, so its day is smaller.
  "board-read": 300,
  // One photo of a bill read by the same vision model, in the background after
  // a priced Pint Drop or community price lands (captain 5 Nov 2026). Its own
  // lane, so a busy night of bills cannot switch the board reader off, and a
  // spent day leaves each new price unchecked rather than refusing it.
  "bill-read": 500,
  // One photo of a supplier invoice, read for a pub's verified operator only.
  "invoice-read": 200,
  typesafe: 5_000,
};

/** One sentence for every lane, so a refusal cannot say which lane it was. */
export const PAID_SPEND_REFUSAL_LINE = "We've reached today's limit. Try again tomorrow.";

/** One code, read by every caller and by the route tests. */
export const PAID_SPEND_REFUSAL_CODE = "DAILY_BUDGET_SPENT";

/**
 * The durable limiter key. It names the lane and NOTHING else: no address, no
 * account, no day stamp. The rolling window does the ageing, and a key carrying
 * anything a caller controls would be a budget the caller chose.
 */
export function paidSpendBudgetKey(lane: PaidSpendLane): string {
  return `paid-spend:${lane}`;
}

/** One address may spend a twentieth of a lane in the same rolling window. */
const PAID_SPEND_ADDRESS_SHARE_DIVISOR = 20;
/** The preferred minimum, bounded by half the lane rounded up. */
const PAID_SPEND_ADDRESS_SHARE_MINIMUM = 10;

/**
 * The calls one caller address may spend from a lane whose ceiling is
 * `budget`: a twentieth of the lane with a preferred minimum of ten calls,
 * capped at half the lane rounded up. A closed lane gives no share.
 */
export function paidSpendAddressShare(budget: number): number {
  if (budget <= 0) return 0;
  return Math.min(
    Math.ceil(budget / 2),
    Math.max(PAID_SPEND_ADDRESS_SHARE_MINIMUM, Math.ceil(budget / PAID_SPEND_ADDRESS_SHARE_DIVISOR)),
  );
}

/**
 * The durable limiter key for one caller address's share of a lane. It NARROWS
 * the lane rather than widening it: the lane key is still spent after it, so a
 * caller who changes address only buys a new share of the same ceiling.
 */
export function paidSpendAddressKey(lane: PaidSpendLane, addressHash: string): string {
  return `${paidSpendBudgetKey(lane)}:${addressHash}`;
}

/** The environment name that overrides one lane's ceiling. */
export function paidSpendBudgetEnvName(lane: PaidSpendLane): string {
  return `PUBMAX_PAID_SPEND_BUDGET_${lane.toUpperCase().replaceAll("-", "_")}`;
}

/**
 * The ceiling in force for one lane. An override must be a whole number that is
 * zero or more; anything else is not an instruction, so the default stands
 * rather than a typo silently opening or closing a paid route.
 */
export function paidSpendDailyBudget(
  lane: PaidSpendLane,
  env: Record<string, string | undefined> = process.env,
): number {
  const raw = env[paidSpendBudgetEnvName(lane)]?.trim();
  if (!raw) return PAID_SPEND_DEFAULT_DAILY_BUDGET[lane];
  if (!/^\d+$/.test(raw)) return PAID_SPEND_DEFAULT_DAILY_BUDGET[lane];
  const parsed = Number.parseInt(raw, 10);
  return Number.isSafeInteger(parsed) ? parsed : PAID_SPEND_DEFAULT_DAILY_BUDGET[lane];
}

/**
 * Tavily `/extract` calls from harvest CLIs (chain menu markdown). Not a route
 * lane: nothing in `PAID_SPEND_LANES` spends it, and the cap is per run rather
 * than deployment-wide.
 */
export const TAVILY_HARVEST_DEFAULT_EXTRACT_CAP = 200;

export function tavilyHarvestExtractEnvName(): string {
  return "PUBMAX_PAID_SPEND_BUDGET_TAVILY";
}

export function tavilyHarvestExtractCap(
  env: Record<string, string | undefined> = process.env,
): number {
  const raw = env[tavilyHarvestExtractEnvName()]?.trim();
  if (!raw) return TAVILY_HARVEST_DEFAULT_EXTRACT_CAP;
  if (!/^\d+$/.test(raw)) return TAVILY_HARVEST_DEFAULT_EXTRACT_CAP;
  const parsed = Number.parseInt(raw, 10);
  return Number.isSafeInteger(parsed) ? parsed : TAVILY_HARVEST_DEFAULT_EXTRACT_CAP;
}
