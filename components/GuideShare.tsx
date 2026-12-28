"use client";

import type { Route } from "next";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { shareNightObject } from "@/lib/shareSheet";
import { PRODUCTION_SITE_ORIGIN } from "@/lib/siteUrlConfig.mjs";

export default function GuideShare({ label, title, path, text, copyOnDesktop }: {
  label: string;
  title: string;
  text: string;
} & ({ path: Route; copyOnDesktop: true } | { path: string; copyOnDesktop?: false })) {
  const [status, setStatus] = useState<"busy" | "copied" | "failed" | null>(null);
  const url = PRODUCTION_SITE_ORIGIN + path;
  return <>
    <Button type="button" variant="secondary" disabled={status === "busy"} onClick={async () => {
      setStatus("busy");
      try {
        if (copyOnDesktop) {
          const { shareLinkOrCopy } = await import("@/lib/pintShareAction");
          const outcome = await shareLinkOrCopy(
            { title, text, path, surface: "guide" }, { origin: PRODUCTION_SITE_ORIGIN },
          );
          setStatus(outcome === "copied" || outcome === "failed" ? outcome : null);
        } else {
          const outcome = await shareNightObject({ title, text, url, surface: "guide" });
          setStatus(outcome === "failed" ? outcome : null);
        }
      } catch {
        setStatus("failed");
      }
    }}>{label}</Button>
    {status === "copied" && <span role="status">Guide link copied.</span>}
    {status === "failed" ? <p role="status">Copy this instead<br />{text}<br />{url}</p> : null}
  </>;
}
