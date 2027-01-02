"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { BookOpen, Sunrise, X } from "lucide-react";

import { markMorningCardShown, readShowableMorningNight, type CompletedNight } from "@/lib/morningReentry";
import { recordNightKept } from "@/lib/nightsKept";
import { readPlanRecap } from "@/components/plan/readPlanRecap";
import { safeLocalStorage } from "@/lib/safeStorage";
import "./morningReentry.css";

/** A device marker can outlive the seat. Only the member read may name the night. */
export default function MorningReentryCard({ night }: { night: CompletedNight }) {
  const [recap, setRecap] = useState<{ title: string; label: string } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const { planId, completedAt } = night;
    void readPlanRecap(planId, signal).then(result => {
      if (signal.aborted || result.kind !== "member" || !result.recap.completed || !result.recap.kept) return;
      const { blank, night: recap } = result.recap;
      if (typeof blank.title !== "string" || Date.parse(blank.completedAt) !== Date.parse(completedAt)
        || readShowableMorningNight()?.planId !== planId) return;
      const count = recap.mates.filter(mate => mate.here).length;
      const pubs = recap.stops.filter(stop => stop.visited).length;
      const label = [
        count ? `${count} checked in` : null,
        pubs ? `${pubs} ${pubs === 1 ? "pub" : "pubs"}` : null,
      ].filter(Boolean).join(" · ");
      recordNightKept(planId, safeLocalStorage(), new Date(completedAt));
      setRecap({ title: blank.title, label });
      markMorningCardShown(planId);
    });
    const hide = () => {
      if (document.hidden) {
        controller.abort();
        setRecap(null);
      }
    };
    document.addEventListener("visibilitychange", hide);
    return () => {
      controller.abort();
      document.removeEventListener("visibilitychange", hide);
    };
  }, [night]);
  if (!recap) return null;
  return (
    <section className="morningCard" aria-label="Last night">
      <button type="button" className="morningCard__close" onClick={() => setRecap(null)} aria-label="Dismiss">
        <X size={20} aria-hidden="true" />
      </button>
      <div className="morningCard__head">
        <span className="morningCard__badge" aria-hidden="true"><Sunrise size={16} /></span>
        <p className="morningCard__eyebrow">{recap.title || "Last night"}</p>
      </div>
      {recap.label ? <p className="morningCard__habit">{recap.label}</p> : null}
      <Link className="morningCard__link" href={`/plan/${night.planId}/recap`} prefetch={false} onClick={() => setRecap(null)}>
        <BookOpen size={16} aria-hidden="true" />See last night
      </Link>
    </section>
  );
}
