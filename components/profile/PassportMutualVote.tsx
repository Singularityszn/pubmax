"use client";

import { useRouter } from "next/navigation";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { comparisonVoteOptions } from "@/components/plan/comparisonVoteOptions";
import { Button } from "@/components/ui/button";
import { PLAN_SHORTLIST_MAX } from "@/lib/planShortlist";
import type { PassportVenue } from "@/lib/profilePassport";
import type { Venue } from "@/lib/venues";
import "./passportMutualVote.css";

function canChoose(pub: PassportVenue) {
  return /^venue-[a-z0-9-]{1,80}$/.test(pub.venueId) && !!pub.venueName?.trim();
}

function nameOf(pub: PassportVenue) {
  return pub.venueName?.trim().toLowerCase();
}

function voteChoices(venues: readonly PassportVenue[]) {
  const firstIdByName = new Map<string, string>();
  const duplicates = new Set<string>();
  for (const venue of venues) {
    const name = nameOf(venue);
    if (!firstIdByName.has(name)) firstIdByName.set(name, venue.venueId);
    else if (firstIdByName.get(name) !== venue.venueId) duplicates.add(name);
  }
  return venues.map((venue) => ({ venue, duplicate: duplicates.has(nameOf(venue)) }));
}

const EAGER_VOTE_ROWS = 20;

function watchAddresses() {
  const pending = new Map<Element, () => void>();
  let observer: IntersectionObserver | undefined;
  return (row: Element, request: () => void) => {
    observer ??= new IntersectionObserver(entries => {
      for (const { target, isIntersecting } of entries) {
        if (isIntersecting) pending.get(target)?.();
      }
    }, { rootMargin: "200px 0px" });
    pending.set(row, request);
    observer.observe(row);
    return () => {
      pending.delete(row);
      observer?.unobserve(row);
      if (!pending.size) observer?.disconnect();
    };
  };
}

