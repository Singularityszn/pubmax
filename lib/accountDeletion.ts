// What deleting a PUBMAXX account means, in ONE place.
//
// `lib/accountDeletion.server.ts` owns deletion order and failure handling.
//
// This module owns the WORDS, because a person deleting an account is owed an
// accurate account of what happens, and a second copy of that list would drift
// away from the implementation it describes.

import { ANON_HANDLE_LABEL } from "@/lib/pintDropShared";

/** What the delete takes off PUBMAXX. Each line is one thing the delete trigger removes from the app. */
export const ACCOUNT_DELETION_LEAVES: readonly string[] = [
  "Your sign-in. You will not be able to sign in with it again.",
  "Your profile, with your profile photo and cover photos. Your profile link stops working.",
  "Your Social posts, comments, quotes and stories, with their photos and videos.",
  "Your follows, cheers, reposts and saves, and the photos you added to pub walls.",
  "Your memories, with every Moment and photo in them.",
  "Your saved lists, your check-ins and your Pubs to try list.",
  "The words and photos you sent in messages. The people you talked to see Deleted user.",
  "Your places in plans, crews and leagues.",
  "The details on your card: display name, bio, favourite drink, interests and workplace.",
];

/** What the delete keeps, and why. Each line is a deliberate design decision. */
export const ACCOUNT_DELETION_STAYS: readonly string[] = [
  "Your handle stays reserved, so nobody else can take it.",
  `The prices you logged stay on the map. Your handle comes off them and they read as from ${ANON_HANDLE_LABEL}.`,
  "The rounds you paid for stay in each Round, so everyone's share still adds up. Your name reads as Deleted user.",
  "A founding member number stays yours. It is never given to anybody else.",
  "Reports you made, and reports about you, stay with our moderators.",
  "We keep a private copy of your account and what you posted. Only we can read it. We use it for safety, abuse and legal requests.",
];

/** The heading over the whole control, signed in. */
export const ACCOUNT_DELETION_TITLE = "Delete your account";

/** One line under the heading, before the reader opens the confirm step. */
export const ACCOUNT_DELETION_LEDE =
  "This removes your account from PUBMAXX. It cannot be undone.";

/** The control that opens the confirm step. */
export const ACCOUNT_DELETION_OPEN_LABEL = "Delete account";

/** The control that performs the delete. */
export const ACCOUNT_DELETION_CONFIRM_LABEL = "Delete my account";

/** The way back out of the confirm step. */
export const ACCOUNT_DELETION_CANCEL_LABEL = "Keep my account";

/** Said while the request is in flight. */
export const ACCOUNT_DELETION_BUSY_LINE = "Deleting your account.";

/** Said once the account is gone, before the sign-out lands. */
export const ACCOUNT_DELETION_DONE_LINE =
  "Your account is deleted. Signing you out of this device.";

/** Said when the request could not be sent or the server could not answer. */
export const ACCOUNT_DELETION_FAILED_LINE =
  "Your account could not be deleted. Try again.";

/** Said when the browser session went away before the request could be signed. */
export const ACCOUNT_DELETION_SESSION_LINE =
  "Sign in again, then delete your account.";

/**
 * How a delete ended.
 *
 * `already-gone` is a SUCCESS and not an error: a second DELETE from a browser
 * that did not see the first answer must not tell somebody their account is
 * still here. The route answers it 410 Gone with `deleted: true`, so the body
 * says the same thing while the status says nothing was written this time.
 */
export type AccountDeletionOutcome = "deleted" | "already-gone" | "unavailable";

/** Whether an outcome means the account is gone, either way it got there. */
export function accountIsDeleted(outcome: AccountDeletionOutcome): boolean {
  return outcome === "deleted" || outcome === "already-gone";
}
