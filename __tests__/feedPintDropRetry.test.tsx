// @vitest-environment jsdom

import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PintDropDTO } from "@/lib/feed";
import { defined } from "@/__tests__/helpers/defined";

const card = vi.hoisted(() => ({ retry: null as null | ((id: string) => Promise<void>) }));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => ({ handle: "alice" }) }));
vi.mock("@/lib/authClient", () => ({ getAccessToken: async () => "test-token" }));
vi.mock("@/components/map/composer/proposeWithTags", () => ({ proposeWithTagsForDrop: vi.fn() }));

import PintDropRecovery from "@/app/social/PintDropRecovery";
import { useOptimisticSpillRetry } from "@/components/feed/useOptimisticSpillRetry";
import { setProviderIdentity } from "@/lib/authProviderRevision";
import { publishAuthActionState } from "@/lib/authedFetch";
import { proposeWithTagsForDrop } from "@/components/map/composer/proposeWithTags";
import {
  buildOptimisticSpillDrop, buildOptimisticSpillRetryPayload, createOptimisticSpillPhotoPreview,
  failOptimisticSpill, readOptimisticSpills, upsertOptimisticSpill, writeOptimisticSpills,
} from "@/lib/optimisticSpillPost";
import { jpegFile } from "@/__tests__/helpers/jpegFile";

function RetryProbe() {
  const retry = useOptimisticSpillRetry();
  useEffect(() => { card.retry = retry; }, [retry]);
  return null;
}

type Request = { body: FormData; resolve: (response: Response) => void; reject: (error: Error) => void };
let requests: Request[];
let container: HTMLDivElement;
let root: Root;

function seed(id: string, receiptPhotoUrl: string | null = null) {
  const input = {
    clientRequestId: id, venueId: "venue-1", venueName: "The Pub", handle: "alice",
    priceGbp: "3.25", drink: "Pale ale", passedDownNote: "", era: "", visibility: "public" as const,
    vibeTags: [], pintPhotoUrl: null, venuePhotoUrl: null, receiptPhotoUrl,
    measure: "half" as const, measureLabel: "", createdAt: "2026-11-10T12:00:00.000Z",
    withHandles: ["bob"],
  };
  writeOptimisticSpills(localStorage, failOptimisticSpill(
    upsertOptimisticSpill(readOptimisticSpills(localStorage), buildOptimisticSpillDrop(input), buildOptimisticSpillRetryPayload(input)),
    id, "Offline",
  ));
}

function saved(id: string): PintDropDTO {
  return {
    id, venueId: "venue-1", handle: "alice", priceGbp: 3.25, drink: "Pale ale",
    passedDownNote: "", era: "", provenance: "contributor", createdAt: "2026-11-10T12:00:00.000Z",
    pintPhotoUrl: null, venuePhotoUrl: null,
  };
}

async function start(id = "request-1") {
  let pending!: Promise<void>;
  await act(async () => { pending = card.retry!(id); });
  return { pending };
}

beforeEach(async () => {
  vi.clearAllMocks();
  card.retry = null;
  requests = [];
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  setProviderIdentity("supabase", "account-a");
  publishAuthActionState({ status: "signed-in", identityResolved: true });
  localStorage.setItem("pubmax_handle", "alice");
  seed("request-1");
  seed("request-2");
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("fetch", vi.fn((_url: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === "POST") {
      return new Promise<Response>((resolve, reject) => requests.push({ body: init.body as FormData, resolve, reject }));
    }
    return Promise.resolve(Response.json({ drops: [], summaries: {} }));
  }));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => { root.render(createElement(RetryProbe)); });
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
  vi.unstubAllGlobals();
});

it("retries the submitted measure and reconciles only its own request", async () => {
  const { pending } = await start();
  expect(requests).toHaveLength(1);
  expect(defined(requests[0]).body.get("measure")).toBe("half");
  expect(defined(requests[0]).body.get("priceGbp")).toBe("3.25");
  await act(async () => {
    defined(requests[0]).resolve(Response.json({ drop: saved("saved-1") }));
    await pending;
  });
  expect(readOptimisticSpills(localStorage).map(({ drop }) => drop.id)).toEqual([
    "saved-1", "optimistic-request-2",
  ]);
  expect(proposeWithTagsForDrop).toHaveBeenCalledWith(saved("saved-1"), ["bob"]);
});

it.each(["success", "refusal", "network"] as const)("drops a stale account's %s without local effects", async (outcome) => {
  const { pending } = await start();
  setProviderIdentity("supabase", "account-b");
  localStorage.clear();
  seed("request-1");
  localStorage.setItem("pubmax_handle", "charlie");
  const before = readOptimisticSpills(localStorage);
  await act(async () => {
    if (outcome === "network") defined(requests[0]).reject(new Error("Offline again"));
    else defined(requests[0]).resolve(outcome === "success"
      ? Response.json({ drop: saved("stale-drop") })
      : Response.json({ error: "Refused" }, { status: 422 }));
    await pending;
  });
  expect(readOptimisticSpills(localStorage)).toEqual(before);
  expect(localStorage.getItem("pubmax_handle")).toBe("charlie");
  expect(proposeWithTagsForDrop).not.toHaveBeenCalled();
});

