"use client";

import { useId, useLayoutEffect, useRef, useState } from "react";

import VenueImage from "@/components/media/VenueImage";
import { Button } from "@/components/ui/button";
import { formatSelectionHint } from "@/lib/mapSelectionHistory";
import { recordShare, shareLinkViaSheet } from "@/lib/shareSheet";
import { scrollMotionBehavior } from "@/lib/scrollMotion";
import { PRODUCTION_SITE_ORIGIN } from "@/lib/siteUrlConfig.mjs";
import type { UkBasePub } from "@/lib/ukBasePubs";
import { ukMeetingTime } from "@/lib/ukMeetingTime";
import { venueShareMapUrl } from "@/lib/venueMapUrl";

import "./nationalPubInvite.css";

export default function NationalPubInvite({ pub }: { pub: UkBasePub }) {
  const [value, setValue] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [manual, setManual] = useState(false);
  const hint = useId();
  const panel = useRef<HTMLDivElement>(null);
  const time = ukMeetingTime(value);
  const preview = Boolean(time);
  useLayoutEffect(() => {
    const node = panel.current;
    if (node?.closest('[data-spring-axis="vertical"]')) {
      node.scrollIntoView({ block: "start", behavior: scrollMotionBehavior() });
    }
  }, [preview]);
  const path = venueShareMapUrl(pub.id, formatSelectionHint(pub.lat, pub.lng));
  const url = new URL(path, PRODUCTION_SITE_ORIGIN);
  const place = [pub.name, pub.address].filter(Boolean).join(", ");
  const text = `📍 Meet at ${place}?\n${time}\n${url.href}`;
  const invalid = "Choose a future UK time outside the clock change.";

  async function send(copy: boolean) {
    if (!ukMeetingTime(value)) {
      setMessage(invalid);
      return;
    }
    setBusy(true);
    setManual(false);
    setMessage("");
    try {
      if (!copy) {
        const result = await shareLinkViaSheet({ title: pub.name, text, url: url.href, surface: "venue" });
        if (result !== "failed") {
          setMessage(result === "cancelled" ? "" : "Check your messaging app to confirm delivery.");
          return;
        }
      }
      await navigator.clipboard.writeText(text);
      recordShare("venue", "copy");
      setMessage("Invitation copied.");
    } catch {
      setManual(true);
      setMessage("Select the invitation above and copy it into a message.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div ref={panel} className="nationalPubInvite">
      <label>
        Meeting time (UK)
        <input type="datetime-local" required disabled={busy} value={value}
          aria-invalid={Boolean(value && !time)} aria-describedby={value ? hint : undefined}
          onChange={(event) => { setValue(event.target.value); setMessage(""); setManual(false); }} />
      </label>
      {value && !time ? <p id={hint}>{invalid}</p> : null}
      {time ? <>
        <div className="nationalPubInvitePreview">
          <div className="nationalPubInviteSign" aria-hidden="true">
            <VenueImage sources={[]} alt="" venueName={pub.name} />
          </div>
          <div id={hint} className="nationalPubInviteDetails">
            <strong><span aria-hidden="true">📍</span> {pub.name}</strong>
            {pub.address ? <span>{pub.address}</span> : null}
            <strong>{time}</strong>
          </div>
        </div>
        <div className="nationalPubInviteButtons">
          <Button type="button" variant="secondary" disabled={busy} onClick={() => void send(false)}>Share invite</Button>
          <Button type="button" variant="ghost" disabled={busy} onClick={() => void send(true)}>Copy invite</Button>
        </div>
      </> : null}
      {manual && time ? <p className="nationalPubInviteText">{text}</p> : null}
      {message && time ? <p role="status">{message}</p> : null}
    </div>
  );
}
