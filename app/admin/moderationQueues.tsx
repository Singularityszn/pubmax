"use client";

import type { ReactNode } from "react";

import ReadUnavailable from "@/components/ui/read-unavailable";
import { discardBody } from "@/lib/responseBody";

export type QueueRead<T> =
  | { status: "ready"; rows: T[] }
  | { status: "failed" }
  | { status: "denied" };

/** What the screen knows about a queue. No entry means nobody has read it yet. */
export type QueueStates<Key extends string> = Partial<Record<Key, QueueRead<unknown>["status"]>>;

/** One moderator queue. A read that did not answer is `failed`, never an empty list. */
export async function readQueue<T>(
  request: Promise<Response>,
  rowsOf: (body: Record<string, unknown>) => unknown,
): Promise<QueueRead<T>> {
  try {
    const response = await request;
    if (!response.ok) {
      discardBody(response);
      return { status: response.status === 403 ? "denied" : "failed" };
    }
    const body = (await response.json()) as Record<string, unknown>;
    const rows = body.degraded ? null : rowsOf(body);
    return Array.isArray(rows) ? { status: "ready", rows: rows as T[] } : { status: "failed" };
  } catch {
    return { status: "failed" };
  }
}

export function rowsRead<T>(read: QueueRead<T>): T[] {
  return read.status === "ready" ? read.rows : [];
}

/** Stands where a queue's rows would. Only a queue that was read may say it is empty. */
export function EmptyQueue({
  state,
  subject,
  busy,
  onRetry,
  children,
}: {
  state: QueueRead<unknown>["status"] | undefined;
  subject: string;
  busy: boolean;
  onRetry: () => void;
  children: ReactNode;
}) {
  if (state === "ready") return <div className="admin-empty">{children}</div>;
  if (state === undefined) {
    return <div className="admin-empty">{busy ? `Loading ${subject}…` : "Not loaded yet."}</div>;
  }
  return <ReadUnavailable subject={subject} pending={busy} onRetry={onRetry} />;
}
