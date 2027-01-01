"use client";

import { ICON_SIZE } from "@/lib/iconScale";
import { Check, Download, RefreshCw } from "lucide-react";
import { useEffect, useReducer, useRef } from "react";

import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { savedAreaSlugs } from "@/lib/savedAreaSlugs";
import { isNightAreaSlug } from "@/lib/nightAreaSlugs";
import { transitionOfflineArea } from "@/lib/offlineAreaState";

export function useOfflineAreas() {
  const [state, dispatch] = useReducer(transitionOfflineArea, { phase: "inactive" });
  const version = useRef(0);
  const saved = state.phase === "inactive" ? null : state.saved;
  const pending = state.phase === "saving" ? state.slug : null;

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const worker = navigator.serviceWorker;
    let active = true;
    const read = () => {
      const request = ++version.current;
      if (!worker.controller) return dispatch({ type: "read", saved: null });
      void savedAreaSlugs().then((slugs) => {
        if (active && version.current === request) dispatch({ type: "read", saved: slugs });
      }).catch(() => {});
    };
    read();
    window.addEventListener("pageshow", read);
    worker.addEventListener("controllerchange", read);
    return () => {
      active = false;
      window.removeEventListener("pageshow", read);
      worker.removeEventListener("controllerchange", read);
    };
  }, []);

  async function save(slug: string, name: string) {
    version.current++;
    dispatch({ type: "save", slug, name });
    const finish = (message: string, slugs?: string[]) => {
      version.current++;
      dispatch({ type: "finished", slug, message, saved: slugs });
    };
    try {
      const { saveOfflineArea } = await import("@/lib/offlineArea");
      const result = await saveOfflineArea(slug);
      if (result === "full") {
        finish("Three areas saved. Remove one to make room.", await savedAreaSlugs() ?? undefined);
      } else if (result === "saved") {
        const slugs = await savedAreaSlugs().catch(() => null);
        finish(`${name} saved on this device.`, slugs ?? Array.from(new Set([...(saved ?? []), slug])));
      } else {
        finish("Couldn't save. Check your connection.");
      }
    } catch {
      finish("Couldn't save. Check your connection and free space.");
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
        <Icon size={ICON_SIZE.control} aria-hidden="true" />
      </IconButton>
    );
  }

  const status = state.phase !== "inactive" ? (
    <div className="chooseAreaSaved">
      <p className="chooseAreaNote" role="status">{state.message || "Save up to 10 pubs per area."}</p>
      {state.saved.length ? <Button asChild variant="secondary"><a href="/offline.html?areas=1">View saved pubs</a></Button> : null}
    </div>
  ) : null;
  return { control, status };
}
