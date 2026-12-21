// @vitest-environment jsdom
// Each persistence object below is one tab. The double keeps the HttpOnly
// cookies as the server does: only an answer changes them.
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { createResumePersistence } from "@/lib/authResumePersistence";
import { fetchResumeHint, redeemPersistedSession } from "@/lib/authSessionResumeClient";
import { markSignOut, SIGN_OUT_MARK_CLEAR, signOutUnconfirmed } from "@/lib/signOutMark";

const session = (id: string, token = `rt_${id}`) => ({ access_token: `at_${id}`, refresh_token: token, user: { id } });

let cookie: string | null;
let online: boolean;
let requests: string[];
let hold: Promise<void> | null;

beforeEach(() => {
  document.cookie = SIGN_OUT_MARK_CLEAR;
  cookie = "rt_reader"; online = true; requests = []; hold = null;
  vi.stubGlobal("fetch", async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) as { action: string; refreshToken?: string } : null;
    requests.push(body?.action ?? init?.method ?? "GET");
    const marked = signOutUnconfirmed();
    await hold;
    if (!online) throw new TypeError("offline");
    if (init?.method === "DELETE") { cookie = null; document.cookie = SIGN_OUT_MARK_CLEAR; }
    if (body?.action === "persist") { cookie = body.refreshToken ?? null; if (marked) document.cookie = SIGN_OUT_MARK_CLEAR; }
    return Response.json({ status: "stored" });
  });
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it("keeps a sign-out without signal until the server confirms it", async () => {
  const tab = createResumePersistence();
  online = false;
  await tab.clear();
  await expect(tab.clearCookie()).resolves.toBe(false);
  expect(cookie).toBe("rt_reader");

  online = true;
  await expect(fetchResumeHint()).resolves.toEqual({ status: "absent" });
  await expect(redeemPersistedSession()).resolves.toEqual({ status: "none" });
  expect(requests).toEqual(["DELETE"]);

  await expect(createResumePersistence().clearCookie()).resolves.toBe(true);
  expect(cookie).toBeNull();
  expect(signOutUnconfirmed()).toBe(false);
});

it("never lets a late DELETE remove the cookie of a new sign-in by the same person", async () => {
  markSignOut();
  let release!: () => void;
  hold = new Promise<void>((resolve) => { release = resolve; });
  const saved = createResumePersistence().persist(session("reader", "rt_again"), null);
  const late = createResumePersistence().clearCookie();
  release();
  await expect(Promise.all([saved, late])).resolves.toEqual([true, true]);
  expect(requests).toEqual(["persist"]);
  expect(cookie).toBe("rt_again");
});

it("drops a save that waited for signal before the sign-out", async () => {
  vi.useFakeTimers();
  const tab = createResumePersistence();
  online = false;
  const saved = tab.persist(session("reader", "rt_old"), null);
  await vi.advanceTimersByTimeAsync(0);
  markSignOut();
  online = true;
  await vi.runAllTimersAsync();
  await saved;
  expect(requests).toEqual(["persist"]);
  expect(cookie).toBe("rt_reader");
});
