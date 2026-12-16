"use client";

import Link from "next/link";
import { useEffect, useReducer, useState, useSyncExternalStore, type ReactNode } from "react";

import { idleLookup, readPlanPub, transitionPubLookup } from "@/lib/planPubLookup";
import { useAuth } from "@/components/auth/authContext";
import { useViewerSession } from "@/components/auth/useViewerSession";
import PlanPubReturn, { PlanOpening } from "@/components/plan/PlanPubReturn";
import { canonicalizePlanningIntentVenueId, readPlanningIntent } from "@/lib/planningIntent";
import EmptyState from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import "./planAccountGate.css";
import { deviceAccountOwner, subscribeDeviceIdentity } from "@/lib/deviceAccountIdentity";
import { readDeviceHandle } from "@/lib/identityClaimClient";
import { isComparisonVotePath, planAccountGate, planHandleClaimHref, planSignInHref, planPubReturn, planPubReturnPath } from "@/lib/planAccountGate";
import { keepGuestPlanForSignIn } from "@/lib/planSignIn";
import { parseComparisonVenueIds } from "@/lib/pubComparison";
import { comparisonVoteOptions } from "./comparisonVoteOptions";
import PlanSignInShown from "./PlanSignInShown";
import { trackEvent } from "@/lib/analytics";
import { safeLocalStorage, safeSessionStorage } from "@/lib/safeStorage";

const NO_DEVICE_IDENTITY = "";

function trackComparisonVoteAuthRequest(isVotePath: boolean, isSignedOut: boolean): void {
  if (isVotePath && isSignedOut) trackEvent("plan_shortlist_auth_requested");
}

function readDeviceIdentity(): string {
  return JSON.stringify([deviceAccountOwner(safeLocalStorage()), readDeviceHandle()]);
}

function noDeviceIdentity(): string {
  return NO_DEVICE_IDENTITY;
}

function subscribeNever(): () => void {
  return () => {};
}

function readPlannerPath(): string {
  return `${window.location.pathname}${window.location.search}`;
}

function readIntentSnapshot(): string {
  return JSON.stringify(readPlanningIntent({ cleanupInvalid: false }));
}

function noIntentSnapshot(): string { return "null"; }

function serverPlannerPath(): string {
  return "/plan";
}

function VotePreview({ path }: { path: string }) {
  const comparison = new URL(path, "https://pubmax.invalid").searchParams.get("comparison") ?? "";
  const [names, setNames] = useState<string[]>([]);
  useEffect(() => {
    const ids = parseComparisonVenueIds(comparison.split(","));
    if (!ids || ids.length < 2) return;
    const controller = new AbortController();
    void comparisonVoteOptions(comparison, controller.signal).then((options) => {
      if (controller.signal.aborted || options.length !== ids.length
        || options.some((option, index) => option.venueId !== ids[index])) return;
      const labels = options.map((option) => option.venueName.trim());
      if (labels.every(Boolean) && new Set(labels).size === ids.length) setNames(labels);
    }).catch(() => { /* The vote can still be checked after sign-in. */ });
    return () => controller.abort();
  }, [comparison]);

  return names.length ? <>Choose <strong>{new Intl.ListFormat("en-GB", { type: "disjunction" }).format(names)}</strong>. Your drink order stays private.</>
    : <>You can share the link, see the votes and confirm the pub.</>;
}

function usePlanPubSelection(plannerPath: string, vote: boolean, signedOut: boolean) {
  const linkedPub = vote ? null : planPubReturn(plannerPath);
  const intentRaw = useSyncExternalStore(subscribeNever, vote || linkedPub ? noIntentSnapshot : readIntentSnapshot, noIntentSnapshot);
  const intent = JSON.parse(intentRaw) as ReturnType<typeof readPlanningIntent>;
  const venueId = linkedPub?.venueId ?? intent?.acceptedVenueId;
  const [lookup, dispatch] = useReducer(transitionPubLookup, idleLookup);
  const fromStorage = !linkedPub;
  useEffect(() => {
    if (!venueId || (!fromStorage && !signedOut)) {
      dispatch(idleLookup);
      return;
    }
    dispatch({ phase: "loading", key: venueId });
    const controller = new AbortController();
    void fetch(`/api/venue/${encodeURIComponent(venueId)}`, { signal: controller.signal })
      .then((response) => response.ok ? response.json() : null)
      .then((body) => {
        if (controller.signal.aborted) return;
        const venue = readPlanPub(body);
        if (venue?.name) {
          if (fromStorage && venue.id !== venueId) canonicalizePlanningIntentVenueId(venueId, venue.id);
          dispatch({ phase: "ready", key: venueId, pub: venue });
        } else { dispatch({ phase: "failed", key: venueId }); }
      }).catch(() => { if (!controller.signal.aborted) dispatch({ phase: "failed", key: venueId }); });
    return () => controller.abort();
  }, [venueId, fromStorage, signedOut]);
  const pub = lookup.phase === "ready" && (lookup.key === venueId || lookup.pub.id === venueId) ? lookup.pub : null;
  const pubName = pub?.name;
  const returnPath = planPubReturnPath(plannerPath, intent && pubName && pub ? { ...intent, acceptedVenueId: pub.id } : intent);
  return { pubName, returnPath, loadingPub: fromStorage && venueId && !pubName && !(lookup.phase === "failed" && lookup.key === venueId) };
}

