"use client";

import { useEffect, useState } from "react";
import { formatObservedDate } from "@/lib/dataFreshnessFormat";
import { EARLIER_PAGE_SIZE, EARLIER_SEARCH_LENGTH, type EarlierChoice, type EarlierEdition, type EarlierPage, type EarlierView } from "@/lib/earlierMenu";
import { formatPence } from "@/lib/formatGbp";
import styles from "./EarlierMenus.module.css";

function dayLabel(date: string) {
  return formatObservedDate(new Date(date));
}

function Choice({ item }: { item: EarlierChoice }) {
  const deal = "offer" in item;
  return (
    <li>
      <div>
        <span>{item.name}</span>
        {item.measure && <p className="pubPage__note">{item.measure}{!deal && item.guest ? " · Guest ale" : ""}</p>}
        {deal && item.separatePence !== undefined && (
          <p className="pubPage__note">Bought separately {formatPence(item.separatePence)}</p>
        )}
        {!deal && item.later && (
          <p className="pubPage__note">{formatPence(item.later.pence)} on {dayLabel(item.later.date)}</p>
        )}
      </div>
      <strong>{deal ? item.offer : formatPence(item.pence)}</strong>
    </li>
  );
}

type MenuProps = { venueId: string; dates: EarlierEdition[] };

function PastMenu({ venueId, dates }: MenuProps) {
  const [date, setDate] = useState(dates[0]!.date);
  const pdfNote = dates.find(edition => edition.date === date)?.pdfNote;
  const [view, setView] = useState<EarlierView>("drinks");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [answer, setAnswer] = useState<{ path: string; page: EarlierPage | null; search: string }>();
  const query = new URLSearchParams({ menu: date, view, page: String(page) });
  if (search.trim()) query.set("q", search.trim());
  const path = `/api/venue/${encodeURIComponent(venueId)}/history?${query}`;
  const result = answer?.path === path ? answer.page : undefined;
  const sameDay = answer?.page?.date === date ? answer.page : undefined;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(path, { signal, cache: "no-store" });
        const data: EarlierPage | null = response.ok ? await response.json() : null;
        if (!signal.aborted) setAnswer({ path, page: data, search });
      } catch {
        if (!signal.aborted) setAnswer({ path, page: null, search });
      }
    }, search.trim() ? 200 : 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [path, search, retry]);

  function choose(section: EarlierView) {
    setPage(1);
    setView(section);
  }

  const first = (page - 1) * EARLIER_PAGE_SIZE;
  const paging = answer?.search === search && sameDay?.view === view && sameDay.total > EARLIER_PAGE_SIZE;
  return (
    <div className={styles.panel}>
      {dates.length > 1 ? (
        <label className={styles.row}>
          Menu date
          <select value={date} onChange={event => { setDate(event.target.value); choose("drinks"); }}>
            {dates.map(day => <option key={day.date} value={day.date}>
              {day.pdfNote ? "PDF created " : ""}{dayLabel(day.date)}
            </option>)}
          </select>
        </label>
      ) : <p>{pdfNote ? "Menu PDF created " : "Menu from "}<time dateTime={date}>{dayLabel(date)}</time></p>}
      {pdfNote && <p className="pubPage__note">{pdfNote}</p>}
      <div className={styles.tabs} role="group" aria-label="Earlier menu sections">
        <button type="button" aria-pressed={view === "drinks"} onClick={() => choose("drinks")}>Drinks</button>
        {(sameDay?.hasOffers || view === "offers") && (
          <button type="button" aria-pressed={view === "offers"} onClick={() => choose("offers")}>Past offers</button>
        )}
        {(sameDay?.hasChanges || view === "changes") && (
          <button type="button" aria-pressed={view === "changes"} onClick={() => choose("changes")}>Price changes</button>
        )}
      </div>
      <p className="pubPage__note">{view === "offers" && !pdfNote
        ? "Each price was for the full set."
        : "Old prices. Today’s may differ."}</p>
      <input type="search" aria-label="Search this earlier menu" placeholder="Find a drink"
        value={search} maxLength={EARLIER_SEARCH_LENGTH} onChange={event => {
          setSearch(event.target.value);
          setPage(1);
        }} />
      <div className={styles.row}>
        {paging && <button type="button" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>}
        <span className="pubPage__note" role="status">
          {result === undefined ? "Loading menu…" : result?.total
            ? `${first + 1}–${first + result.items.length} of ${result.total}`
            : result === null ? "Couldn’t load this menu." : "No matches on this menu."}
        </span>
        {paging && (
          <button type="button" disabled={first + EARLIER_PAGE_SIZE >= sameDay.total} onClick={() => setPage(page + 1)}>Next</button>
        )}
      </div>
      {result === null && (
        <div className={styles.row}>
          <button type="button" onClick={() => { setAnswer(undefined); setRetry(value => value + 1); }}>Try again</button>
        </div>
      )}
      {result && result.total > 0 && (
        <ul className="pubPage__pints" aria-label={`Earlier menu ${pdfNote ? "PDF created" : "for"} ${dayLabel(date)}`}>
          {result.items.map((item, index) => <Choice key={index} item={item} />)}
        </ul>
      )}
    </div>
  );
}

export default function EarlierMenus({ venueId, dates }: MenuProps) {
  const [open, setOpen] = useState(false);
  return (
    <details className={`pubPage__drinkGroup ${styles.menus}`} onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>Earlier menus</summary>
      {open && <PastMenu venueId={venueId} dates={dates} />}
    </details>
  );
}
