// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  claimGuestMomentDraft,
  createMomentDraft,
  loadMomentDraft,
  MOMENT_GUEST_OWNER,
  saveMomentDraft,
  type MomentDraftV1,
} from "@/lib/momentDraft";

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
          return value === undefined ? undefined : structuredClone(value);
        },
        null,
        (request, value) => { request.result = value; },
      ),
      put: (row: { ownerKey?: unknown }) => this.enqueue(
        () => {
          const copy = structuredClone(row);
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
      this.rows.set(key, structuredClone(value));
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

class FakeFactory {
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

function useIndexedDb(factory: FakeFactory | null): void {
  if (factory) Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: factory });
  else Reflect.deleteProperty(globalThis, "indexedDB");
}

function draft(ownerKey: string, caption: string): MomentDraftV1 {
  return {
    ...createMomentDraft(ownerKey, `${ownerKey}-draft`, "2026-12-24T00:00:00.000Z"),
    caption,
    revision: 3,
  };
}

beforeEach(() => {
  localStorage.clear();
  useIndexedDb(null);
});

afterEach(() => {
  useIndexedDb(null);
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("claiming a guest Moment draft", () => {
  it("moves the expected guest to an empty owner in one transaction and waits for commit", async () => {
    const factory = new FakeFactory();
    useIndexedDb(factory);
    await saveMomentDraft(draft(MOMENT_GUEST_OWNER, "guest first"));
    const expected = await loadMomentDraft(MOMENT_GUEST_OWNER);
    expect(expected?.caption).toBe("guest first");

    factory.transactions.length = 0;
    factory.holdCompletion = true;
    const held = Promise.withResolvers<void>();
    factory.onHold = () => held.resolve();
    let settled = false;
    const pending = claimGuestMomentDraft("host", expected!).then((result) => {
      settled = true;
      return result;
    });
    await held.promise;
    await Promise.resolve();
    expect(settled).toBe(false);
    expect(factory.transactions).toEqual(["readwrite"]);

    factory.holdCompletion = false;
    factory.release();
    await expect(pending).resolves.toMatchObject({
      status: "claimed",
      draft: { ownerKey: "host", caption: "guest first" },
    });
    expect(await loadMomentDraft(MOMENT_GUEST_OWNER)).toBeNull();
    expect((await loadMomentDraft("host"))?.caption).toBe("guest first");
  });

  it.each([
    ["a quota error on the owner copy", (factory: FakeFactory) => {
      factory.failPut = (row) => row.ownerKey === "host"
        ? new DOMException("Quota exceeded", "QuotaExceededError")
        : null;
    }],
    ["an interrupted guest delete", (factory: FakeFactory) => {
      factory.failDelete = () => new DOMException("Interrupted", "AbortError");
    }],
  ])("rolls back the guest claim on %s", async (_label, configure) => {
    const factory = new FakeFactory();
    useIndexedDb(factory);
    await saveMomentDraft(draft(MOMENT_GUEST_OWNER, "guest first"));
    const expected = await loadMomentDraft(MOMENT_GUEST_OWNER);
    configure(factory);

    await expect(claimGuestMomentDraft("host", expected!)).resolves.toEqual({ status: "failed" });
    expect((await loadMomentDraft(MOMENT_GUEST_OWNER))?.caption).toBe("guest first");
    expect(await loadMomentDraft("host")).toBeNull();
  });

  it("does not overwrite a newer owner or move a newer guest", async () => {
    const factory = new FakeFactory();
    useIndexedDb(factory);
    await saveMomentDraft(draft(MOMENT_GUEST_OWNER, "guest first"));
    await saveMomentDraft(draft("host", "owner newer"));
    const guest = await loadMomentDraft(MOMENT_GUEST_OWNER);
    await expect(claimGuestMomentDraft("host", guest!)).resolves.toMatchObject({
      status: "occupied",
      draft: { caption: "owner newer" },
    });
    expect((await loadMomentDraft("host"))?.caption).toBe("owner newer");
    expect((await loadMomentDraft(MOMENT_GUEST_OWNER))?.caption).toBe("guest first");

    const changed = new FakeFactory();
    useIndexedDb(changed);
    await saveMomentDraft(draft(MOMENT_GUEST_OWNER, "guest first"));
    const expected = await loadMomentDraft(MOMENT_GUEST_OWNER);
    await saveMomentDraft(draft(MOMENT_GUEST_OWNER, "guest newer"));
    await expect(claimGuestMomentDraft("host", expected!)).resolves.toEqual({ status: "superseded" });
    expect((await loadMomentDraft(MOMENT_GUEST_OWNER))?.caption).toBe("guest newer");
    expect(await loadMomentDraft("host")).toBeNull();
  });

  it("moves fallback storage only when it can keep the guest intact", async () => {
    await saveMomentDraft(draft(MOMENT_GUEST_OWNER, "guest first"));
    const expected = await loadMomentDraft(MOMENT_GUEST_OWNER);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    await expect(claimGuestMomentDraft("host", expected!)).resolves.toEqual({ status: "failed" });
    expect((await loadMomentDraft(MOMENT_GUEST_OWNER))?.caption).toBe("guest first");
    expect(await loadMomentDraft("host")).toBeNull();

    vi.restoreAllMocks();
    await expect(claimGuestMomentDraft("host", expected!)).resolves.toMatchObject({
      status: "claimed",
      draft: { ownerKey: "host", caption: "guest first" },
    });
    expect(await loadMomentDraft(MOMENT_GUEST_OWNER)).toBeNull();
    expect((await loadMomentDraft("host"))?.caption).toBe("guest first");
  });

  it("does not overwrite newer fallback records", async () => {
    await saveMomentDraft(draft(MOMENT_GUEST_OWNER, "guest first"));
    await saveMomentDraft(draft("host", "owner newer"));
    const guest = await loadMomentDraft(MOMENT_GUEST_OWNER);
    await expect(claimGuestMomentDraft("host", guest!)).resolves.toMatchObject({
      status: "occupied",
      draft: { caption: "owner newer" },
    });
    expect((await loadMomentDraft(MOMENT_GUEST_OWNER))?.caption).toBe("guest first");

    localStorage.clear();
    await saveMomentDraft(draft(MOMENT_GUEST_OWNER, "guest first"));
    const expected = await loadMomentDraft(MOMENT_GUEST_OWNER);
    await saveMomentDraft(draft(MOMENT_GUEST_OWNER, "guest newer"));
    await expect(claimGuestMomentDraft("host", expected!)).resolves.toEqual({ status: "superseded" });
    expect((await loadMomentDraft(MOMENT_GUEST_OWNER))?.caption).toBe("guest newer");
    expect(await loadMomentDraft("host")).toBeNull();
  });
});
