"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import HandleAvatar from "@/components/profile/HandleAvatar";
import { Button } from "@/components/ui/button";
import { profilePath } from "@/lib/appLink";
import { authedActionFetch } from "@/lib/authedFetch";
import { displayHandle } from "@/lib/handleDisplay";
import type { PublicMatch } from "@/lib/profileSearch.server";
import { discardBody } from "@/lib/responseBody";

import "./findYourLot.css";

type People = { status: "loading" } | { status: "error" } | { status: "ready"; matches: PublicMatch[] };

/** What the Social search found: people first, then the way to pubs with the same words. */
export default function SocialSearchResults({ query }: { query: string }) {
  const [people, setPeople] = useState<People>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void authedActionFetch(`/api/profiles/search?q=${encodeURIComponent(query)}`, {
      cache: "no-store", signal: controller.signal,
    }, { requiresIdentity: true }).then(async (response) => {
      // 400 means these words cannot be anybody's name.
      if (!response.ok) discardBody(response);
      if (!response.ok && response.status !== 400) throw new Error("People search unavailable");
      const body = response.ok ? await response.json() as { matches?: PublicMatch[] } : {};
      if (!controller.signal.aborted) setPeople({ status: "ready", matches: Array.isArray(body.matches) ? body.matches : [] });
    }).catch(() => {
      if (!controller.signal.aborted) setPeople({ status: "error" });
    });
    return () => controller.abort();
  }, [attempt, query]);

  return (
    <section className="socialSearchResults" aria-label="Search results" aria-busy={people.status === "loading"}>
      <h2>People</h2>
      {people.status === "loading" ? <p role="status">Searching…</p> : people.status === "error" ? (
        <div role="alert">
          <p>Couldn&rsquo;t search for people.</p>
          <Button type="button" variant="secondary" onClick={() => { setPeople({ status: "loading" }); setAttempt((value) => value + 1); }}>Try again</Button>
        </div>
      ) : people.matches.length === 0 ? (
        <p role="status">Nobody called &ldquo;{query}&rdquo;.</p>
      ) : (
        <>
          <p className="srOnly" role="status">{people.matches.length === 1 ? "1 person found." : `${people.matches.length} people found.`}</p>
          <ul>
            {people.matches.map((match) => (
              <li key={match.id}>
                <Link<string> prefetch={false} className="findLot__identity" href={profilePath(match.handle)}>
                  <HandleAvatar handle={match.handle} avatarUrl={match.avatarUrl} size={36} className="findLot__avatar" />
                  <span className="findLot__names">
                    <span className="findLot__handle">{displayHandle(match.handle)}</span>
                    {match.displayName ? <span className="findLot__display">{match.displayName}</span> : null}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
      <h2>Pubs</h2>
      <Link<string> prefetch={false} className="socialSearchPubs" href={`/map?q=${encodeURIComponent(query)}`}>Search pubs for &ldquo;{query}&rdquo;</Link>
    </section>
  );
}
