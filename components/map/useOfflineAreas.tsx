"use client";

import { Check, Download, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { savedAreaSlugs } from "@/lib/savedAreaSlugs";
import { isNightAreaSlug } from "@/lib/nightAreaSlugs";

export function useOfflineAreas() {
  const [saved, setSaved] = useState<string[] | null>(null);
  const [pending, setPending] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    let mounted = true;
    const read = () => {
      void savedAreaSlugs().then((slugs) => { if (mounted) setSaved(slugs); }).catch(() => {});
    };
    read();
    window.addEventListener("pageshow", read);
    return () => { mounted = false; window.removeEventListener("pageshow", read); };
  }, []);

  async function save(slug: string, name: string) {
    setPending(slug);
    setMessage(`Saving ${name}…`);
    try {
      const { saveOfflineArea } = await import("@/lib/offlineArea");
      const result = await saveOfflineArea(slug);
      if (result === "full") {
        setMessage("Three areas saved. Remove one to make room.");
      } else if (result === "saved") {
        setSaved(await savedAreaSlugs());
        setMessage(`${name} saved on this device.`);
      } else {
        setMessage("Could not save this area. Check your connection and try again.");
      }
    } catch {
      setMessage("Could not save this area. Check your connection and device storage.");
    } finally {
      setPending("");
    }
  }

  function control({ slug, name }: { slug: string; name: string }) {
    if (!saved || !isNightAreaSlug(slug)) return null;
    const held = saved.includes(slug);
    const Icon = pending === slug ? RefreshCw : held ? Check : Download;
    const label = held ? `Update ${name} offline` : `Save ${name} offline`;
    return (
      <IconButton type="button" variant="ghost" aria-label={label} title={label}
        disabled={!!pending} onClick={() => void save(slug, name)}>
        <Icon size={18} aria-hidden="true" />
      </IconButton>
    );
  }

  const status = saved ? (
    <div className="chooseAreaSaved">
      <p className="chooseAreaNote" role="status">{message || "Save up to 10 pubs per area on this device."}</p>
      {saved.length ? <Button asChild variant="secondary"><a href="/offline.html?areas=1">View saved pubs</a></Button> : null}
    </div>
  ) : null;
  return { control, status };
}
