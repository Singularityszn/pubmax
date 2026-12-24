"use client";

import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { recordShare, shareLinkViaSheet } from "@/lib/shareSheet";
import { scrollMotionBehavior } from "@/lib/scrollMotion";
import { PRODUCTION_SITE_ORIGIN } from "@/lib/siteUrlConfig.mjs";
import { ukMeetingTime } from "@/lib/ukMeetingTime";
import { countVenueSignal } from "@/lib/venueCounts";

import "./nationalPubInvite.css";

type MeetingInviteProps = {
  place: { name: string; address: string };
  /** The pub whose shares this adds to. */
  venueId?: string;
  /** Site path the invitation links to. */
  path: string;
  /** What to meet for, for example a drink and its listed price. */
  drink?: string;
  /** With a picture the review is a card. Without one it is the exact message. */
  picture?: ReactNode;
  value: string;
  onValueChange: (value: string) => void;
};

/** Meeting time, a review of the invitation, then the person's own share sheet. Nothing sends itself. */
export default function MeetingInvite({ place, venueId, path, drink, picture, value, onValueChange }: MeetingInviteProps) {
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
  const url = new URL(path, PRODUCTION_SITE_ORIGIN);
  const where = [place.name, place.address].filter(Boolean).join(", ");
  const text = [`📍 Meet at ${where}?`, time, drink, url.href].filter(Boolean).join("\n");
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
        const result = await shareLinkViaSheet({ title: place.name, text, url: url.href, surface: "venue" });
        if (result === "shared" || result === "whatsapp") countVenueSignal(venueId, "shared");
        if (result !== "failed") {
          setMessage(result === "cancelled" ? "" : "Check your messaging app to confirm delivery.");
          return;
        }
      }
      await navigator.clipboard.writeText(text);
      recordShare("venue", "copy");
      countVenueSignal(venueId, "shared");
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
          onChange={(event) => { onValueChange(event.target.value); setMessage(""); setManual(false); }} />
      </label>
      {value && !time ? <p id={hint}>{invalid}</p> : null}
      {time ? <>
        {picture ? (
          <div className="nationalPubInvitePreview">
            <div className="nationalPubInviteSign" aria-hidden="true">{picture}</div>
            <div id={hint} className="nationalPubInviteDetails">
              <strong><span aria-hidden="true">📍</span> {place.name}</strong>
              {place.address ? <span>{place.address}</span> : null}
              <strong>{time}</strong>
            </div>
          </div>
        ) : <p id={hint} className="nationalPubInviteText">{text}</p>}
        <div className="nationalPubInviteButtons">
          <Button type="button" variant="secondary" disabled={busy} onClick={() => void send(false)}>Share invite</Button>
          <Button type="button" variant="ghost" disabled={busy} onClick={() => void send(true)}>Copy invite</Button>
        </div>
      </> : null}
      {manual && time && picture ? <p className="nationalPubInviteText">{text}</p> : null}
      {message && time ? <p role="status">{message}</p> : null}
    </div>
  );
}
