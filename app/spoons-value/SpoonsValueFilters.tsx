"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import type { SpoonsValueCut, SpoonsValueCutId } from "@/lib/spoonsValue";

export default function SpoonsValueFilters({ cuts, cut, query }: {
  cuts: readonly SpoonsValueCut[];
  cut: SpoonsValueCutId;
  query: string;
}) {
  const router = useRouter();
  const searchId = useId();
  const [input, setInput] = useState(query);
  const [selection, setSelection] = useState(cut);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const revision = useRef(0);
  const submitted = useRef(new Map<string, number>());
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  useEffect(() => {
    const key = JSON.stringify([cut, query]);
    const sentAt = submitted.current.get(key);
    submitted.current.delete(key);
    if (sentAt !== undefined && revision.current > sentAt) return;
    if (sentAt === undefined) submitted.current.clear();
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setInput(query);
    setSelection(cut);
  }, [cut, query]);

  function navigate(nextCut: SpoonsValueCutId, nextQuery: string) {
    submitted.current.set(JSON.stringify([nextCut, nextQuery]), revision.current);
    const params = new URLSearchParams();
    if (nextCut !== "all") params.set("cut", nextCut);
    if (nextQuery) params.set("q", nextQuery);
    const search = params.toString();
    router.replace<string>(search ? `/spoons-value?${search}` : "/spoons-value", { scroll: false });
  }

  return <>
    <div className="spoonsSearch">
      <label htmlFor={searchId}>Find a Spoons</label>
      <input id={searchId} type="search" placeholder="Pub, town or postcode" value={input}
        onChange={(event) => {
          const value = event.target.value;
          revision.current += 1;
          setInput(value);
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => navigate(selection, value), 200);
        }} />
    </div>
    <div className="spoonsTableCuts" role="group" aria-label="Narrow the ranking">
      {cuts.map((option) => <button key={option.id} type="button"
        className={option.id === selection ? "spoonsTableCut isSelected" : "spoonsTableCut"}
        aria-pressed={option.id === selection}
        onClick={() => { if (timer.current) clearTimeout(timer.current); revision.current += 1; setSelection(option.id); navigate(option.id, input); }}>
        {option.label}<span className="spoonsTableCutCount">{option.count}</span>
      </button>)}
    </div>
  </>;
}
