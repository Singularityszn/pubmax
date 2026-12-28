"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { discardBody } from "@/lib/responseBody";
import "./hostedNights.css";

export default function Unsubscribe() {
  const [state, setState] = useState<"ready" | "busy" | "done" | "error">("ready");
  const pending = useRef<AbortController | null>(null);
  useEffect(() => {
    const reset = () => {
      pending.current?.abort();
      setState("ready");
    };
    window.addEventListener("hashchange", reset);
    return () => {
      window.removeEventListener("hashchange", reset);
      pending.current?.abort();
    };
  }, []);
  async function stop() {
    const controller = new AbortController();
    pending.current = controller;
    const link = location.href;
    const current = () => !controller.signal.aborted && location.href === link;
    setState("busy");
    try {
      const response = await fetch("/api/vibes/nights?unsubscribe=1", {
        signal: controller.signal, method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: location.hash.slice(1) }),
      });
      discardBody(response);
      if (!current()) return;
      if (!response.ok) throw new Error();
      history.replaceState(history.state, "", location.pathname + location.search);
      setState("done");
    } catch { if (current()) setState("error"); }
  }
  return <main id="main" className="outingWrap outingStack">
    <h1>Stop newsletters</h1>
    {state === "done" ? <p role="status">You’re off this organiser’s list.</p> : <>
      <p>This stops newsletters from this organiser. Your event bookings and reminders stay the same.</p>
      <Button disabled={state === "busy"} onClick={stop}>Unsubscribe</Button>
      {state === "error" && <p role="alert">Could not unsubscribe. Open the link in your email and try again.</p>}
    </>}
    <Link href="/tonight" prefetch={false}>Back to Vibes</Link>
  </main>;
}
