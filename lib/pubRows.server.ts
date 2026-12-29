// WHICH PRIVATE ROWS A PUB READS. The one owner for a pub's cost and stock stores.
//
// Every such row records the account that wrote it in `written_by`. A pub reads
// a row only while that account is one of its verified operators. So a later
// operator of the same pub never reads an earlier operator's figures, two staff
// of one pub share, and a revoke hides rows without deleting them. `written_by`
// is part of every key, so rows of two operators never meet in one constraint
// and a write by one cannot tell or change what the other holds.

import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";

import { whereVenueIdIn } from "@/lib/storeBackend";
import { storedVenueIds } from "@/lib/venueAliases";
import { venueOperatorsStore } from "@/lib/venueOperatorsStore";

/** PostgREST answers at most this many rows, whatever limit a query asks for. */
const PAGE = 1000;

/** Every id the pub was stored under, and the accounts whose rows it reads. */
export type PubRows = { ids: string[]; writers: string[] };

export function sameAuthors(start: PubRows, current: PubRows) {
  return start.ids[0] === current.ids[0] && start.ids.length === current.ids.length && start.ids.every(id => current.ids.includes(id))
    && start.writers.length === current.writers.length && start.writers.every(id => current.writers.includes(id));
}

// A temporary team change could expose another writer's figures or hide a
// saved report and make the pub appear to have sold nothing.
const reportReaders = new AsyncLocalStorage<{ venueId: string; before: PubRows }>();

class TeamChanged extends Error {}

export async function withReportReaders<T>(venueId: string, before: PubRows, read: () => Promise<T>): Promise<T | null> {
  try {
    return await reportReaders.run({ venueId, before }, read);
  } catch (error) {
    if (error instanceof TeamChanged) return null;
    throw error;
  }
}

/** THROWS when the pub's operators cannot be read, so a fault never opens another operator's rows. */
export async function pubRows(venueId: string): Promise<PubRows> {
  const [ids, writers] = await Promise.all([storedVenueIds(venueId), venueOperatorsStore().verifiedOperatorAccountIds(venueId)]);
  const report = reportReaders.getStore();
  if (report?.venueId === venueId && !sameAuthors(report.before, { ids, writers })) {
    throw new TeamChanged("The pub team changed during the report");
  }
  return { ids, writers };
}

/** The table's rows this pub reads: under any id it has had, written by an account that runs it now. */
export function visible<Q>(query: Q, { ids, writers }: PubRows): Q {
  return (whereVenueIdIn(query, ids) as unknown as { in(column: string, values: readonly string[]): Q }).in("written_by", writers);
}

type Answer<T> = { data: T[] | null; error: { message: string } | null };

/**
 * Every row of a read, a page at a time. It stops at the first page that is not full, so it leaves no row out.
 * THROWS on a failed page, and when the read holds more than `most` rows: a total over part of the rows is a wrong total.
 */
export async function everyRow<T>(page: (from: number, to: number) => PromiseLike<Answer<T>>, most = Infinity): Promise<T[]> {
  const found: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    found.push(...(data ?? []));
    if (found.length > most) throw new Error(`More than ${most} rows`);
    if ((data ?? []).length < PAGE) return found;
  }
}
