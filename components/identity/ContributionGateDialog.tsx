"use client";

import Link from "next/link";
import type { Route } from "next";
import { createPortal } from "react-dom";
import {
  useCallback,
  useEffect,
  useReducer,
  useRef,
  useState,
  type SetStateAction,
} from "react";

import { useAuth } from "@/components/auth/AuthProvider";
import SignInButton from "@/components/auth/SignInButton";
import type { AccountAuthSnapshot } from "@/lib/accountBoundFetch";
import { HANDLE_CLAIM_NEXT } from "@/lib/authRedirect";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import {
  CONTRIBUTION_HANDLE_REFUSAL,
  type ContributionGateStatus,
} from "@/lib/contributionGateStatus";
import { useDismissOnEscape } from "@/lib/useDismissOnEscape";
import { useFocusTrap } from "@/lib/useFocusTrap";
import { trackEvent } from "@/lib/analytics";
import type { VenueContactContract } from "@/lib/venueTruth";
import { Button } from "@/components/ui/button";

import "./contributionGate.css";

/** The dialog answers the gate, so it speaks the gate's own vocabulary. */
export type ContributionGateDialogMode = ContributionGateStatus;
export type ContributionGatePurpose = "contribution" | "table_request" | "deal";
type TableRequestGateContext = Readonly<{
  venueName: string;
  contacts: VenueContactContract;
}>;

function TableRequestAlternatives({
  tableRequest,
}: {
  tableRequest?: TableRequestGateContext;
}): React.JSX.Element | null {
  const contacts = tableRequest?.contacts;
  const venueName = tableRequest?.venueName;
  if (!contacts || !venueName) return null;

  return (
    <>
      {contacts.bookingHref ? (
        <p>
          <Button variant="secondary" asChild><a href={contacts.bookingHref}>Open {venueName}&apos;s booking page</a></Button>
        </p>
      ) : null}
      {contacts.emailHref || contacts.phoneHref ? (
        <p>
          Contact the pub directly:{" "}
          {contacts.emailHref ? <Button variant="secondary" asChild><a href={contacts.emailHref}>Email {venueName}</a></Button> : null}
          {contacts.emailHref && contacts.phoneHref ? ", " : null}
          {contacts.phoneHref ? <Button variant="secondary" asChild><a href={contacts.phoneHref}>Call {venueName}</a></Button> : null}
        </p>
      ) : null}
      {!contacts.bookingHref && !contacts.emailHref && !contacts.phoneHref && contacts.websiteHref ? (
        <p>
          <Button variant="secondary" asChild><a href={contacts.websiteHref}>Visit {venueName}&apos;s website</a></Button> for contact details.
        </p>
      ) : null}
    </>
  );
}

type ContributionGateDialogProps = {
  mode: ContributionGateDialogMode;
  purpose?: ContributionGatePurpose;
  tableRequest?: TableRequestGateContext;
  error: string | null;
  onClose: () => void;
  returnTo?: Route;
};

