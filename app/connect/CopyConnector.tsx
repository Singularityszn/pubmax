"use client";

import { useState } from "react";

export default function CopyConnector({ url }: { url: string }) {
  const [label, setLabel] = useState("Copy connector URL");
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setLabel("Copied");
    } catch {
      setLabel("Select the URL above to copy it");
    }
  }
  return <button type="button" aria-live="polite" onClick={copy}>{label}</button>;
}
