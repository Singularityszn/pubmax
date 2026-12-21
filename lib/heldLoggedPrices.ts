// One read of every logged price, held for a minute. It stands below the store
// that writes a price, because each write must drop it.

const HELD_MS = 60_000;
let held: { at: number; rows: Promise<unknown> } | null = null;

/** The held rows, or a new read. A failed read is not held. */
export function heldLoggedPrices<Rows>(read: () => Promise<Rows>): Promise<Rows> {
  if (held && Date.now() - held.at < HELD_MS) return held.rows as Promise<Rows>;
  const rows = read();
  const mine = { at: Date.now(), rows };
  held = mine;
  rows.catch(() => {
    if (held === mine) held = null;
  });
  return rows;
}

/**
 * The store with the named writes dropping the held read, before and after. The
 * drop after matters most: a read that runs during the write holds the old price.
 */
export function droppingHeldPrices<Store extends object, Write extends keyof Store>(store: Store, writes: readonly Write[]): Store {
  const dropping = writes.map((name) => {
    const write = store[name] as (...input: unknown[]) => Promise<unknown>;
    return [name, async (...input: unknown[]) => {
      held = null;
      try {
        return await write(...input);
      } finally {
        held = null;
      }
    }];
  });
  return { ...store, ...Object.fromEntries(dropping) };
}
