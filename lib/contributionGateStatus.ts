/**
 * WHAT A CONTRIBUTION GATE MAY SAY, IN ONE PLACE. Pure leaf: it imports
 * nothing, so a browser bundle that needs the vocabulary never pulls the
 * identity stores in behind it, and `lib/contributionIdentity.server.ts`
 * re-exports the refusal rather than restating it.
 *
 * Contributing asks two questions: is somebody signed in, and has the account
 * claimed the public handle that names the contribution. Contributing asks no
 * age question. The 18+ declaration belongs to opt-in dating alone.
 */

export const CONTRIBUTION_GATE_STATUSES = [
  "sign_in_required",
  "onboarding_required",
] as const;

export type ContributionGateStatus =
  (typeof CONTRIBUTION_GATE_STATUSES)[number];

/** The one sentence the handle refusal spends, so no surface writes a second copy. */
export const CONTRIBUTION_HANDLE_REFUSAL =
  "Choose a public handle before contributing.";

/** A status a route really answered with, or nothing. Unknown text is NOT a
 *  status: a surface that guessed one would offer a way through the server
 *  never named. */
export function readContributionGateStatus(
  value: unknown,
): ContributionGateStatus | undefined {
  return typeof value === "string" &&
    (CONTRIBUTION_GATE_STATUSES as readonly string[]).includes(value)
    ? (value as ContributionGateStatus)
    : undefined;
}

/** The gate a READ of your own record answers as data at 200. */
export type ContributionDoorStatus = Extract<
  ContributionGateStatus,
  "onboarding_required"
>;

/**
 * The door a 200 read of the caller's own record is standing at, or nothing.
 * `lib/contributionReadRefusal.server.ts` answers a gated read as
 * `{ status, error }` at 200 so the browser logs no error for a list a new
 * account has no way to hold yet. A surface that reads such a body asks this
 * before it reads the list, and shows its door where the list would be.
 */
export function readContributionDoor(body: unknown): ContributionDoorStatus | undefined {
  const status = readContributionGateStatus(
    body && typeof body === "object" ? (body as { status?: unknown }).status : undefined,
  );
  return status === "onboarding_required" ? status : undefined;
}