export function ContributionGateDialog({
  mode,
  purpose = "contribution",
  tableRequest,
  error,
  onClose,
  returnTo,
}: ContributionGateDialogProps): React.JSX.Element {
  const claimHref = returnTo
    ? `${HANDLE_CLAIM_NEXT}?returnTo=${encodeURIComponent(returnTo)}` as Route
    : HANDLE_CLAIM_NEXT;
  // A blocking dialog owes a keyboard way out. This one had a close button and
  // nothing else, so a reader who reached it with the keyboard had to tab to
  // the end of the dialog to leave.
  useDismissOnEscape(true, onClose, undefined, false, false, true);
  // It declares itself modal, so it has to BE one (review finding CMP-5): the
  // page behind goes inert, Tab cycles inside, focus lands in the dialog
  // rather than staying on the control that opened it, and goes back there
  // when it closes (the trap restores it).
  const dialogRef = useRef<HTMLElement | null>(null);
  useFocusTrap(true, dialogRef, "strict-modal");
  useEffect(() => {
    dialogRef.current?.focus({ preventScroll: true });
  }, []);
  const dialog = (
    <div className="contributionGateBackdrop" role="presentation">
      <section
        ref={dialogRef}
        className="contributionGate"
        role="dialog"
        aria-modal="true"
        aria-labelledby="contribution-gate-title"
        tabIndex={-1}
      >
        {mode === "sign_in_required" ? (
          <>
            <p className="contributionGateEyebrow">Account needed</p>
            <h2 id="contribution-gate-title">
              {purpose === "table_request" ? "Sign in to send a table request" : "Sign in to contribute"}
            </h2>
            {purpose === "table_request" ? (
              <>
                <p>
                  Sign in to send a free table request. The pub can reply to you.
                  This does not confirm a booking or take payment.
                </p>
                <TableRequestAlternatives tableRequest={tableRequest} />
              </>
            ) : purpose === "deal" ? (
              <p>Sign in to report a deal. The deal shows its report date, not your handle.</p>
            ) : (
              <p>
                Contributions show your public handle, so you need an account
                first. Email sign-in works even when Google, Apple and
                Microsoft are unavailable.
              </p>
            )}
            <SignInButton next={returnTo ? claimHref : undefined} />
          </>
        ) : (
          <>
            <p className="contributionGateEyebrow">Handle needed</p>
            <h2 id="contribution-gate-title">Choose your handle</h2>
            <p>
              {purpose === "table_request"
                ? "Pick a handle before you send a table request."
                : "Pick a handle before you log a price."}
            </p>
            <Link
              className="contributionGatePrimary"
              // eslint-disable-next-line no-restricted-syntax -- a literal dynamic route needs RouteType inference
              href={claimHref}
              onClick={onClose}
            >
              Choose a handle
            </Link>
          </>
        )}
        {error ? (
          <p className="contributionGateError" role="alert">
            {error}
          </p>
        ) : null}
        <button
          type="button"
          className="contributionGateClose"
          onClick={onClose}
        >
          Not now
        </button>
      </section>
    </div>
  );
  // A DIALOG IS THE VIEWPORT'S, NOT ITS OPENER'S. The desktop map drawer this
  // door is opened from is a transformed, filtered box, and a transformed
  // ancestor is the containing block for `position: fixed`, so the backdrop
  // centred itself inside the drawer and put the panel above the viewport with
  // only "Not now" showing (measured at 1440 on this branch and on main). The
  // phone shell never showed it because its sheet is already a body-level
  // portal. Server rendering has no document, so the markup is returned inline
  // there and the surface fence still reads it.
  return typeof document === "undefined"
    ? dialog
    : createPortal(dialog, document.body);
}

export type ContributionActionResult =
  | void
  | Readonly<{
      status: ContributionGateDialogMode;
      error?: string;
    }>;

type PendingContribution = (
  auth: AccountAuthSnapshot,
) => ContributionActionResult | Promise<ContributionActionResult>;

export type AccountScopedDrafts<T> = Readonly<Record<string, T>>;

export function readAccountScopedDraft<T>(
  drafts: AccountScopedDrafts<T>,
  accountId: string | null,
  createDraft: () => T,
): T | null {
  if (!accountId) return null;
  return drafts[accountId] ?? createDraft();
}

export function writeAccountScopedDraft<T>(
  drafts: AccountScopedDrafts<T>,
  accountId: string | null,
  createDraft: () => T,
  next: SetStateAction<T>,
): AccountScopedDrafts<T> {
  if (!accountId) return drafts;
  const current = readAccountScopedDraft(drafts, accountId, createDraft);
  if (!current) return drafts;
  return {
    ...drafts,
    [accountId]:
      typeof next === "function"
        ? (next as (value: T) => T)(current)
        : next,
  };
}

