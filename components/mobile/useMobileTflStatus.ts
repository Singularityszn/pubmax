"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { isUrgentTubeStatus } from "@/lib/mapChromeTiers";
import { loadSurfaceJson, SURFACE_JUST_READ_MS } from "@/lib/surfaceDataCache";
import { useReconnectRecovery } from "@/lib/useReconnectRecovery";
import type { CityId } from "@/lib/cities";

export type Signal = { headline?: string; detail?: string; kind?: string; severity?: string; timeWindow?: string; areas?: string[]; sourceUrl?: string };
type TubeLine = { line?: string; status?: string; disruption?: string };
type TflPayload = { asOf?: string | null; signals?: Signal[]; tubeLines?: TubeLine[]; error?: string; stale?: boolean };
export type MobileTflStatus = { payload: TflPayload | null; failed: boolean; linesUnread: boolean; checking: boolean; issueCount: number; urgentCount: number; retry: () => void };

const TFL_STATUS_SURFACE_KEY = "/api/citymcp/status";
const TFL_STATUS_MAX_AGE_MS = 60_000;

/**
 * The route answers 200 when TfL does not. An error, or an answer with nothing
 * in it that is old or has no lines, cannot say that nothing is disrupted now.
 */
function isTflCheck(value: TflPayload): boolean {
  if (!value || typeof value !== "object" || value.error) return false;
  return Boolean((!value.stale && value.tubeLines) || value.signals?.length || value.tubeLines?.length);
}

export function useMobileTflStatus(cityId: CityId): MobileTflStatus {
  const isLondon = cityId === "london";
  const [payload, setPayload] = useState<TflPayload | null>(null);
  const [failed, setFailed] = useState(false);
  const [checking, setChecking] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!isLondon) return;
    const controller = new AbortController();
    void loadSurfaceJson<TflPayload>(
      TFL_STATUS_SURFACE_KEY,
      {
        signal: controller.signal,
        init: { headers: { accept: "application/json" } },
        maxAgeMs: TFL_STATUS_MAX_AGE_MS,
        validate: isTflCheck,
        freshForMs: attempt === 0 ? SURFACE_JUST_READ_MS : undefined,
      },
      (value) => {
        setPayload(value);
        setFailed(false);
        return Boolean(value.tubeLines);
      },
    ).then((outcome) => {
      if (controller.signal.aborted) return;
      setChecking(false);
      if (outcome === "failed") setFailed(true);
    });
    return () => controller.abort();
  }, [attempt, isLondon]);

  const retry = useCallback(() => {
    setFailed(false);
    setChecking(true);
    setAttempt((value) => value + 1);
  }, []);

  useReconnectRecovery(isLondon && failed, retry);

  const issueCount = useMemo(
    () => (payload?.signals?.length ?? 0) + (payload?.tubeLines?.filter((line) => line.status?.toLowerCase() !== "good service").length ?? 0),
    [payload],
  );
  const urgentCount = useMemo(
    () => payload?.tubeLines?.filter((line) => isUrgentTubeStatus(line.status)).length ?? 0,
    [payload],
  );
  return isLondon
    ? { payload, failed, linesUnread: Boolean(payload && !payload.tubeLines), checking, issueCount, urgentCount, retry }
    : { payload: null, failed: false, linesUnread: false, checking: false, issueCount: 0, urgentCount: 0, retry };
}