it("does not POST an old payload if the account changes during preparation", async () => {
  await act(async () => {
    const pending = card.retry!("request-1");
    setProviderIdentity("supabase", "account-b");
    localStorage.clear();
    seed("request-1");
    await pending;
  });
  expect(requests).toHaveLength(0);
  expect(defined(readOptimisticSpills(localStorage)[0]).drop.optimistic).toMatchObject({ state: "failed", message: "Offline" });
});

it("rejects duplicate retries and permits independent requests and later retries", async () => {
  const first = await start();
  const duplicate = await start();
  const second = await start("request-2");
  await duplicate.pending;
  expect(requests).toHaveLength(2);
  await act(async () => {
    defined(requests[1]).resolve(Response.json({ drop: saved("saved-2") }));
    defined(requests[0]).reject(new Error("Connection lost"));
    await Promise.all([first.pending, second.pending]);
  });
  expect(readOptimisticSpills(localStorage).find((entry) => entry.clientRequestId === "request-1")?.drop.optimistic)
    .toMatchObject({ state: "failed", canRetry: true, message: "Connection lost" });
  expect(readOptimisticSpills(localStorage).find((entry) => entry.clientRequestId === "request-2")?.drop.id).toBe("saved-2");
  const retry = await start();
  expect(requests).toHaveLength(3);
  await act(async () => {
    defined(requests[2]).resolve(Response.json({ drop: saved("saved-1") }));
    await retry.pending;
  });
  expect(readOptimisticSpills(localStorage).find((entry) => entry.clientRequestId === "request-1")?.drop.id).toBe("saved-1");
});

it.each([["DAILY_PRICE_LIMIT", 409, false], ["INVALID_REQUEST", 400, false], ["RATE_LIMITED", 429, true]] as const)(
  "after a %s retry, keeps the price to send again only if that can work", async (code, status, canRetry) => {
    const { pending } = await start();
    await act(async () => {
      defined(requests[0]).resolve(Response.json({ error: "Not today.", code }, { status }));
      await pending;
    });
    const held = readOptimisticSpills(localStorage).find((entry) => entry.clientRequestId === "request-1")?.drop.optimistic;
    expect(held).toMatchObject({ state: "failed", message: "Not today.", canRetry });
    expect(Boolean(held?.refused)).toBe(!canRetry);
  },
);

it.each(["writable", "blocked"])("lists each refused price once when storage is %s", async (storage) => {
  for (const id of ["request-1", "request-2"]) {
    writeOptimisticSpills(localStorage, failOptimisticSpill(readOptimisticSpills(localStorage), id, `No to ${id}.`, false));
  }
  const setItem = vi.spyOn(Storage.prototype, "setItem");
  if (storage === "blocked") setItem.mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
  try {
    await act(async () => { root.render(createElement(PintDropRecovery, { handle: "alice" })); });
    const reasons = [...container.querySelectorAll('[role="alert"]')].map((line) => line.textContent);
    expect(reasons.toSorted()).toEqual(["No to request-1.", "No to request-2."]);
  } finally {
    setItem.mockRestore();
  }
});

it("sends a conflicted retry as a new drop under one fresh key that later retries keep", async () => {
  vi.stubGlobal("URL", Object.assign(class extends URL {}, {
    createObjectURL: vi.fn(() => "blob:bill"),
    revokeObjectURL: vi.fn(),
  }));
  const bill = new Blob([jpegFile("bill.jpg")], { type: "image/jpeg" });
  seed("request-1", createOptimisticSpillPhotoPreview(bill));
  const entry = () => readOptimisticSpills(localStorage).find((stored) => stored.clientRequestId === "request-1");

  const conflicted = await start();
  expect(defined(requests[0]).body.get("clientRequestId")).toBe("request-1");
  await act(async () => {
    defined(requests[0]).resolve(Response.json(
      { error: "You already sent that with other details.", code: "IDEMPOTENCY_CONFLICT" },
      { status: 409 },
    ));
    await conflicted.pending;
  });
  expect(entry()?.drop.optimistic).toMatchObject({ state: "failed", canRetry: true });

  const resent = await start();
  const freshKey = defined(requests[1]).body.get("clientRequestId");
  expect(freshKey).toEqual(expect.any(String));
  expect(freshKey).not.toBe("request-1");
  expect(defined(requests[1]).body.get("receipt_photo")).toBeInstanceOf(Blob);
  await act(async () => {
    defined(requests[1]).reject(new Error("Connection lost"));
    await resent.pending;
  });

  const again = await start();
  expect(defined(requests[2]).body.get("clientRequestId")).toBe(freshKey);
  expect(defined(requests[2]).body.get("receipt_photo")).toBeInstanceOf(Blob);
  await act(async () => {
    defined(requests[2]).resolve(Response.json({ drop: saved("saved-1") }));
    await again.pending;
  });
  expect(entry()?.drop.id).toBe("saved-1");
});
