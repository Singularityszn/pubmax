"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import Screen from "@/components/ui/screen";
import { isAuthResponseFragment } from "@/lib/authRedirect";
import { emailSignInLink } from "@/lib/emailSignInLink";
import "./passwordRecovery.css";

type LinkState = "checking" | "ready" | "opened" | "invalid";

const TITLES: Record<LinkState, string> = {
  checking: "Finish signing in",
  ready: "Finish signing in",
  opened: "Signing you in",
  invalid: "Ask for a new link",
};

function openLink(link: string): void {
  // Replace, so Back never returns to a page whose link is spent.
  window.location.replace(link);
}

/**
 * Mail scanners open every link in an email, and Supabase spends the one-use
 * token on that GET. This page holds the link until a person taps. Never put
 * the link in an href, and never open it without a tap.
 */
export default function EmailLinkPage({ open = openLink }: { open?: (link: string) => void }) {
  const [state, setState] = useState<LinkState>("checking");
  const link = useRef<string | null>(null);
  const captured = useRef(false);
  const main = useRef<HTMLElement | null>(null);
  const titleId = useId();

  useEffect(() => {
    const capture = () => {
      // Session tokens belong to AuthProvider, which reads them after this.
      if (isAuthResponseFragment(window.location.hash)) { setState("opened"); return; }
      link.current = emailSignInLink(window.location.href, process.env.NEXT_PUBLIC_SUPABASE_URL);
      window.history.replaceState(window.history.state, "", window.location.pathname);
      setState(link.current ? "ready" : "invalid");
    };
    if (!captured.current) {
      captured.current = true;
      capture();
    }
    // A second email link can open in this same tab.
    const newLink = () => { if (window.location.hash) capture(); };
    window.addEventListener("hashchange", newLink);
    return () => window.removeEventListener("hashchange", newLink);
  }, []);

  useEffect(() => {
    if (state === "opened" || state === "invalid") main.current?.focus({ preventScroll: true });
  }, [state]);

  function signIn(): void {
    const target = link.current;
    if (!target) return;
    link.current = null;
    setState("opened");
    open(target);
  }

  return (
    <main id="main" className="passwordRecoveryPage" ref={main} tabIndex={-1} aria-labelledby={titleId}>
      <div className="passwordRecoveryInner">
        <Screen className="passwordRecoveryHead" kicker="PUBMAXX" title={TITLES[state]} titleId={titleId} />
        <div className="passwordRecoveryBody">
          {state === "checking" ? <noscript><p>Turn on JavaScript, then open the link in your email again.</p></noscript> : null}
          {state === "checking" || state === "ready" ? <Button type="button" onClick={signIn} disabled={state === "checking"}>Sign in</Button> : null}
          {/* An app can take the sign-in and leave this page open, so this text must stay true for as long as it shows. */}
          {state === "opened" ? <p role="status">Nothing happening? Each link works once, so ask for a new one.</p> : null}
          {state === "invalid" ? <>
            <p role="alert">Open the link in your email again, or ask for a new one. Each link works once.</p>
            <Button asChild><Link href="/login">Email me a new link</Link></Button>
          </> : null}
        </div>
        {state === "invalid" ? null : <div className="passwordRecoveryFooter"><Link href="/login">Email me a new link</Link></div>}
      </div>
    </main>
  );
}