function signInTitle(vote: boolean, pubName: string | undefined): string {
  if (vote) return "Sign in to host the vote";
  return pubName ? `Sign in to add ${pubName}` : "Sign in to plan a crawl";
}

/** The planner opens for an account with a handle. Everyone else gets the one step before it. */
export default function PlanAccountGate({ children, quiet = false, closed = null }: {
  children: ReactNode;
  /** Shown under the step before the planner, for a door that needs no account. */
  closed?: ReactNode;
  /** A second gated part of the same page: it shows nothing until the planner opens. */
  quiet?: boolean;
}) {
  const { user, handle, identityResolved, identityUnavailable, retryIdentity } = useAuth();
  const session = useViewerSession();
  const deviceIdentity = useSyncExternalStore(subscribeDeviceIdentity, readDeviceIdentity, noDeviceIdentity);
  const plannerPath = useSyncExternalStore(subscribeNever, readPlannerPath, serverPlannerPath);
  const vote = isComparisonVotePath(plannerPath);
  const { pubName, returnPath, loadingPub } = usePlanPubSelection(plannerPath, vote, session.signedOut);
  const [deviceOwner, deviceHandle] = deviceIdentity
    ? (JSON.parse(deviceIdentity) as [string | null, string])
    : [null, ""];
  const state = planAccountGate({
    signedIn: session.signedIn,
    signedOut: session.signedOut,
    identityResolved,
    identityUnavailable,
    handle,
    userId: user?.id ?? null,
    deviceOwner,
    deviceHandle,
  });

  // An account switch passes through pending. The open planner stays mounted
  // through it, so it sees the account change and drops the old account's work.
  const [opened, setOpened] = useState(false);
  const [openedOwner, setOpenedOwner] = useState<string | null>(null);
  if (state === "planner" && !opened) setOpened(true);
  if (state === "planner" && user?.id && openedOwner !== user.id) setOpenedOwner(user.id);
  if (state === "planner" || (state === "pending" && opened) || (state === "unavailable" && opened && !!openedOwner && openedOwner === deviceOwner && (!user || user.id === openedOwner))) return <PlanPubReturn>{children}</PlanPubReturn>;
  if (quiet) return null;
  if (state === "pending") return <PlanOpening checkingAccount />;
  if (state === "sign-in" && loadingPub) return <PlanOpening />;
  return (
    <>
    <div className="planAccountGate" role="status">
      {state === "sign-in" ? (
        <>
          {!vote ? <PlanSignInShown /> : null}
          <EmptyState pageHeading title={signInTitle(vote, pubName)}>
            {vote ? <VotePreview key={plannerPath} path={plannerPath} /> : "You’ll get a link for your mates. They can open it without an account."}
          </EmptyState>
          <Button asChild variant="primary" shape="pill">
            <Link<string>
              href={planSignInHref(returnPath)}
              onClick={() => {
                trackComparisonVoteAuthRequest(vote, session.signedOut);
                keepGuestPlanForSignIn(safeLocalStorage(), safeSessionStorage());
              }}
            >
              Sign in
            </Link>
          </Button>
        </>
      ) : state === "claim" ? (
        <EmptyState
          pageHeading
          title={vote ? "Choose a handle to host the vote" : "Choose a handle to plan a crawl"}
          action={
            <Link<string> href={planHandleClaimHref(returnPath)}>Choose a handle</Link>
          }
        />
      ) : (
        <EmptyState
          pageHeading
          title="We couldn't check your account."
          action={
            <button type="button" onClick={retryIdentity}>
              Try again
            </button>
          }
        />
      )}
    </div>
    {closed}
    </>
  );
}
