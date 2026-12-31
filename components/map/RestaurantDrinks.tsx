"use client";

import { ChevronDown, Search } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { discardBody } from "@/lib/responseBody";
import {
  RESTAURANT_DRINK_PAGE_SIZE, RESTAURANT_DRINK_QUERY_LENGTH, type RestaurantDrink, type RestaurantDrinkPage,
} from "@/lib/restaurantDrinkMenu";
import "./restaurantDrinks.css";

const money = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" });
const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function menuLabel(name: string, size: string | null) {
  if (!size) return name;
  const measure = size.toLowerCase();
  const suffix = / \(([^()]+)\)$/.exec(name);
  if (suffix?.[1] && suffix[1].toLowerCase().replace(/\s/g, "") === measure.replace(/\s/g, "")) {
    return name.slice(0, suffix.index).trimEnd();
  }
  if (name.toLowerCase().endsWith(" " + measure)) {
    return name.slice(0, -size.length).trimEnd().replace(/,$/, "");
  }
  return measure.endsWith(" magnum") ? name.replace(/, magnum$/i, "") : name;
}

function MenuRows({ items }: { items: RestaurantDrink[] }) {
  return (
    <ul className="restaurantDrinkList">
      {items.map((item, i) => {
        const previous = items[i - 1];
        const label = menuLabel(item.name, item.size);
        const newTerms = previous?.note !== item.note || previous?.read !== item.read;
        return (
          <li key={i}>
            {newTerms && (
              <p className="restaurantDrinkTerms">
                {item.note && <span>{item.note} </span>}
                Menu read <time dateTime={item.read}>{day.format(new Date(item.read))}</time>.
              </p>
            )}
            {(newTerms || previous?.section !== item.section) && <h4>{item.section}</h4>}
            <div className="restaurantDrinkRow">
              <span>{label}<small>{item.size ?? "Size not listed"}</small></span>
              <strong>{money.format(item.pricePence / 100)}</strong>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

type Answer = { url: string; page: RestaurantDrinkPage | null; limited?: boolean };

// The parent keys this component by venue. Changing the selection cancels the read
// and clears the previous venue's prices, query, pagination and disclosure state.
export default function RestaurantDrinks({ id, standalone = false }: { id: string; standalone?: boolean }) {
  const panel = useId();
  const top = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(true);
  const [query, setQuery] = useState("");
  const [number, setNumber] = useState(1);
  const [answer, setAnswer] = useState<Answer>();
  const [attempt, setAttempt] = useState(0);
  const params = new URLSearchParams();
  if (query.trim()) params.set("q", query.trim());
  if (number > 1) params.set("page", String(number));
  const url = "/api/venue/" + encodeURIComponent(id) + "/drinks" + (params.size ? "?" + params : "");
  const current = answer?.url === url ? answer.page : undefined;
  const total = answer?.page?.total;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function read() {
      try {
        const response = await fetch(url, { signal });
        if (!response.ok) {
          discardBody(response);
          if (!signal.aborted) setAnswer({ url, page: null, limited: response.status === 429 });
          return;
        }
        const page: RestaurantDrinkPage = await response.json();
        if (!Array.isArray(page.items) || !Number.isSafeInteger(page.total) || !Number.isSafeInteger(page.matches)) throw new Error();
        if (!signal.aborted) setAnswer({ url, page });
      } catch {
        if (!signal.aborted) setAnswer({ url, page: null });
      }
    }
    const timer = query.trim() ? window.setTimeout(read, 220) : undefined;
    if (timer === undefined) void read();
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [url, query, attempt]);

  function retry() {
    setAnswer(undefined);
    setAttempt((n) => n + 1);
  }
  function move(page: number) {
    setNumber(page);
    top.current?.focus({ preventScroll: true });
    top.current?.scrollIntoView({ block: "start" });
  }
  if (current === null) {
    return (
      <div role="status" className="restaurantMenuError">
        <span>{answer?.limited ? "Please wait a minute before you try again." : "Couldn’t load the drinks menu."}</span>
        <button type="button" onClick={retry}>Try again</button>
      </div>
    );
  }
  if (!total) {
    if (!standalone) return null;
    return <p className="restaurantDrinkStatus" role="status">
      {current ? "No drink prices listed." : "Loading drinks…"}
    </p>;
  }
  const start = (number - 1) * RESTAURANT_DRINK_PAGE_SIZE;
  const count = current?.matches ?? 0;
  return (
    <div className="restaurantDrinks">
      <button type="button" ref={top} className="restaurantMenuToggle" aria-controls={panel}
        aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>Drinks menu</span>
        <span>{total} {total === 1 ? "price" : "prices"}</span>
        <ChevronDown aria-hidden="true" size={18} />
      </button>
      <div hidden={!open} id={panel}>
        {total > RESTAURANT_DRINK_PAGE_SIZE && (
          <label className="restaurantDrinkSearch">
            <Search size={16} aria-hidden="true" />
            <input type="search" aria-label="Search drinks" placeholder="Search drinks"
              maxLength={RESTAURANT_DRINK_QUERY_LENGTH} value={query}
              onChange={(event) => { setQuery(event.target.value); setNumber(1); }} />
          </label>
        )}
        <p role="status" className="restaurantDrinkStatus">
          {!current ? "Loading drinks…" : !count ? "No matching drinks." :
            count > RESTAURANT_DRINK_PAGE_SIZE ? (start + 1) + " to " + (start + current.items.length) + " of " + count :
            query.trim() ? count + (count === 1 ? " match" : " matches") : null}
        </p>
        {current && <MenuRows items={current.items} />}
        {count > RESTAURANT_DRINK_PAGE_SIZE && (
          <div className="restaurantDrinkPages">
            <button type="button" disabled={number === 1} onClick={() => move(number - 1)}>Previous</button>
            <button type="button" disabled={number * RESTAURANT_DRINK_PAGE_SIZE >= count} onClick={() => move(number + 1)}>Next</button>
          </div>
        )}
      </div>
    </div>
  );
}
