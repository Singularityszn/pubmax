"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { shareViaNativeSheet } from "@/lib/nativeShare";
import { isUserCancelledShare } from "@/lib/venueShare";

const request = { title: "New invite", text: "Can you send me a new invite link?" };

export default function AskForInvite() {
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  async function ask() {
    setBusy(true);
    setNotice("");
    try {
      // Never send the expired link or its token with the request.
      if (await shareViaNativeSheet(request) !== "unavailable") return;
      if (navigator.share) {
        try {
          await navigator.share(request);
          return;
        } catch (error) {
          if (isUserCancelledShare(error)) return;
        }
      }
      await navigator.clipboard.writeText(request.text);
      setNotice("Message copied. Paste it into your chat.");
    } catch {
      setNotice(`Copy this into your chat. “${request.text}”`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button type="button" size="large" shape="pill" disabled={busy} onClick={ask}>Ask for a new link</Button>
      {notice ? <p role="status">{notice}</p> : null}
    </>
  );
}
