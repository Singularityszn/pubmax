"use client";

import { useState } from "react";
import { buttonVariants } from "@/components/ui/buttonVariants";
import { ReadyButton } from "@/components/ui/ready-button";

export default function CopyConnector({ url, assistant }: { url: string; assistant: "ChatGPT" | "Claude" }) {
  const [label, setLabel] = useState(`Copy ${assistant} URL`);
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setLabel("Copied");
    } catch {
      setLabel("Select the URL above to copy it");
    }
  }
  return (
    <ReadyButton
      type="button"
      className={assistant === "Claude" ? buttonVariants({ variant: "secondary" }) : undefined}
      aria-live="polite"
      onClick={copy}
    >
      {label}
    </ReadyButton>
  );
}
