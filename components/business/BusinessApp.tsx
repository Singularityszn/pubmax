"use client";

import type { Route } from "next";
import Link from "next/link";
import { useState, useSyncExternalStore } from "react";

import { useAuth } from "@/components/auth/AuthProvider";
import { useViewerSession } from "@/components/auth/useViewerSession";
import SignInScene from "@/components/auth/SignInScene";
import PubmaxxWordmark from "@/components/brand/PubmaxxWordmark";
import BusinessToday from "@/components/business/BusinessToday";
import ClaimPub from "@/components/business/ClaimPub";
import { useBusinessRead } from "@/components/business/useBusinessRead";
import YouAvatarLink from "@/components/nav/YouAvatarLink";
import { Button } from "@/components/ui/button";
import Screen from "@/components/ui/screen";
import type { BusinessPub } from "@/lib/businessPubs";
import { BUSINESS_PATH } from "@/lib/businessRoute";
import { readPubCode } from "@/lib/pubRewards";

import "./business.css";

const CLAIM_CHECK_MS = 60_000;

const subscribeToNothing = () => () => {};

/** The code a guest's QR carried here. Browser only: the signed-out page renders on the server too. */
function scannedCode(): string {
  return readPubCode(new URLSearchParams(window.location.search).get("code")) ?? "";
}

function signInHref(code: string): Route {
  return `/login?mode=signin&from=${encodeURIComponent(code ? `${BUSINESS_PATH}?code=${code}` : BUSINESS_PATH)}` as Route;
}

export default function BusinessApp() {
  const { session, accountRevision } = useAuth();
  const { signedOut } = useViewerSession();
  const code = useSyncExternalStore(subscribeToNothing, scannedCode, () => "");
  return (
    <div className="businessApp">
      <header className="businessBar">
        <PubmaxxWordmark />
        <span>for Business</span>
        {signedOut ? null : <YouAvatarLink />}
      </header>
      <main id="main" className="businessMain">
        {signedOut ? (
          <div className="businessWelcome">
            <SignInScene />
            <Screen
              as="div"
              title="See who wants to come to your pub"
              lede="Get table requests as they arrive. See how many people look you up, ask the way and plan a night with you."
            >
              <div className="businessWelcomeAction">
                <Button asChild size="large" shape="pill" data-primary-action="">
                  <Link<string> href={signInHref(code)}>Sign in</Link>
                </Button>
              </div>
            </Screen>
          </div>
        ) : session ? <MyPubs key={`${session.user.id}:${accountRevision}`} />
          : <p className="businessWait" role="status">Opening your pub…</p>}
      </main>
    </div>
  );
}

function MyPubs() {
  const { data, failed, refresh } = useBusinessRead<{ pubs: BusinessPub[] }>("/api/business/pubs", CLAIM_CHECK_MS);
  const [chosen, setChosen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [scanned] = useState(scannedCode);

  if (!data) {
    return failed ? (
      <div className="businessWait" role="status">
        <p>We could not load your pubs just now.</p>
        <Button shape="pill" type="button" variant="secondary" onClick={refresh}>Try again</Button>
      </div>
    ) : <p className="businessWait" role="status">Opening your pub…</p>;
  }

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
      <BusinessToday key={pub.venueId} pub={pub} pubs={running} scanned={scanned} onChoose={setChosen} />
      <footer className="businessFoot">
        {waiting.length > 0 ? <p>We’re still checking {waitingLine}.</p> : null}
        <Link className="businessLink" href={`/pubs/${pub.venueId}`} target="_blank">See your page</Link>
        {addPub}
      </footer>
    </>
  );
}
