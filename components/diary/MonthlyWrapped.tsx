"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { authedFetch } from "@/lib/authedFetch";
import { lastWrappedMonth, wrappedLines, wrappedSavingsSource, type MonthlyWrapped as Wrapped } from "@/lib/monthlyWrapped";
import { pintIndexMonthLabel } from "@/lib/pintIndexArchive";
import { discardBody } from "@/lib/responseBody";
import { shareOrDownloadImage } from "@/lib/shareImageFile";

import "./monthlyWrapped.css";

function wrapPath(month: string) {
  return `/api/diary?wrapped=${encodeURIComponent(month)}`;
}

function ExportImage({ month, crewDay }: { month: string; crewDay: string }) {
  const [attempt, setAttempt] = useState(0);
  const [asset, setAsset] = useState<{ file: File; url: string } | null>(null);
  const [error, setError] = useState(false);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (!attempt) return;
    const controller = new AbortController();
    let url = "";
    void (async () => {
      try {
        const response = await authedFetch(wrapPath(month), {
          signal: controller.signal,
          headers: { accept: "image/png", "x-pubmax-crew-day": crewDay },
        }, { requiresIdentity: true });
        if (!response.ok || !response.headers.get("content-type")?.startsWith("image/png")) {
          discardBody(response);
          throw new Error("Wrapped image unavailable");
        }
        const blob = await response.blob();
        if (controller.signal.aborted) return;
        const file = new File([blob], `pubmaxx-wrapped-${month}.png`, { type: "image/png" });
        url = URL.createObjectURL(file);
        setAsset({ file, url });
      } catch {
        if (!controller.signal.aborted) setError(true);
      }
    })();
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [month, crewDay, attempt]);

  if (asset) return (
    <div className="monthlyWrapped__export">
      <Image unoptimized width={1200} height={630} src={asset.url} alt={`Your ${pintIndexMonthLabel(month)} Wrapped share image`} />
      <Button type="button" onClick={async () => {
        try {
          setSaved((await shareOrDownloadImage(asset.file, `My ${pintIndexMonthLabel(month)} Wrapped`)) === "saved");
        } catch { setError(true); }
      }}>Share or save image</Button>
      {saved ? <p role="status">Image shared or saved.</p> : error ? <p role="status">Couldn&apos;t save the image.</p> : null}
    </div>
  );
  return (
    <div>
      <Button type="button" variant="secondary" disabled={Boolean(attempt && !error)} onClick={() => {
        setError(false); setAttempt((value) => value + 1);
      }}>{error ? "Try image again" : attempt ? "Preparing image…" : "Preview share image"}</Button>
      {error && <p role="status">Couldn&apos;t prepare the image. Reopen your month if the Diary changed.</p>}
    </div>
  );
}

function MonthRead({ month }: { month: string }) {
  const [wrap, setWrap] = useState<Wrapped | null>(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [crewDay, setCrewDay] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await authedFetch(wrapPath(month), { signal: controller.signal }, { requiresIdentity: true });
        if (!response.ok) {
          discardBody(response);
          throw new Error("Wrapped month unavailable");
        }
        const body = await response.json() as Wrapped;
        if (body.month !== month || !Array.isArray(body.crewDays)) throw new Error();
        if (!controller.signal.aborted) setWrap(body);
      } catch { if (!controller.signal.aborted) setError(true); }
    })();
    return () => controller.abort();
  }, [month, retry]);
  if (error) return <p role="status">Couldn&apos;t open this month. <Button type="button" variant="ghost" onClick={() => {
    setError(false); setRetry((value) => value + 1);
  }}>Try again</Button></p>;
  if (!wrap) return <p role="status">Reading your month…</p>;
  const lines = wrappedLines(wrap, crewDay);
  if (lines.length === 0 && !wrap.crewDays.length) return <p>No figures to show for {pintIndexMonthLabel(month)}.</p>;
  const source = wrappedSavingsSource(wrap);
  return (
    <>
      <dl className="monthlyWrapped__facts">
        {lines.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      <p>Visits come from your Diary and first nearby check-ins. Your priced Pint Drops name your top drink.</p>
      {source && <p>{source} <Link prefetch={false} href={`/pint-index/${month}`}>See the edition</Link></p>}
      {wrap.crewDays.length > 0 && (
        <label>Best crew night from your Diary visits with company
          <select value={crewDay} onChange={(event) => setCrewDay(event.target.value)}>
            <option value="">Leave off my card</option>
            {wrap.crewDays.map((day) => <option key={day} value={day}>{new Date(day + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" })}</option>)}
          </select>
        </label>
      )}
      {lines.length > 0 && <ExportImage key={crewDay} month={month} crewDay={crewDay} />}
    </>
  );
}

export default function MonthlyWrapped() {
  const [open, setOpen] = useState(false);
  const latest = lastWrappedMonth(new Date());
  const [month, setMonth] = useState(latest);
  return (
    <details className="monthlyWrapped" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>Monthly Wrapped</summary>
      {open && <div className="monthlyWrapped__body">
        <label>Month
          <input type="month" value={month} min="2000-01" max={latest} onChange={(event) => setMonth(event.target.value)} />
        </label>
        {month >= "2000-01" && month <= latest ? <MonthRead key={month} month={month} /> : <p>Choose a completed month.</p>}
      </div>}
    </details>
  );
}
