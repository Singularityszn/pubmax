"use client";

import type { Route } from "next";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { MapPin, Search } from "lucide-react";
import Link from "next/link";

import { trackEvent } from "@/lib/analytics";
import { ICON_SIZE } from "@/lib/iconScale";
import { LANDING_NEAR_HREF } from "@/lib/landingHero";
import type { PourLane, PourLaneId } from "@/lib/landingPourData";
import { discardBody } from "@/lib/responseBody";
import { LANDING_FILTERS_CHANGED, pickLandingDrink } from "./useLandingFilters";

type Match = { name: string; area?: string; price?: string; href: Route };
type Answer = { matches: Match[]; line: string };

const NOTHING: Answer = { matches: [], line: "Nothing matching that. Try a town, a pub or a drink." };
const SEARCHING: Answer = { matches: [], line: "Searching…" };
const FAILED: Answer = { matches: [], line: "The search did not load. Try again." };

const onOpen = () => trackEvent("landing_cta_clicked", { target: "map" });

const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9%]+/g, " ").trim();

const OTHER_NAMES: Partial<Record<PourLaneId, readonly string[]>> = {
  beer: ["beer", "beers"],
  wine: ["wines"],
  cider: ["ciders"],
  af: ["alcohol free drinks", "non alcoholic", "0%"],
  coffee: ["coffees"],
};

function namedLane(query: string, lanes: readonly PourLane[]) {
  const asked = plain(query);
  return lanes.find(({ id, label, noun }) => [label, noun, ...(OTHER_NAMES[id] ?? [])].some((name) => plain(name) === asked));
}

/** A drink fills the glass, a town opens its own map, and several answers are listed here. */
export default function LandingSearch({ lanes }: { lanes: readonly PourLane[] }) {
  const router = useRouter();
  const latest = useRef<AbortController | null>(null);
  const [answer, setAnswer] = useState<Answer | null>(null);
  useEffect(() => {
    // A drink or budget picked while a search is still out is the newer choice.
    function stopSearching() {
      latest.current?.abort();
      setAnswer((shown) => (shown === SEARCHING ? null : shown));
    }
    window.addEventListener(LANDING_FILTERS_CHANGED, stopSearching);
    window.addEventListener("popstate", stopSearching);
    return () => {
      latest.current?.abort();
      window.removeEventListener(LANDING_FILTERS_CHANGED, stopSearching);
      window.removeEventListener("popstate", stopSearching);
    };
  }, []);

  function clear() {
    latest.current?.abort();
    setAnswer(null);
  }

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = String(new FormData(event.currentTarget).get("q") ?? "").trim();
    if (!query) return;
    latest.current?.abort();
    const lane = namedLane(query, lanes);
    if (lane) {
      pickLandingDrink(lane, lanes);
      setAnswer(null);
      return;
    }
    const request = new AbortController();
    latest.current = request;
    setAnswer(SEARCHING);
    try {
      const response = await fetch(`/api/map-search?${new URLSearchParams({ opening: "1", q: query })}`, { signal: request.signal });
      if (!response.ok) {
        discardBody(response);
        throw new Error(`search ${response.status}`);
      }
      const { results, heading } = (await response.json()) as { results: Match[]; heading?: string };
      if (request.signal.aborted) return;
      const only = results.length === 1 ? results[0] : undefined;
      if (only) {
        onOpen();
        router.push<string>(only.href);
      }
      setAnswer(results.length ? { matches: results, line: heading ?? "" } : NOTHING);
    } catch {
      if (!request.signal.aborted) setAnswer(FAILED);
    }
  }

  return (
    <div className="lpSearch">
      <form role="search" action="/map" className="lpSearchForm" onSubmit={search}>
        <label className="houseSearchField lpSearchField">
          <Search size={ICON_SIZE.inline} aria-hidden="true" />
          <input type="search" name="q" required maxLength={80} autoComplete="off" enterKeyHint="search" onChange={clear}
            aria-label="Town, pub or drink" placeholder="Town, pub or drink" />
        </label>
        <Link<string> prefetch={false} href={LANDING_NEAR_HREF} className="lpSearchNear pressable" aria-label="Near me" title="Near me"
          onClick={() => trackEvent("landing_cta_clicked", { target: "near" })}>
          <MapPin size={ICON_SIZE.control} aria-hidden="true" />
        </Link>
      </form>
      <p className="lpSearchLine" role="status">{answer?.line}</p>
      {answer?.matches.length ? (
        <ul className="lpSearchResults" aria-label="Search results">
          {answer.matches.map((match) => (
            <li key={match.href}>
              <Link<string> prefetch={false} href={match.href} onClick={onOpen}>
                <span>{match.name}<small>{match.area}</small></span>
                {match.price ? <strong>{match.price}</strong> : null}
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
