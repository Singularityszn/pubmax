"use client";

import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { formatSelectionHint } from "@/lib/mapSelectionHistory";
import { recordShare, shareLinkViaSheet } from "@/lib/shareSheet";
import { PRODUCTION_SITE_ORIGIN } from "@/lib/siteUrlConfig.mjs";
import type { UkBasePub } from "@/lib/ukBasePubs";
import { ukMeetingTime } from "@/lib/ukMeetingTime";
import { venueMapUrl } from "@/lib/venueMapUrl";

import "./nationalPubInvite.css";

export default function NationalPubInvite({ pub }: { pub: UkBasePub }) {
  const [value, setValue] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const hint = useId();
  const time = ukMeetingTime(value);
  const url = new URL(venueMapUrl(pub.id), PRODUCTION_SITE_ORIGIN);
  url.searchParams.set("at", formatSelectionHint(pub.lat, pub.lng));
  const place = [pub.name, pub.address].filter(Boolean).join(", ");
  const text = `Meet at ${place}?\n${time}\n${url.href}`;
  const invalid = "Choose a future UK time outside the clock change.";

  async function send(copy: boolean) {
    if (!ukMeetingTime(value)) {
      setMessage(invalid);
      return;
    }
    setBusy(true);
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
      setMessage("Select the invitation above and copy it into a message.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="nationalPubInvite">
      <label>
        Meeting time (UK)
        <input type="datetime-local" required disabled={busy} value={value}
          aria-invalid={Boolean(value && !time)} aria-describedby={hint}
          onChange={(event) => { setValue(event.target.value); setMessage(""); }} />
      </label>
      <p id={hint}>{time ? "Your invitation" : value ? invalid : "Pick a date and time to preview your invitation."}</p>
      {time ? <>
        <p className="nationalPubInviteText">{text}</p>
        <div className="nationalPubInviteButtons">
          <Button type="button" variant="secondary" disabled={busy} onClick={() => void send(false)}>Share invite</Button>
          <Button type="button" variant="ghost" disabled={busy} onClick={() => void send(true)}>Copy invite</Button>
        </div>
      </> : null}
      {message && time ? <p role="status">{message}</p> : null}
    </div>
  );
}
