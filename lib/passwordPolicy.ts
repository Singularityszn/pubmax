// What a PUBMAXX password must be, and the words we use to say so.
//
// ONE module owns this, because three surfaces ask the same question and a
// second copy of the rules is how a hint comes to promise something the check
// refuses: the login form (`components/auth/HandlePasswordSignIn.tsx`), the
// create/change form (`components/auth/SetAccountPassword.tsx`) and the
// sign-in route (`app/api/auth/handle-password/route.ts`).
//
// The module is PURE - no server imports, no browser imports - so both halves
// read the same table.
//
// CREATION and SIGN-IN are two questions. `PASSWORD_RULES` governs what a
// person may CREATE. Sign-in applies the length floor alone: a password that
// predates a rule is still that account's password, and refusing it at our own
// door would lock an owner out of the account rather than protect it. The
// character rules are enforced where the password is chosen.

export const MIN_PASSWORD_LENGTH = 8;

/** One line under the field, shown before anybody types. */
export const PASSWORD_HINT =
  "At least 8 characters, with one capital letter, one number and one special character.";

/** The single line a refused password gets. Same words as the hint. */
const PASSWORD_POLICY_ERROR =
  "Use at least 8 characters, with one capital letter, one number and one special character.";

/** Sign-in says nothing about WHICH half was wrong. */
export const HANDLE_PASSWORD_GENERIC_ERROR = "Handle or password is wrong.";

/**
 * Change-password failure with no known cause: a dropped connection, a refused
 * write. A failure that HAS a cause says it (below), because "Try again" over a
 * wrong current password sends the reader round the same loop.
 */
export const PASSWORD_CHANGE_GENERIC_ERROR =
  "Could not change your password. Try again.";

/**
 * The reader is signed in and typing their own password, so naming the wrong
 * field leaks nothing: the verify route is rate limited and refuses a caller
 * with no session before it reads the body. The route sends this only with
 * CURRENT_PASSWORD_WRONG_CODE, when GoTrue itself refused the password. Every
 * other refusal keeps the generic line.
 */
export const PASSWORD_CURRENT_WRONG_ERROR = "That is not your current password.";

export function passwordSavedBeforeFailure(body: unknown): boolean {
  if (!body || typeof body !== "object" || !("details" in body)) return false;
  const details = body.details;
  return !!details && typeof details === "object" &&
    "passwordSaved" in details && details.passwordSaved === true;
}

export const CURRENT_PASSWORD_WRONG_CODE = "CURRENT_PASSWORD_WRONG";

const PASSWORD_UNCHANGED_ERROR =
  "That is your current password. Pick a different one.";

export const PASSWORD_CURRENT_MISSING_ERROR = "Enter your current password.";

/**
 * What a refused `updateUser({ password })` says. GoTrue answers a password
 * that matches the current one with `same_password` and one that fails its own
 * strength rules with `weak_password`. Anything else is the generic line.
 */
export function passwordUpdateErrorMessage(error: {
  code?: string | null;
  message?: string | null;
}): string {
  const code = error.code ?? "";
  const message = (error.message ?? "").toLowerCase();
  if (code === "same_password" || /different from the old password/.test(message)) {
    return PASSWORD_UNCHANGED_ERROR;
  }
  if (code === "weak_password") return PASSWORD_POLICY_ERROR;
  return PASSWORD_CHANGE_GENERIC_ERROR;
}

type PasswordRuleId = "length" | "capital" | "number" | "special";

type PasswordRule = {
  id: PasswordRuleId;
  /** The tick's own label. Reads on its own, because a tick is read on its own. */
  label: string;
  test: (value: string) => boolean;
};

export const PASSWORD_RULES: readonly PasswordRule[] = [
  {
    id: "length",
    label: `${MIN_PASSWORD_LENGTH} characters or more`,
    test: (value) => value.length >= MIN_PASSWORD_LENGTH,
  },
  {
    id: "capital",
    label: "One capital letter",
    test: (value) => /\p{Lu}/u.test(value),
  },
  {
    id: "number",
    label: "One number",
    test: (value) => /\p{Nd}/u.test(value),
  },
  {
    // Anything that is neither a letter nor a number. A wider net than a fixed
    // symbol list, which would refuse a symbol somebody's keyboard offers.
    id: "special",
    label: "One special character",
    test: (value) => /[^\p{L}\p{N}]/u.test(value),
  },
];

export type PasswordRuleResult = {
  id: PasswordRuleId;
  label: string;
  met: boolean;
};

/** Per-rule state for the live ticks. Order matches the hint. */
export function passwordRuleResults(value: string): PasswordRuleResult[] {
  return PASSWORD_RULES.map((rule) => ({
    id: rule.id,
    label: rule.label,
    met: rule.test(value),
  }));
}

export type PasswordCheck =
  | { ok: true }
  | { ok: false; failed: PasswordRuleId[]; message: string };

/** The one check both halves run before a password is accepted. */
export function checkPassword(value: unknown): PasswordCheck {
  const password = typeof value === "string" ? value : "";
  const failed = PASSWORD_RULES.filter((rule) => !rule.test(password)).map(
    (rule) => rule.id,
  );
  return failed.length === 0
    ? { ok: true }
    : { ok: false, failed, message: PASSWORD_POLICY_ERROR };
}
