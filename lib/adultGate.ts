/**
 * THE ONE ADULT GATE. Only opt-in dating asks the 18+ question. Prices, photo
 * walls, check-ins, table requests, Social and Pal ask no age question.
 *
 * It imports one pure leaf (`londonCalendarDate`) and nothing else.
 * `lib/socialLaunch.ts` re-exports each name, and it is the flag module that
 * depends on the gate, never the other way round.
 */

import { londonCalendarDate } from "@/lib/privateIdentity";

/** Self-asserted 18+ from a stored date of birth (London calendar day). */
export function isAdultDateOfBirth(
  dateOfBirth: string,
  now: number = Date.now(),
): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateOfBirth.trim());
  if (!match) return false;
  const birthYear = Number(match[1]);
  const birthMonth = Number(match[2]);
  const birthDay = Number(match[3]);
  const today = londonCalendarDate(now);
  const [todayYear, todayMonth, todayDay] = today.split("-").map(Number);
  if (todayYear === undefined || todayMonth === undefined || todayDay === undefined) return false;
  let age = todayYear - birthYear;
  if (todayMonth < birthMonth || (todayMonth === birthMonth && todayDay < birthDay)) {
    age -= 1;
  }
  return age >= 18;
}

/**
 * The two things an account may have said about its own age. Both are
 * optional, and BOTH being absent is a real third answer: nobody has asked yet.
 */
export type AccountAdultEvidence = {
  /** From the private identity row, when the account has one. */
  dateOfBirth?: string | null;
  /** When the account tapped "I'm 18 or over" (migration 0103). */
  adultSelfAssertedAt?: string | null;
};

/** A recorded assertion is a real instant somebody tapped, or it is nothing. */
export function isRecordedAdultAssertion(
  assertedAt: string | null | undefined,
): boolean {
  if (typeof assertedAt !== "string") return false;
  const stamp = assertedAt.trim();
  return stamp !== "" && Number.isFinite(Date.parse(stamp));
}

/**
 * THE ONE adult gate. Captain decision 2026-08-10: an account that says it is
 * 18 or over is taken at its word, so a recorded self-assertion passes.
 *
 * A stored date of birth still DECIDES when there is one, in both directions:
 * an assertion may answer the age question when nobody has answered it, and it
 * may never overturn an answer the account already gave. Otherwise a person who
 * told us they were 15 could tap their way past their own answer. Date edits
 * follow `dateOfBirthEditOverturnsMinor`.
 */
export function accountIsAdult(
  evidence: AccountAdultEvidence,
  now: number = Date.now(),
): boolean {
  const dateOfBirth = evidence.dateOfBirth?.trim() ?? "";
  if (dateOfBirth) return isAdultDateOfBirth(dateOfBirth, now);
  return isRecordedAdultAssertion(evidence.adultSelfAssertedAt);
}

/**
 * Whether saving `next` over a stored date of birth would make an account that
 * said it was under 18 pass this gate. Every other correction stays open, so an
 * honest typo can still be fixed. A stored date that is not a date counts as
 * under 18, so a bad row fails closed.
 */
export function dateOfBirthEditOverturnsMinor(
  stored: string | null | undefined,
  next: string,
  now: number = Date.now(),
): boolean {
  const current = stored?.trim() ?? "";
  if (!current) return false;
  return !isAdultDateOfBirth(current, now) && isAdultDateOfBirth(next, now);
}
