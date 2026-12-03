import type { Page } from "@playwright/test";

import { accountForBearer } from "./authDoubles";

// An invite reply needs a verified account with a handle. The keyless e2e
// server cannot verify the doubled bearer, so a spec that replies answers both
// RSVP writes in the page, the way the server does: no account is a 401, and a
// reply is keyed to the account and named by its handle. The route contract
// itself is proven in __tests__/planInviteRsvpModerationRoute.test.ts.
//
// Before a reply, a signed-in browser with no member cookie asks the account
// recovery PATCH on the Plan session. That route verifies the account too, so
// it is answered as it answers an account that holds no seat yet.

type Guest = { id: string; displayName: string; status: "going" | "maybe" };

export type InviteRsvpPost = { path: string; account: string | null; body: Record<string, unknown> };

export type InviteRsvpDouble = {
  /** Every RSVP write the page sent, in order. */
  posts: InviteRsvpPost[];
};

const RSVP_WRITE = /\/api\/(?:invite\/[^/]+\/rsvp|plans\/[^/]+\/invite-rsvp)$/;
const PLAN_SESSION = /\/api\/plans\/[^/]+\/session$/;
const DOUBLED_MEMBER_TOKEN = "e2e0".repeat(16);

export async function answerInviteRsvpAsAccount(page: Page): Promise<InviteRsvpDouble> {
  const posts: InviteRsvpPost[] = [];
  const guests = new Map<string, Guest>();
  await page.route(RSVP_WRITE, async (route) => {
    const request = route.request();
    if (request.method() !== "POST") {
      await route.fallback();
      return;
    }
    const account = accountForBearer(await request.headerValue("authorization"));
    const body = (request.postDataJSON() ?? {}) as Record<string, unknown>;
    posts.push({ path: new URL(request.url()).pathname, account: account?.id ?? null, body });
    if (!account) {
      await route.fulfill({ status: 401, json: { error: "Sign in to reply.", code: "UNAUTHENTICATED" } });
      return;
    }
    const isUpdate = guests.has(account.id);
    if (body.status === "declined") guests.delete(account.id);
    else guests.set(account.id, { id: `rsvp-${account.id}`, displayName: `@${account.handle}`, status: body.status as Guest["status"] });
    const list = [...guests.values()];
    await route.fulfill({
      status: 200,
      json: {
        summary: {
          counts: {
            going: list.filter((guest) => guest.status === "going").length,
            maybe: list.filter((guest) => guest.status === "maybe").length,
          },
          guests: list,
        },
        isUpdate,
        ...(body.status === "going"
          ? { memberToken: DOUBLED_MEMBER_TOKEN, role: "guest", collaborationAuthorized: true }
          : {}),
      },
    });
  });
  await page.route(PLAN_SESSION, async (route) => {
    const request = route.request();
    if (request.method() !== "PATCH") {
      await route.fallback();
      return;
    }
    const account = accountForBearer(await request.headerValue("authorization"));
    await route.fulfill(
      account
        ? { status: 404, json: { error: "No Plan membership was found for this account.", code: "PLAN_ACCOUNT_MEMBERSHIP_NOT_FOUND" } }
        : { status: 401, json: { error: "Sign in to restore this Plan.", code: "UNAUTHENTICATED" } },
    );
  });
  return { posts };
}
