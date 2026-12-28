import "server-only";

// ONE PLAN GET ASKS EACH QUESTION ONCE.
//
// A plan GET passes through several owners: the state read, the seat check and
// the vibe tally. Each one proved again that the Plan exists, and the routes
// that check the seat twice read the crew twice. Inside one request those are
// the same question, so the answer is shared.
//
// The answers live for one request and never cross to another. Only GET handlers
// use this, because a write must read its own change.

import { AsyncLocalStorage } from "node:async_hooks";

const requestReads = new AsyncLocalStorage<Map<string, Promise<unknown>>>();

/** Wrap one read-only plan GET so its repeated plan reads share one database trip. */
export function withPlanRequestReads<Args extends unknown[]>(
  handler: (...args: Args) => Promise<Response>,
): (...args: Args) => Promise<Response> {
  return (...args) => requestReads.run(new Map(), () => handler(...args));
}

/** Inside a wrapped GET, ask once per key. Anywhere else, every call asks. */
export function oncePerPlanRequest<T>(key: string, read: () => Promise<T>): Promise<T> {
  const reads = requestReads.getStore();
  if (!reads) return read();
  const asked = reads.get(key) as Promise<T> | undefined;
  if (asked) return asked;
  const pending = read();
  reads.set(key, pending);
  return pending;
}