export function useAccountScopedDraft<T>(
  accountId: string | null,
  createDraft: () => T,
): readonly [T | null, (next: SetStateAction<T>) => void, () => void] {
  const [drafts, setDrafts] = useState<AccountScopedDrafts<T>>({});
  const draft = readAccountScopedDraft(drafts, accountId, createDraft);
  const setDraft = useCallback(
    (next: SetStateAction<T>) => {
      setDrafts((current) =>
        writeAccountScopedDraft(current, accountId, createDraft, next),
      );
    },
    [accountId, createDraft],
  );
  const clearDraft = useCallback(() => {
    if (!accountId) return;
    setDrafts((current) => {
      if (!(accountId in current)) return current;
      const next = { ...current };
      delete next[accountId];
      return next;
    });
  }, [accountId]);
  return [draft, setDraft, clearDraft];
}

export type ContributionGateState = {
  userId: string | null;
  mode: ContributionGateDialogMode | null;
  error: string | null;
};

type ContributionGateStateAction =
  | { type: "account_changed"; userId: string | null }
  | { type: "clear"; userId: string | null }
  | {
      type: "show";
      userId: string | null;
      mode: ContributionGateDialogMode;
      error: string | null;
    };

/**
 * The red line under a gate door, or nothing. A door that ASKS a question is
 * not a failure: the gate's own refusal sentence is the same thing the heading
 * and the button already say, and printing it in alarm colours reads as a
 * fault. A sentence the gate did NOT write is something else and still prints.
 * A signed-in reader is told the one thing an expired token needs.
 */
const OWN_REFUSALS: readonly string[] = [CONTRIBUTION_HANDLE_REFUSAL];

export function contributionGateError(
  result: Readonly<{ status: ContributionGateStatus; error?: string }>,
  signedIn: boolean,
): string | null {
  if (result.status === "sign_in_required" && signedIn) {
    return "Your sign-in expired. Sign out, then sign in again.";
  }
  if (OWN_REFUSALS.includes(result.error?.trim() ?? "")) return null;
  return errorMessageFrom(result, "That action could not be completed.");
}

export function contributionGateReducer(
  state: ContributionGateState,
  action: ContributionGateStateAction,
): ContributionGateState {
  if (action.type === "account_changed" || action.type === "clear") {
    return { userId: action.userId, mode: null, error: null };
  }
  if (action.userId !== state.userId) return state;
  return {
    userId: action.userId,
    mode: action.mode,
    error: action.error,
  };
}

export function useContributionGate(purpose: ContributionGatePurpose = "contribution", returnTo?: Route): {
  requestContribution: (action: PendingContribution) => Promise<void>;
  contributionGateDialog: React.JSX.Element | null;
} {
  const {
    user,
    contributionAuth,
    invalidateContributionAuth,
  } = useAuth();
  const userId = user?.id ?? null;
  const [gate, dispatch] = useReducer(contributionGateReducer, {
    userId,
    mode: null,
    error: null,
  });
  if (gate.userId !== userId) {
    dispatch({ type: "account_changed", userId });
  }

  const resetGate = useCallback((nextUserId: string | null) => {
    dispatch({ type: "clear", userId: nextUserId });
  }, []);

  const requestContribution = useCallback(
    async (action: PendingContribution) => {
      dispatch({ type: "clear", userId });
      if (!user || !contributionAuth) {
        trackEvent("contribution_gate", { step: "sign_in_required" });
        dispatch({
          type: "show",
          userId,
          mode: "sign_in_required",
          error: null,
        });
        return;
      }
      const result = await action(contributionAuth);
      if (!result) return;
      if (result.status === "sign_in_required") {
        invalidateContributionAuth(contributionAuth);
      }
      trackEvent("contribution_gate", { step: result.status });
      dispatch({
        type: "show",
        userId,
        mode: result.status,
        error: contributionGateError(result, Boolean(user)),
      });
    },
    [contributionAuth, invalidateContributionAuth, user, userId],
  );

  return {
    requestContribution,
    contributionGateDialog:
      gate.userId === userId && gate.mode ? (
        <ContributionGateDialog
          key={gate.mode}
          mode={gate.mode}
          purpose={purpose}
          returnTo={returnTo}
          error={gate.error}
          onClose={() => resetGate(userId)}
        />
      ) : null,
  };
}
