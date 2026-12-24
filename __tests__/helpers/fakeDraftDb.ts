// An in-memory IndexedDB with one store, real rollback and injectable failures.

/** A database keeps a File a File. jsdom's does not survive structuredClone. */
function cloneRow(value: unknown): unknown {
  if (value instanceof Blob || typeof value !== "object" || value === null) return value;
  if (Array.isArray(value)) return value.map(cloneRow);
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, cloneRow(item)]));
}

type Handler = (() => void) | null;

class FakeRequest {
  result: unknown = undefined;
  error: Error | null = null;
  onsuccess: Handler = null;
  onerror: Handler = null;
  onupgradeneeded: Handler = null;
}

class FakeTransaction {
  oncomplete: Handler = null;
  onabort: Handler = null;
  onerror: Handler = null;
  error: Error | null = null;
  private snapshot: Map<string, unknown>;
  private settled = false;
  private aborted = false;
  private pending = 0;

  constructor(
    private rows: Map<string, unknown>,
    private factory: FakeFactory,
  ) {
    this.snapshot = new Map(rows);
  }

  objectStore(): IDBObjectStore {
    return {
      get: (key: string) => this.enqueue(
        () => {
          const value = this.rows.get(key);
          return value === undefined ? undefined : cloneRow(value);
        },
        null,
        (request, value) => { request.result = value; },
      ),
      put: (row: { ownerKey?: unknown }) => this.enqueue(
        () => {
          const copy = cloneRow(row);
          this.rows.set(String(row.ownerKey), copy);
          return row.ownerKey;
        },
        this.factory.failPut?.(row) ?? null,
        (request, value) => { request.result = value; },
      ),
      delete: (key: string) => this.enqueue(
        () => {
          this.rows.delete(key);
          return undefined;
        },
        this.factory.failDelete?.(key) ?? null,
        (request, value) => { request.result = value; },
      ),
    } as unknown as IDBObjectStore;
  }

  abort(): void {
    if (this.settled || this.aborted) return;
    this.aborted = true;
    this.rows.clear();
    for (const [key, value] of this.snapshot) {
      this.rows.set(key, cloneRow(value));
    }
    queueMicrotask(() => {
      this.settled = true;
      this.onabort?.();
    });
  }

  completeNow(): void {
    if (this.settled || this.aborted || this.pending > 0) return;
    this.settled = true;
    this.oncomplete?.();
  }

  private enqueue(
    action: () => unknown,
    failure: Error | null,
    deliver: (request: FakeRequest, value: unknown) => void,
  ): FakeRequest {
    const request = new FakeRequest();
    this.pending += 1;
    queueMicrotask(() => {
      if (this.settled || this.aborted) {
        this.pending -= 1;
        return;
      }
      if (failure) {
        this.pending -= 1;
        request.error = failure;
        this.error ??= failure;
        request.onerror?.();
        this.abort();
        return;
      }
      let value: unknown;
      try {
        value = action();
      } catch (error) {
        this.pending -= 1;
        request.error = error instanceof Error ? error : new Error("Fake request failed.");
        this.error ??= request.error;
        request.onerror?.();
        this.abort();
        return;
      }
      this.pending -= 1;
      deliver(request, value);
      request.onsuccess?.();
      queueMicrotask(() => this.maybeComplete());
    });
    return request;
  }

  private maybeComplete(): void {
    if (this.settled || this.aborted || this.pending > 0) return;
    if (this.factory.holdCompletion) {
      if (!this.factory.held.includes(this)) {
        this.factory.held.push(this);
        this.factory.onHold?.();
      }
      return;
    }
    this.completeNow();
  }
}

class FakeDatabase {
  stores = new Map<string, Map<string, unknown>>();
  objectStoreNames = { contains: (name: string) => this.stores.has(name) };

  constructor(private factory: FakeFactory) {}

  createObjectStore(name: string): IDBObjectStore {
    this.stores.set(name, new Map());
    return {} as IDBObjectStore;
  }

  transaction(name: string, mode: IDBTransactionMode = "readonly"): IDBTransaction {
    const rows = this.stores.get(name);
    if (!rows) throw new Error(`Missing object store: ${name}`);
    this.factory.transactions.push(mode);
    return new FakeTransaction(rows, this.factory) as unknown as IDBTransaction;
  }

  close(): void {}
}

export class FakeFactory {
  databases = new Map<string, FakeDatabase>();
  failPut: ((row: { ownerKey?: unknown }) => Error | null) | null = null;
  failDelete: ((key: string) => Error | null) | null = null;
  holdCompletion = false;
  held: FakeTransaction[] = [];
  onHold: (() => void) | null = null;
  transactions: IDBTransactionMode[] = [];

  open(name: string): FakeRequest {
    const request = new FakeRequest();
    queueMicrotask(() => {
      let database = this.databases.get(name);
      const fresh = !database;
      if (!database) {
        database = new FakeDatabase(this);
        this.databases.set(name, database);
      }
      request.result = database;
      if (fresh) request.onupgradeneeded?.();
      request.onsuccess?.();
    });
    return request;
  }

  release(): void {
    const held = this.held.splice(0);
    for (const transaction of held) transaction.completeNow();
  }
}

export function useIndexedDb(factory: FakeFactory | null): void {
  if (factory) Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: factory });
  else Reflect.deleteProperty(globalThis, "indexedDB");
}
