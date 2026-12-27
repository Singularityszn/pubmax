"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { PINT_DATASET_OBSERVED_AT } from "@/lib/dataFreshness";
import { comparablePint } from "@/lib/comparablePint.mjs";
import { CRAWL_PINT_DROP_SOURCE, PUB_SENT_SOURCE } from "@/lib/crawlPriceEvidence";
import type { NearMeCard } from "@/lib/nearMeAnswer";
import type { NearPriceTrustResponse } from "@/lib/nearPriceTrust";
import { discardBody } from "@/lib/responseBody";

export type NearPriceTrustView = "loading" | NearPriceTrustResponse;

export type NearPriceTrustRequest = {
  promise: Promise<NearPriceTrustResponse>;
  signal: AbortSignal;
  abort: () => void;
};

const MAX_TRUST_IDS = 5;

export function buildNearPriceTrustUrl(cards: readonly NearMeCard[]): string | null {
  // National prices travel with the pin. This endpoint only reads the city index.
  const ids = [...new Set(cards.map((card) => card.id.trim()).filter((id) => id && !isNationalBaseVenueId(id)))]
    .slice(0, MAX_TRUST_IDS);
  if (ids.length === 0) return null;
  const params = new URLSearchParams();
  for (const id of ids) params.append("venueId", id);
  return `/api/near-price-trust?${params.toString()}`;
}

function isNearPriceTrustResponse(value: unknown): value is NearPriceTrustResponse {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<NearPriceTrustResponse>;
  const responseKeys = Object.keys(candidate);
  return (
    responseKeys.length === 3 &&
    responseKeys.every((key) => ["status", "collectedAt", "results"].includes(key)) &&
    (candidate.status === "ready" || candidate.status === "degraded") &&
    typeof candidate.collectedAt === "string" &&
    Array.isArray(candidate.results) &&
    candidate.results.every(
      (item) =>
        item &&
        typeof item === "object" &&
        Object.keys(item).length === (item.confirmed === undefined ? 4 : 5) &&
        ["venueId", "price", "publisher", "observedAt"].every((key) => Object.hasOwn(item, key)) &&
        typeof item.venueId === "string" &&
        typeof item.price === "number" &&
        Number.isFinite(item.price) &&
        (item.publisher === null || typeof item.publisher === "string") &&
        (item.observedAt === null || typeof item.observedAt === "string") &&
        (item.confirmed === undefined || item.confirmed === true),
    )
  );
}

export function startNearPriceTrustRequest(
  requestUrl: string,
  fetcher: typeof fetch = fetch,
): NearPriceTrustRequest {
  const controller = new AbortController();
  const promise = fetcher(requestUrl, {
    cache: "no-store",
    signal: controller.signal,
  }).then(async (response) => {
    if (!response.ok) {
      discardBody(response);
      throw new Error("near price trust read failed");
    }
    const body: unknown = await response.json();
    if (!isNearPriceTrustResponse(body)) {
      throw new Error("near price trust response invalid");
    }
    return body;
  });
  return {
    promise,
    signal: controller.signal,
    abort: () => controller.abort(),
  };
}

function degradedResponse(): NearPriceTrustResponse {
  return {
    status: "degraded",
    collectedAt: PINT_DATASET_OBSERVED_AT.toISOString().slice(0, 10),
    results: [],
  };
}

/** A logged pint is not in the listed evidence, so its card gives the price and the day. */
function withLoggedCards(view: NearPriceTrustView, cards: readonly NearMeCard[]): NearPriceTrustView {
  if (view === "loading") return view;
  const logged = cards.flatMap((card) => {
    const publisher = [CRAWL_PINT_DROP_SOURCE, PUB_SENT_SOURCE].find((source) => source === card.priceSource);
    const price = publisher ? comparablePint(card) : null;
    return !publisher || price === null ? [] : [{
      venueId: card.id, price, publisher, observedAt: card.priceObservedAt ?? null,
    }];
  });
  if (logged.length === 0) return view;
  const ids = new Set(logged.map((item) => item.venueId));
  return { ...view, results: [...logged, ...view.results.filter((item) => !ids.has(item.venueId))] };
}

/** `/near` evidence read. The generation guard and abort keep old area reads out. */
export function useNearPriceTrust(
  cards: readonly NearMeCard[],
  enabled: boolean,
  activeAnswerGeneration: number,
  completedAnswerGeneration: number | null,
): NearPriceTrustView | undefined {
  const requestUrl = useMemo(() => buildNearPriceTrustUrl(cards), [cards]);
  const answerComplete = activeAnswerGeneration === completedAnswerGeneration;
  const [resolved, setResolved] = useState<{
    requestUrl: string;
    view: NearPriceTrustView;
  }>();
  const generationRef = useRef(0);

  useEffect(() => {
    const generation = ++generationRef.current;
    if (!enabled || !requestUrl || !answerComplete) return;
    // An external server read owns this transition. Prices stay rendered.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setResolved({ requestUrl, view: "loading" });
    const request = startNearPriceTrustRequest(requestUrl);
    void request.promise
      .then((body) => {
        if (generation === generationRef.current) {
          setResolved({ requestUrl, view: body });
        }
      })
      .catch((error: unknown) => {
        if (request.signal.aborted) return;
        if (generation === generationRef.current) {
          setResolved({ requestUrl, view: degradedResponse() });
        }
        void error;
      });
    return () => request.abort();
  }, [activeAnswerGeneration, answerComplete, enabled, requestUrl]);

  const view = resolved?.requestUrl === requestUrl ? resolved.view : "loading";
  const shown = useMemo(() => withLoggedCards(view, cards), [cards, view]);
  return enabled && requestUrl && answerComplete ? shown : undefined;
}
