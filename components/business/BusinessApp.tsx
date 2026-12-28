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
import ClaimPub from "@/components/business/ClaimPub";
import { useBusinessRead } from "@/components/business/useBusinessRead";
import { lazyPanel } from "@/components/map/lazyPanel";
import YouAvatarLink from "@/components/nav/YouAvatarLink";
import { Button } from "@/components/ui/button";
import Screen from "@/components/ui/screen";
import type { BusinessPub } from "@/lib/businessPubs";
import { BUSINESS_PATH } from "@/lib/businessRoute";
import { loginPageHasSessionHint } from "@/lib/loginPageFraming";
import { readPubCode } from "@/lib/pubRewards";

import "./business.css";

const BusinessRequests = lazyPanel(() => import("@/components/business/BusinessRequests"), "Business requests did not load.", <p role="status">Loading requests…</p>);

const CLAIM_CHECK_MS = 60_000;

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
  const { data, failed, refresh } = useBusinessRead<{ pubs: BusinessPub[]; canReviewClaims: boolean }>("/api/business/pubs", CLAIM_CHECK_MS);
  const [scanned] = useState(scannedCode);
  const [reviewing, setReviewing] = useState(() => !scanned && !new URLSearchParams(window.location.search).has("section"));
  useEffect(preloadBusinessSection, []);

  if (!data || (data.canReviewClaims && failed)) {
    return failed ? (
      <div className="businessWait" role="status">
        <p>We could not load your pubs just now.</p>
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

function OperatorPubs({ data, refresh, scanned }: { data: { pubs: BusinessPub[] }; refresh: () => void; scanned: string }) {
  const [chosen, setChosen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const running = data.pubs.filter((pub) => pub.state === "verified");
  const waiting = data.pubs.filter((pub) => pub.state === "pending");
  const refused = data.pubs.filter((pub) => pub.state === "rejected" || pub.state === "revoked");
  const pub = running.find((row) => row.venueId === chosen) ?? running[0];
  const sent = () => {
    setAdding(false);
    refresh();
  };

  if (adding || (!pub && waiting.length === 0)) {
    return <ClaimPub refused={refused} onSent={sent} onCancel={adding ? () => setAdding(false) : undefined} />;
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
          lede="This page opens on its own as soon as we say yes."
          secondary={addPub}
        />
      </div>
    );
  }
  return (
    <>
      <BusinessSections key={pub.venueId} pub={pub} pubs={running} scanned={scanned} onChoose={setChosen} />
      <footer className="businessFoot">
        {waiting.length > 0 ? <p>We’re still checking {waitingLine}.</p> : null}
        {addPub}
      </footer>
    </>
  );
}
