// @vitest-environment jsdom
// Each persistence object below is one tab. They share the cookie lock and
// localStorage, as tabs do. The double keeps the HttpOnly cookies as the server
// does: only an answer changes them.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createResumePersistence } from "@/lib/authResumePersistence";
import { fetchResumeHint, persistSessionForResume, redeemPersistedSession } from "@/lib/authSessionResumeClient";
import { setSessionStorageSlot, withSessionAside } from "@/lib/browserSessionStore";
import { beginSignOut } from "@/lib/signOutDeparture";
import { markSignOut, SIGN_OUT_MARK_CLEAR, signOutUnconfirmed } from "@/lib/signOutMark";

const KEY = "sb-test-auth-token";
/** One person. Every sign-in has its own session id in the token, as Supabase gives it. */
function signIn(sessionNumber: number, token = `rt_${sessionNumber}`) {
  const claims = { sub: "reader", session_id: `00000000-0000-4000-8000-00000000000${sessionNumber}` };
  return { access_token: `h.${btoa(JSON.stringify(claims))}.s`, refresh_token: token, user: { id: "reader" } };
}
const hold = (session: ReturnType<typeof signIn>) => localStorage.setItem(KEY, JSON.stringify(session));

let cookie: string | null;
let online: boolean;
let requests: string[];
let gate: Promise<void> | null;

/** The next answer waits, and so does the turn of every later request. */
function holdAnswer(): () => void {
  let release!: () => void;
  gate = new Promise<void>((resolve) => { release = resolve; });
  return release;
}

beforeEach(() => {
  document.cookie = SIGN_OUT_MARK_CLEAR;
  localStorage.clear();
  cookie = "rt_0"; online = true; requests = []; gate = null;
  vi.stubGlobal("fetch", async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) as { action: string; refreshToken?: string } : null;
    requests.push(body?.refreshToken ?? body?.action ?? init?.method ?? "GET");
    await gate;
    if (!online) throw new TypeError("offline");
    if (init?.method === "DELETE") { cookie = null; document.cookie = SIGN_OUT_MARK_CLEAR; }
    if (body?.action === "persist") cookie = body.refreshToken ?? null;
    return Response.json({ status: "stored" });
  });
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); setSessionStorageSlot(null); });

describe.each(["readable", "blocked"])("with %s session storage", (storage) => {
  beforeEach(() => { if (storage === "readable") setSessionStorageSlot({ storage: localStorage, key: KEY }); });

  it("keeps a sign-out without signal until the server confirms it", async () => {
    const tab = createResumePersistence();
    online = false;
    markSignOut();
    await expect(tab.clearCookie()).resolves.toBe(false);
    expect(cookie).toBe("rt_0");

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
    hold(signIn(2));
    const release = holdAnswer();
    const saved = createResumePersistence().persist(signIn(2), localStorage);
    const late = createResumePersistence().clearCookie();
    release();
    await expect(Promise.all([saved, late])).resolves.toEqual([true, true]);
    expect(requests).toEqual(["rt_2"]);
    expect(cookie).toBe("rt_2");
    expect(signOutUnconfirmed()).toBe(false);
  });

  it("lets a sign-in form save a new sign-in, and lift the mark, when no DELETE ever succeeds", async () => {
    markSignOut();
    hold(signIn(2));
    await expect(persistSessionForResume(signIn(2))).resolves.toBe("stored");
    expect(cookie).toBe("rt_2");
    expect(signOutUnconfirmed()).toBe(false);
  });

  it("drops a save that waited for its turn while another tab signed out", async () => {
    hold(signIn(1));
    const release = holdAnswer();
    const first = createResumePersistence().persist(signIn(1), localStorage);
    await vi.waitFor(() => expect(requests).toEqual(["rt_1"]));
    const waiting = createResumePersistence().persist(signIn(1, "rt_1_waiting"), localStorage);
    const fromForm = persistSessionForResume(signIn(1, "rt_1_form"));
    const signingOut = beginSignOut();
    const cleared = createResumePersistence().clearCookie(signingOut.marked);
    release();
    await Promise.all([first, waiting, fromForm, cleared]);
    expect(requests).toEqual(["rt_1", "DELETE"]);
    expect(cookie).toBeNull();
    expect(signOutUnconfirmed()).toBe(false);
  });
});

it("never clears the cookie of a new sign-in when the old sign-out ends late", async () => {
  setSessionStorageSlot({ storage: localStorage, key: KEY });
  hold(signIn(1));
  const leaving = createResumePersistence();
  const { marked } = beginSignOut();
  hold(signIn(2));
  await createResumePersistence().persist(signIn(2), localStorage);
  await leaving.clear();
  await leaving.clearCookie(marked);
  expect(requests).toEqual(["rt_2"]);
  expect(cookie).toBe("rt_2");
});

it("drops the retry of an old save after the server confirmed the sign-out and the same person came back", async () => {
  vi.useFakeTimers();
  setSessionStorageSlot({ storage: localStorage, key: KEY });
  hold(signIn(1));
  online = false;
  const old = createResumePersistence().persist(signIn(1), localStorage);
  await vi.advanceTimersByTimeAsync(0);
  online = true;
  const other = createResumePersistence();
  await other.clearCookie(beginSignOut().marked);
  hold(signIn(2));
  await other.persist(signIn(2), localStorage);
  await vi.runAllTimersAsync();
  await old;
  expect(requests).toEqual(["rt_1", "DELETE", "rt_2"]);
  expect(cookie).toBe("rt_2");
});

it("leaves no session behind when the tab closes in the clean-up, and keeps it for the clean-up itself", () => {
  setSessionStorageSlot({ storage: localStorage, key: KEY });
  const client = withSessionAside(localStorage);
  hold(signIn(1));
  const signingOut = beginSignOut();
  expect(signOutUnconfirmed()).toBe(true);
  client.setItem(KEY, JSON.stringify(signIn(1, "rt_refreshed")));
  expect(localStorage.getItem(KEY)).toBeNull();
  expect(client.getItem(KEY)).toContain("rt_refreshed");

  signingOut.refused();
  expect(localStorage.getItem(KEY)).toContain("rt_refreshed");
  expect(signOutUnconfirmed()).toBe(false);
});
