// For Plan route tests about something other than who may use a seat: every
// seat acts for whoever holds its capability, so a test that sends only the
// seat cookie or bearer speaks for the seat's own account. A test mocks both
// modules below. `__tests__/planSeatAccountRoutes.test.ts` walks the seat gate itself.

type PlanStoreModule = typeof import("@/lib/planStore");
type SeatRuleModule = typeof import("@/lib/planSeatAccount.server");

/** A seat with no account then reads and writes on every route, not only where the seat rule names it. */
export function seatsDoEverything(original: SeatRuleModule): SeatRuleModule {
  return {
    ...original,
    planSeatToken: (request, planId, bodyToken, options = {}) => original.planSeatToken(request, planId, bodyToken, { ...options, accountless: options.accountless ?? "plan-edit" }),
  };
}

export function seatsActForTheirHolder(original: PlanStoreModule): PlanStoreModule {
  return {
    ...original,
    planMemberSeatResult: async (id, token) => {
      const read = await original.planMemberSeatResult(id, token);
      return read.ok && read.seat ? { ok: true, seat: { ...read.seat, userId: null } } : read;
    },
  };
}

/** The ambient read credential a signed-in browser sends beside a Plan seat cookie. */
export async function readCredentialCookie(userId: string, mintedAt: number = Date.now()): Promise<string> {
  const { AUTH_READ_COOKIE, mintAuthReadCredential } = await import("@/lib/authReadCredential.server");
  return `${AUTH_READ_COOKIE}=${encodeURIComponent(mintAuthReadCredential(userId, mintedAt)!)}`;
}
