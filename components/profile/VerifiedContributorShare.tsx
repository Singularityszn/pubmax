"use client";

import { useState } from "react";

const DRAFT = "I helped verify pint prices at 3 or more pubs with PUBMAXXING 🍺";
const INTENT_URL = `https://twitter.com/intent/tweet?text=${encodeURIComponent(DRAFT)}`;

export default function VerifiedContributorShare() {
  const [copyState, setCopyState] = useState<"idle" | "copied" | "manual">("idle");

  async function copyDraft() {
    try {
      await navigator.clipboard.writeText(DRAFT);
      setCopyState("copied");
    } catch {
      setCopyState("manual");
    }
  }

  return (
    <>
      <div className="verifiedContributorActions">
        <a href={INTENT_URL} target="_blank" rel="noopener noreferrer">Share on X</a>
        <button type="button" onClick={() => void copyDraft()}>Copy text</button>
      </div>
      {copyState === "copied" ? <span role="status">Copied</span> : null}
      {copyState === "manual" ? (
        <textarea
          aria-label="Share text"
          readOnly
          value={DRAFT}
          rows={2}
          onFocus={(event) => event.currentTarget.select()}
        />
      ) : null}
    </>
  );
}
