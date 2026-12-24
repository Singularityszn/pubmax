/** The rows whose decision is still being sent. One that ends leaves the others busy. */
export type BusyRows = ReadonlySet<string>;

export const NO_BUSY_ROWS: BusyRows = new Set();

export const withRow = (id: string) => (rows: BusyRows): BusyRows => new Set(rows).add(id);

export const withoutRow = (id: string) => (rows: BusyRows): BusyRows =>
  new Set([...rows].filter((row) => row !== id));
