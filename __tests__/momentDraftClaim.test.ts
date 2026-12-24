// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FakeFactory, useIndexedDb } from "@/__tests__/helpers/fakeDraftDb";
import {
  claimGuestMomentDraft,
  createMomentDraft,
  loadMomentDraft,
  MOMENT_GUEST_OWNER,
  saveMomentDraft,
  type MomentDraftV1,
} from "@/lib/momentDraft";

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

  it.each([["the draft database", true], ["fallback storage", false]])(
    "replaces only an untouched account blank in %s",
    async (_label, database) => {
      if (database) useIndexedDb(new FakeFactory());
      await saveMomentDraft(draft(MOMENT_GUEST_OWNER, "guest first"));
      const guest = await loadMomentDraft(MOMENT_GUEST_OWNER);

      for (const kept of [{ revision: 2 }, { serverMemoryId: "memory-1" }, { memoryTitle: "Friday detour" }]) {
        await saveMomentDraft({ ...createMomentDraft("host"), ...kept });
        await expect(claimGuestMomentDraft("host", guest!)).resolves.toMatchObject({ status: "occupied", draft: kept });
      }

      await saveMomentDraft(createMomentDraft("host"));
      await expect(claimGuestMomentDraft("host", guest!)).resolves.toMatchObject({ status: "claimed" });
      expect((await loadMomentDraft("host"))?.caption).toBe("guest first");
      expect(await loadMomentDraft(MOMENT_GUEST_OWNER)).toBeNull();
    },
  );

  it.each([["the draft database", true], ["fallback storage", false]])(
    "never calls an account occupied by the guest draft another tab moved into it, in %s",
    async (_label, database) => {
      if (database) useIndexedDb(new FakeFactory());
      await saveMomentDraft(draft(MOMENT_GUEST_OWNER, "guest first"));
      const seen = await loadMomentDraft(MOMENT_GUEST_OWNER);
      await claimGuestMomentDraft("host", seen!);
      await expect(claimGuestMomentDraft("host", seen!)).resolves.toEqual({ status: "superseded" });
      expect((await loadMomentDraft("host"))?.caption).toBe("guest first");
    },
  );

  it("reports a photo the device could not keep", async () => {
    const factory = new FakeFactory();
    useIndexedDb(factory);
    factory.failPut = () => new DOMException("Quota exceeded", "QuotaExceededError");
    await expect(saveMomentDraft(draft("host", "words"))).resolves.toBe(false);
    factory.failPut = null;
    await expect(saveMomentDraft(draft("host", "words"))).resolves.toBe(true);
  });
});
