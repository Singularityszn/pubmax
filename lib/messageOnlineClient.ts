"use client";

import { useSyncExternalStore } from "react";
import { authedActionFetch, compositeActionSignal } from "@/lib/authedFetch";
import { readProviderAccountRevision } from "@/lib/authProviderRevision";
import { discardBody } from "@/lib/responseBody";

export class MessageOnlineRateLimitError extends Error {}

type Snapshot = { available: boolean; showOnline: boolean; online: readonly string[] };
const empty: Snapshot = { available: false, showOnline: true, online: [] };
let current = empty;
let snapshotRevision = readProviderAccountRevision();
let generation = 0;
let savingSetting = false;
const listeners = new Set<() => void>();
function publish(next: Snapshot) { current = next; snapshotRevision = readProviderAccountRevision(); for (const listener of listeners) listener(); }
export function clearMessageOnline() { generation++; publish(empty); }
export function messageOnlineSettingMatches(visible: boolean): boolean {
  return snapshotRevision === readProviderAccountRevision() && current.available && current.showOnline === visible;
}
export function useMessageOnline(): Snapshot {
  return useSyncExternalStore((listener) => { listeners.add(listener); return () => listeners.delete(listener); }, () => snapshotRevision === readProviderAccountRevision() ? current : empty, () => empty);
}
export async function updateMessageOnline(action: "beat" | "setting", visible?: boolean, signal?: AbortSignal): Promise<boolean> {
  if (action === "beat" && savingSetting) return false;
  const previous = current;
  if (action === "setting") {
    savingSetting = true;
    if (visible === false) publish({ ...current, showOnline: false, online: [] });
  }
  const attempt = ++generation;
  const revision = readProviderAccountRevision();
  try {
    const response = await authedActionFetch("/api/message-online", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify(action === "setting" ? { action, visible } : { action }),
      signal: signal ? compositeActionSignal([signal, AbortSignal.timeout(10_000)]) : AbortSignal.timeout(10_000),
    }, { requiresIdentity: true });
    if (!response.ok) {
      discardBody(response);
      const rateLimited = action === "setting" && response.status === 429;
      if (rateLimited && attempt === generation && revision === readProviderAccountRevision()) publish(previous);
      throw rateLimited ? new MessageOnlineRateLimitError("Online setting was not saved") : new Error("Online status unavailable");
    }
    const body: unknown = await response.json();
    if (attempt !== generation || revision !== readProviderAccountRevision() || signal?.aborted) return false;
    if (!body || typeof body !== "object" || !("available" in body) || body.available !== true ||
        !("online" in body) || !Array.isArray(body.online) || !("showOnline" in body) || typeof body.showOnline !== "boolean") {
      if (action === "setting") throw new Error("Online status could not be confirmed");
      publish(empty);
      return false;
    }
    publish({ available: true, showOnline: body.showOnline, online: body.online.filter((item): item is string => typeof item === "string") });
    return true;
  } catch (error) {
    if (attempt !== generation || revision !== readProviderAccountRevision() || signal?.aborted) return false;
    if (action === "setting" && !(error instanceof MessageOnlineRateLimitError)) {
      publish(empty);
    }
    throw error;
  } finally { if (action === "setting") savingSetting = false; }
}
