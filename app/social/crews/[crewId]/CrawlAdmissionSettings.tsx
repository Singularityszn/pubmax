"use client";

import { useState } from "react";
import { useAuth } from "@/components/auth/authContext";
import { finishPlanActionShare } from "@/lib/planSignIn";
import { safeSessionStorage } from "@/lib/safeStorage";

import { planInviteShareUrl } from "@/lib/planCrewInviteUrl";
import type { CrawlAdmissionSettings as Settings } from "@/lib/socialCrew";

export default function CrawlAdmissionSettings({ planId, settings, busy, onSave }: {
  planId: string;
  settings: Settings;
  busy: boolean;
  onSave: (values: Omit<Settings, "shareToken">) => void;
}) {
  const { user } = useAuth();
  const [copyStatus, setCopyStatus] = useState("");

  async function copyLink() {
    const url = planInviteShareUrl(settings.shareToken, window.location.href);
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      finishPlanActionShare(safeSessionStorage(), user?.id, planId);
      setCopyStatus("Link copied");
    } catch {
      setCopyStatus("Could not copy the link.");
    }
  }

  return (
    <details className="crews__settings">
      <summary>Crawl settings</summary>
      <form onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        onSave({ acceptsRequests: data.has("acceptsRequests"), capacity: Number(data.get("capacity")) });
      }}>
        <label className="crews__toggle">
          <input type="checkbox" name="acceptsRequests" defaultChecked={settings.acceptsRequests} disabled={busy} />
          Accept join requests
        </label>
        <label className="crews__field">
          <span>Capacity, including the host</span>
          <input type="number" name="capacity" min={4} max={20} required defaultValue={settings.capacity} disabled={busy} />
        </label>
        <div className="crews__admission">
          <button className="crews__button crews__button--primary" type="submit" disabled={busy}>Save settings</button>
          {settings.shareToken ? (
            <button className="crews__button" type="button" onClick={() => void copyLink()}>Copy crawl link</button>
          ) : null}
          {copyStatus ? <span role="status" className="crews__muted">{copyStatus}</span> : null}
        </div>
      </form>
    </details>
  );
}
