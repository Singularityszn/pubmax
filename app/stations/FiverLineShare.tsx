"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { shareNightObject } from "@/lib/shareSheet";
import { PRODUCTION_SITE_ORIGIN } from "@/lib/siteUrlConfig.mjs";

export default function FiverLineShare({ title, path, text }: { title: string; path: string; text: string }) {
  const [failed, setFailed] = useState(false);
  const url = PRODUCTION_SITE_ORIGIN + path;
  return <>
    <Button type="button" variant="secondary" onClick={async () => {
      const outcome = await shareNightObject({ title, text, url });
      setFailed(outcome === "failed");
    }}>Share both pubs</Button>
    {failed ? <p role="status">Copy this instead<br />{text}<br />{url}</p> : null}
  </>;
}
