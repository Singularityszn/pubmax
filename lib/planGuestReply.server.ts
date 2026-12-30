import "server-only";

import { cleanCrewName } from "@/lib/crew";
import type { RsvpStatus } from "@/lib/planInvite";
import { rsvpStore } from "@/lib/planInviteRsvpStore";
import { PLAN_MEMBER_SESSION_MAX_AGE_SECONDS } from "@/lib/planMemberCapability";
import { hashActor } from "@/lib/supabase";

// A reply with just a first name. It puts a name on the guest list and grants
// nothing else: the seat's token never leaves the server, so voting, changing
// the Plan and messaging still need an account. The browser keeps one random
// id in a cookie that scripts cannot read, so a changed reply edits its own row.

const GUEST_COOKIE = "pubmax_guest";
const GUEST_ID = /^[0-9a-f]{32}$/;

/** The name the guest list shows, or null. A handle starts with `@`, so a guest name never can. */
export function cleanGuestName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = cleanCrewName(value.replace(/[@＠﹫\u200B\u200E\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, ""));
  return /[\p{L}\p{N}]/u.test(name) ? name : null;
}

export function readGuestId(request: Request): string | null {
  const pair = request.headers.get("cookie")?.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${GUEST_COOKIE}=`));
  const id = pair?.slice(GUEST_COOKIE.length + 1) ?? "";
  return GUEST_ID.test(id) ? id : null;
}

/** Scoped to the Plan, so one browser's replies cannot be linked across Plans. */
function guestSubmitterHash(planId: string, guestId: string): string {
  return hashActor(`guest:${planId}:${guestId}`);
}

/** This browser's random id, and the way to keep it. A save with no account is tied to it too. */
export function guestBrowser(request: Request): { id: string; remember: (response: Response) => Response } {
  const id = readGuestId(request) ?? crypto.randomUUID().replaceAll("-", "");
  return {
    id,
    remember(response) {
      const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
      response.headers.append(
        "Set-Cookie",
        `${GUEST_COOKIE}=${id}; Path=/api; HttpOnly; SameSite=Lax; Max-Age=${PLAN_MEMBER_SESSION_MAX_AGE_SECONDS}${secure}`,
      );
      return response;
    },
  };
}

export function guestReplier(request: Request, planId: string): { submitterHash: string; remember: (response: Response) => Response } {
  const browser = guestBrowser(request);
  return { submitterHash: guestSubmitterHash(planId, browser.id), remember: browser.remember };
}

/**
 * Call after an account's reply is saved. The first-name reply this browser
 * left earlier goes, so nobody is listed twice. Returns what that reply was. A
 * failure here leaves the name for the next reply or the host to remove, and
 * never undoes the reply the person just sent.
 */
export async function retireGuestReply(request: Request, planId: string): Promise<RsvpStatus | null> {
  const guestId = readGuestId(request);
  if (!guestId) return null;
  try {
    return await rsvpStore().retire(planId, guestSubmitterHash(planId, guestId));
  } catch (error) {
    console.error("[invite-rsvp] guest reply not retired:", error instanceof Error ? error.message : error);
    return null;
  }
}
