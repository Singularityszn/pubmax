"use client";

import type { Route } from "next";
import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";

import { useAuth } from "@/components/auth/AuthProvider";
import { useViewerSession } from "@/components/auth/useViewerSession";
import SignInScene from "@/components/auth/SignInScene";
import PubmaxxWordmark from "@/components/brand/PubmaxxWordmark";
import BusinessSections, { preloadBusinessSection } from "@/components/business/BusinessSections";
import BusinessTalk from "@/components/business/BusinessTalk";
import BusinessWelcome from "@/components/business/BusinessWelcome";
import ClaimPub, { PubsRefused, PubsWaiting } from "@/components/business/ClaimPub";
import { useBusinessRead } from "@/components/business/useBusinessRead";
import { lazyPanel } from "@/components/map/lazyPanel";
import YouAvatarLink from "@/components/nav/YouAvatarLink";
import { Button } from "@/components/ui/button";
import Screen from "@/components/ui/screen";
import type { BusinessPub } from "@/lib/businessPubs";
import { PRO_PLAN } from "@/lib/businessPlan";
import { BUSINESS_PATH } from "@/lib/businessRoute";
import { loginPageHasSessionHint } from "@/lib/loginPageFraming";
import type { Shift } from "@/lib/pubStaff";
import { readPubCode } from "@/lib/pubRewards";

import "./business.css";

const BusinessRequests = lazyPanel(() => import("@/components/business/BusinessRequests"), "Business requests did not load.", <p role="status">Loading requests…</p>);

const BusinessStaff = lazyPanel(() => import("@/components/business/BusinessStaff"), "Staff did not load.", <p role="status">Checking staff…</p>);

const CLAIM_CHECK_MS = 30_000;
type Pubs = { pubs: BusinessPub[]; canReviewClaims: boolean; shifts?: Shift[] };

const subscribeToNothing = () => () => {};

/** The code a guest's QR carried here. Browser only: the signed-out page renders on the server too. */
function scannedCode(): string {
  return readPubCode(new URLSearchParams(window.location.search).get("code")) ?? "";
}

function hasStoredSession(): boolean {
  try {
    return loginPageHasSessionHint({ storageKeys: Object.keys(window.localStorage) });
  } catch {
    return false;
  }
}

function doorHref(mode: "signin" | "signup", code: string): Route {
  return `/login?mode=${mode}&from=${encodeURIComponent(code ? `${BUSINESS_PATH}?code=${code}` : BUSINESS_PATH)}` as Route;
}

export default function BusinessApp() {
  const { session, accountRevision } = useAuth();
  const { signedOut, unresolved } = useViewerSession();
  // This device may hold a session, so wait for the account in place of the welcome.
  const sessionHinted = useSyncExternalStore(subscribeToNothing, hasStoredSession, () => false);
  const welcome = signedOut || (unresolved && !sessionHinted);
  const code = useSyncExternalStore(subscribeToNothing, scannedCode, () => "");
  return (
    <div className="businessApp">
      <header className="businessBar">
        <PubmaxxWordmark />
        <span>for Business</span>
        {welcome ? <Link<string> className="businessLink businessSignIn" href={doorHref("signin", code)}>Sign in</Link> : <YouAvatarLink />}
      </header>
      <main id="main" className="businessMain">
        {welcome ? <BusinessWelcome signUp={doorHref("signup", code)} />
          : session ? <MyPubs key={`${session.user.id}:${accountRevision}`} />
          : <p className="businessWait" role="status">Opening your pub…</p>}
        {welcome ? null : <BusinessTalk />}
      </main>
    </div>
  );
}

function MyPubs() {
  const { data, failed, refresh } = useBusinessRead<Pubs>("/api/business/pubs", CLAIM_CHECK_MS);
  const [scanned] = useState(scannedCode);
  const [reviewing, setReviewing] = useState(() => !scanned && !new URLSearchParams(window.location.search).has("section"));
  useEffect(preloadBusinessSection, []);

  if (!data || ((data.canReviewClaims || data.shifts?.length) && failed)) {
    return failed ? (
      <div className="businessWait" role="status">
        <p>We couldn&apos;t load your pubs.</p>
        <Button shape="pill" type="button" variant="secondary" onClick={refresh}>Try again</Button>
      </div>
    ) : <p className="businessWait" role="status">Opening your pub…</p>;
  }

  if (data.canReviewClaims && reviewing) {
    return <BusinessRequests onExit={() => setReviewing(false)} />;
  }
  return (
    <>
      {data.canReviewClaims && (
        <button type="button" className="businessLink" onClick={() => setReviewing(true)}>Business requests</button>
      )}
      <OperatorPubs data={data} refresh={refresh} scanned={scanned} />
    </>
  );
}

function OperatorPubs({ data, refresh, scanned }: { data: Pubs; refresh: () => void; scanned: string }) {
  const [chosen, setChosen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [again, setAgain] = useState<BusinessPub | null>(null);
  const [team, setTeam] = useState<string | null>(null);
  const [onShift, setOnShift] = useState(false);
  const running = data.pubs.filter((pub) => pub.state === "verified");
  const waiting = data.pubs.filter((pub) => pub.state === "pending");
  const refused = data.pubs.filter((pub) => pub.state === "rejected" || pub.state === "revoked");
  const pub = running.find((row) => row.venueId === chosen) ?? running[0];
  const leaveClaim = () => {
    setAdding(false);
    setAgain(null);
  };
  const retry = (row: BusinessPub) => {
    setAgain(row);
    setAdding(true);
  };
  const sent = () => {
    leaveClaim();
    refresh();
  };

  if (pub && team === pub.venueId) return <BusinessStaff key={pub.venueId} pub={pub} onClose={() => setTeam(null)} />;
  if (!adding && data.shifts?.length && (onShift || (!pub && !waiting.length))) {
    return <BusinessStaff shifts={data.shifts} refresh={refresh}
      onClaim={!pub && !waiting.length ? () => setAdding(true) : undefined} onClose={pub || waiting.length ? () => setOnShift(false) : undefined} />;
  }
  const shifts = data.shifts?.length
    ? <button type="button" className="businessLink" onClick={() => setOnShift(true)}>Your shifts</button> : null;
  if (adding || (!pub && waiting.length === 0)) {
    return <ClaimPub refused={refused} again={again} onSent={sent} onCancel={adding ? leaveClaim : undefined} />;
  }
  const waitingLine = waiting.map((row) => row.name).join(" and ");
  const addPub = <button type="button" className="businessLink" onClick={() => setAdding(true)}>Add another pub</button>;
  if (!pub) {
    return (
      <div className="businessWelcome">
        <SignInScene />
        <Screen
          as="div"
          title={`We’re checking you run ${waitingLine}`}
          secondary={addPub}
          actionsAfterContent
        >
          <PubsWaiting pubs={waiting} />
          <PubsRefused pubs={refused} onRetry={retry} />
        </Screen>
        {shifts}
      </div>
    );
  }
  return (
    <>
      <BusinessSections key={pub.venueId} pub={pub} pubs={running} scanned={scanned} onChoose={setChosen} />
      <footer className="businessFoot">
        <p>
          <strong>Your plan: {PRO_PLAN.name}</strong>, £{PRO_PLAN.monthly} a month for each pub. You pay nothing now, and no end date is set. We ask before we charge you.
        </p>
        <PubsWaiting pubs={waiting} />
        <PubsRefused pubs={refused} onRetry={retry} />
        <button type="button" className="businessLink" onClick={() => setTeam(pub.venueId)}>Manage staff</button>
        {shifts}
        {addPub}
      </footer>
    </>
  );
}