const VoteChoice = memo(function VoteChoice({ venue, duplicate, picked, disabled, onToggle, observe }: {
  observe?: ReturnType<typeof watchAddresses>;
  venue: PassportVenue;
  duplicate: boolean;
  picked: boolean;
  disabled: boolean;
  onToggle: (venueId: string) => void;
}) {
  const row = useRef<HTMLLIElement>(null);
  // Keep a pending checkbox focusable so keyboard users can request and hear its address.
  const [request, setRequest] = useState<"started" | "focused">();
  const [address, setAddress] = useState<string | null>();
  const [retry, setRetry] = useState<"offered" | "used">();
  const retried = retry === "used";
  const { venueId } = venue;
  const name = duplicate ? nameOf(venue) : undefined;
  const available = canChoose(venue);
  const needsAddress = duplicate && !address;
  const deferred = observe !== undefined && !request;
  useEffect(() => {
    if (!duplicate || !available) return;
    if (deferred && row.current) return observe(row.current, () => setRequest(current => current ?? "started"));
    const controller = new AbortController();
    const interrupted = () => {
      setAddress(null);
      if (observe && !retried) setRetry("offered");
    };
    const timer = window.setTimeout(() => { controller.abort(); interrupted(); }, 8_000);
    void fetch(`/api/venue/${encodeURIComponent(venueId)}`, {
      signal: controller.signal, credentials: "omit", referrerPolicy: "no-referrer",
    }).then(async response => {
      const body: { venue?: Venue } | null = response.ok ? await response.json() : null;
      if (controller.signal.aborted) return;
      const detail = body?.venue;
      const same = detail?.id === venueId && typeof detail.name === "string" && detail.name.trim().toLowerCase() === name;
      setAddress(same && typeof detail.address === "string" ? detail.address.trim() || null : null);
    }).catch(error => {
      if (controller.signal.aborted) return;
      if (error instanceof SyntaxError) setAddress(null);
      else interrupted();
    }).finally(() => window.clearTimeout(timer));
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [available, deferred, duplicate, name, observe, retried, venueId]);

  function retryAddress() {
    setRetry("used");
    setAddress(undefined);
    row.current?.querySelector("input")?.focus({ preventScroll: true });
  }

  const addressText = deferred ? "Focus to check address"
    : address === undefined ? "Checking address…" : address || "Address unavailable";
  return (
    <li ref={observe ? row : undefined} className={retry === "offered" ? "passportVoteRetry" : undefined}>
      <label className="passportVoteChoice">
        <input
          type="checkbox"
          checked={picked}
          disabled={disabled || !available || (needsAddress && !observe)}
          aria-disabled={needsAddress && observe ? true : undefined}
          tabIndex={address === null ? -1 : undefined}
          onFocus={observe && needsAddress ? () => setRequest("focused") : undefined}
          onBlur={request === "focused" ? () => setRequest("started") : undefined}
          onChange={() => {
            if (deferred) setRequest("started");
            if (!needsAddress) onToggle(venue.venueId);
          }}
        />
        <span>{venue.venueName || "Unnamed pub"}{!available && " (unavailable)"}
          {available && duplicate && <small aria-live={request === "focused" ? "polite" : undefined}>{addressText}</small>}
        </span>
      </label>
      {retry === "offered" && (
        <Button type="button" variant="ghost" disabled={disabled} onClick={retryAddress}
          aria-label={`Try again to check the address for ${venue.venueName}`}>
          Try again
        </Button>
      )}
    </li>
  );
});

export default function PassportMutualVote({ venues, children, stillShared }: {
  venues: readonly PassportVenue[];
  children: ReactNode;
  stillShared?: (picks: string[], signal: AbortSignal) => Promise<boolean>;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const [checking, setChecking] = useState(false);
  const check = useRef<AbortController | null>(null);
  const canVote = useMemo(() => venues.filter(canChoose).length >= 2, [venues]);
  const choices = useMemo(() => (open ? voteChoices(venues) : []), [open, venues]);
  const longList = choices.length > EAGER_VOTE_ROWS;
  const observe = useMemo(() => longList && typeof IntersectionObserver === "function"
    ? watchAddresses() : undefined, [longList]);
  useLayoutEffect(() => () => check.current?.abort(), []);

  const toggleChoice = useCallback((venueId: string) => {
    setMessage("");
    setSelected((ids) => ids.includes(venueId) ? ids.filter((id) => id !== venueId) : [...ids, venueId]);
  }, []);

  function toggle() {
    check.current?.abort();
    setChecking(false);
    setSelected([]);
    setMessage("");
    setOpen(!open);
  }

  async function preview() {
    if (checking || selected.length < 2 || selected.length > PLAN_SHORTLIST_MAX) return;
    const picks = venues.filter((pub) => selected.includes(pub.venueId));
    const comparison = picks.map((pub) => pub.venueId).join(",");
    const controller = new AbortController();
    check.current = controller;
    const timer = window.setTimeout(() => {
      if (controller.signal.aborted) return;
      controller.abort();
      setChecking(false);
      setMessage("Checking these pubs took too long. Try again.");
    }, 8_000);
    setChecking(true);
    setMessage("");
    try {
      if (stillShared && !await stillShared(selected, controller.signal)) {
        if (!controller.signal.aborted) setMessage("These saves are no longer shared. Check your common pubs again.");
        return;
      }
      if (controller.signal.aborted) return;
      const pubs = await comparisonVoteOptions(comparison, controller.signal);
      if (controller.signal.aborted) return;
      const missing = picks.find((pick) => !pubs.some((pub) => pub.venueId === pick.venueId));
      if (missing) {
        setMessage(`${missing.venueName} isn’t available for this vote. Choose another pub.`);
        return;
      }
      if (pubs.length !== picks.length || picks.some((pick, i) => pubs[i]?.venueId !== pick.venueId ||
        pubs[i]?.venueName?.trim().toLowerCase() !== pick.venueName.trim().toLowerCase())) {
        setMessage("These listings have changed. Check the pubs on the map before choosing again.");
        return;
      }
      router.push(`/plan?shortlist=1&comparison=${encodeURIComponent(comparison)}`);
    } catch {
      if (!controller.signal.aborted) setMessage("Could not check these pubs. Try again.");
    } finally {
      window.clearTimeout(timer);
      if (!controller.signal.aborted) setChecking(false);
    }
  }

  if (!canVote) return children;

  return <>
    <Button type="button" variant="secondary" aria-expanded={open} onClick={toggle}>
      {open ? "Back to pub links" : "Choose together"}
    </Button>
    {!open ? children : <>
      <p className="passportQuiet">Pick two or three pubs. You decide when to share the vote.</p>
      <ul className="passportList">
        {choices.map(({ venue, duplicate }) => {
          const picked = selected.includes(venue.venueId);
          return (
            <VoteChoice
              key={venue.venueId}
              venue={venue}
              picked={picked}
              disabled={checking || (!picked && selected.length === PLAN_SHORTLIST_MAX)}
              duplicate={duplicate}
              observe={duplicate ? observe : undefined}
              onToggle={toggleChoice}
            />
          );
        })}
      </ul>
      <p className="passportQuiet" role="status">{checking ? "Checking pubs…" : message || `${selected.length} selected`}</p>
      <Button type="button" disabled={checking || selected.length < 2} onClick={() => void preview()}>Preview vote</Button>
    </>}
  </>;
}
