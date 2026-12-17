// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

import { beginAuthAttempt } from "@/lib/authRedirect";
import { isNativeApp } from "@/lib/nativePlatform";
import {
  NATIVE_URL_SCHEME,
  nativeDeepLinkPath,
} from "@/lib/nativeDeepLinks";

const appMocks = vi.hoisted(() => ({
  addListener: vi.fn(),
  getLaunchUrl: vi.fn(),
  remove: vi.fn(),
}));

vi.mock("@/lib/nativePlatform", () => ({ isNativeApp: vi.fn() }));
vi.mock("@capacitor/app", () => ({
  App: {
    addListener: appMocks.addListener,
    getLaunchUrl: appMocks.getLaunchUrl,
  },
}));

const browserMocks = vi.hoisted(() => ({ close: vi.fn() }));
vi.mock("@capacitor/browser", () => ({ Browser: { close: browserMocks.close } }));

const native = vi.mocked(isNativeApp);
let activateNativeDeepLinks: typeof import("@/lib/nativeDeepLinks").activateNativeDeepLinks;

function startLocalAttempt(): string {
  const started = beginAuthAttempt("https://pubmaxxing.com/map?sel=venue-1", undefined, {
    persistentStorage: localStorage,
    tabStorage: sessionStorage,
    cryptoProvider: crypto,
  });
  if (!started.ok) throw new Error(started.message);
  return started.id;
}

beforeEach(async () => {
  vi.resetModules();
  sessionStorage.clear();
  localStorage.clear();
  ({ activateNativeDeepLinks } = await import("@/lib/nativeDeepLinks"));
  vi.clearAllMocks();
  native.mockReturnValue(true);
  appMocks.getLaunchUrl.mockResolvedValue(undefined);
  appMocks.remove.mockResolvedValue(undefined);
  browserMocks.close.mockResolvedValue(undefined);
});

describe("nativeDeepLinkPath", () => {
  it.each([
    ["https://pubmaxxing.com/social/leagues/join/ABCDEFGH", "/social/leagues/join/ABCDEFGH"],
    ["pubmaxx://social/leagues/join/ABCDEFGH", "/social/leagues/join/ABCDEFGH"],
    ["https://pubmaxxing.com/plan/abc", "/plan/abc"],
    ["https://pubmaxxing.com/plan#compare-pubs", "/plan#compare-pubs"],
    ["https://pubmaxxing.com/guides#sign-safari-belfast", "/guides#sign-safari-belfast"],
    ["https://pubmaxxing.com/near?patch=soho", "/near?patch=soho"],
    ["https://pubmaxxing.com/rounds/invite?from=push", "/rounds/invite?from=push"],
    ["https://pubmaxxing.com/p/pub-1#prices", "/p/pub-1#prices"],
    ["https://pubmaxxing.com/pubs/venue-uk-n469621095", "/pubs/venue-uk-n469621095"],
    ["https://pubmaxxing.com/pubs/venue-lds-41my4g#ledger", "/pubs/venue-lds-41my4g#ledger"],
    // The pin a person actually shares: the pub rides the query.
    ["https://pubmaxxing.com/map?sel=venue-1", "/map?sel=venue-1"],
    // The night a push already opens.
    ["https://pubmaxxing.com/tonight", "/tonight"],
    // The two invites. An invite that opens Safari asks the one person most
    // likely to install to sign in twice.
    ["https://pubmaxxing.com/add/somebody?auto=1", "/add/somebody?auto=1"],
    ["https://pubmaxxing.com/r/CODE1", "/r/CODE1"],
  ])("accepts an allow-listed production link", (url, expected) => {
    expect(nativeDeepLinkPath(url)).toBe(expected);
  });

  it("opens a shared invite without taking an answer from the sender", () => {
    const token = "a".repeat(32);
    const path = `/invite/${token}`;
    const url = `https://pubmaxxing.com${path}`;
    expect(nativeDeepLinkPath(url)).toBe(path);
    expect(nativeDeepLinkPath(`${url}?rsvp=going#crew`)).toBe(path);
    expect(nativeDeepLinkPath(`${url}#access_token=secret`)).toBeNull();
    expect(nativeDeepLinkPath(`${url}/extra`)).toBeNull();
    expect(nativeDeepLinkPath(`${url}${"b".repeat(32)}`)).toBeNull();
    expect(nativeDeepLinkPath(`pubmaxx://invite/${token}`)).toBeNull();
  });

  it("keeps the exact paths exact", () => {
    // /tonight is a page, not a family: /tonight/anything is a different route
    // and the app would have nothing to show for it.
    expect(nativeDeepLinkPath("https://pubmaxxing.com/tonight/extra")).toBeNull();
    expect(nativeDeepLinkPath("https://pubmaxxing.com/tonightly")).toBeNull();
  });

  it("does not take the whole site with the invite families", () => {
    // /r/ and /add/ are prefixes, so the bare parent must still be refused:
    // neither is a page, and admitting one would open the app on a 404.
    expect(nativeDeepLinkPath("https://pubmaxxing.com/r")).toBeNull();
    expect(nativeDeepLinkPath("https://pubmaxxing.com/add")).toBeNull();
  });

  it.each([
    "https://evil.example/plan/abc",
    "http://pubmaxxing.com/plan/abc",
    "https://www.pubmaxxing.com/plan/abc",
    "https://pubmaxxing.com/admin",
    "https://pubmaxxing.com/near/extra",
    "https://pubmaxxing.com/nearby",
    "https://pubmaxxing.com/plans",
    "https://pubmaxxing.com/guides/extra",
    "https://pubmaxxing.com/pubs",
    "https://pubmaxxing.com/pubs/",
    "https://pubmaxxing.com/pubs/venue-lds-41my4g/extra",
    "pubmaxx://pubs/venue-lds-41my4g%2Fextra",
    "https://pubmaxxing.com/pubs/venue-lds-41my4g#access_token=secret",
    "https://pubmaxxing.com/invite/",
    "https://pubmaxxing.com/auth/callback/anything",
    "not a url",
  ])("rejects links outside the exact origin and route allow-list", (url) => {
    expect(nativeDeepLinkPath(url)).toBeNull();
  });
});

describe("the pubmaxx:// scheme", () => {
  // D20, 13 Sep 2026 audit: `xcrun simctl openurl <udid> pubmaxx://...` failed
  // with LSApplicationWorkspaceErrorDomain error 115, because neither shell
  // registered the scheme.
  it.each([
    [`${NATIVE_URL_SCHEME}://guides#sign-safari-cardiff`, "/guides#sign-safari-cardiff"],
    [`${NATIVE_URL_SCHEME}://map?sel=venue-1`, "/map?sel=venue-1"],
    [`${NATIVE_URL_SCHEME}://plan/abc#crew`, "/plan/abc#crew"],
    [`${NATIVE_URL_SCHEME}://tonight`, "/tonight"],
    [`${NATIVE_URL_SCHEME}://plan#compare-pubs`, "/plan#compare-pubs"],
    [`${NATIVE_URL_SCHEME}://pubs/venue-uk-n469621095`, "/pubs/venue-uk-n469621095"],
    [`${NATIVE_URL_SCHEME}://near?patch=soho`, "/near?patch=soho"],
    [`${NATIVE_URL_SCHEME}://r/CODE1`, "/r/CODE1"],
  ])("opens public links through the fallback scheme", (url, expected) => {
    expect(nativeDeepLinkPath(url)).toBe(expected);
  });

  it.each([
    // Any app on a phone can register a custom scheme, so the sign-in return
    // never travels over one: it stays on the verified https link.
    "pubmaxx://auth/callback?code=secret",
    "pubmaxx:///auth/callback?code=secret",
    // One link has one spelling: the family is the host, never an empty host.
    "pubmaxx:///tonight",
    "pubmaxx:///map?sel=venue-1",
    "pubmaxx://admin",
    "pubmaxx://tonight/extra",
    "pubmaxx://someone@map?sel=venue-1",
    "pubmaxx://map:8080?sel=venue-1",
    "pubmaxx:tonight",
    "pubmaxxx://tonight",
  ])("refuses what the verified links would refuse, and the sign-in return", (url) => {
    expect(nativeDeepLinkPath(url)).toBeNull();
  });
});

describe("sign-in credentials in a deep link", () => {
  // October 2026 security audit: another app on the phone can open any allowed
  // path with its own account's tokens in the fragment. The WebView then asks
  // the person to confirm somebody else's sign-in (login CSRF).
  const TOKENS = "access_token=DUMMY_AT&refresh_token=DUMMY_RT&token_type=bearer&type=magiclink";
  const ERROR = "error=access_denied&error_code=otp_expired&error_description=Expired";

  it.each([
    `${NATIVE_URL_SCHEME}://map?sel=venue-1#${TOKENS}`,
    `${NATIVE_URL_SCHEME}://tonight#${TOKENS}`,
    `${NATIVE_URL_SCHEME}://plan/abc#${TOKENS}`,
    `${NATIVE_URL_SCHEME}://tonight#${ERROR}`,
    `${NATIVE_URL_SCHEME}://share?text=The%20Ship#${TOKENS}`,
    `${NATIVE_URL_SCHEME}://share?text=The%20Ship#${ERROR}`,
    `https://pubmaxxing.com/map?sel=venue-1#${TOKENS}`,
    `https://pubmaxxing.com/tonight#${TOKENS}`,
    `https://pubmaxxing.com/plan#${TOKENS}`,
    `https://pubmaxxing.com/near#${TOKENS}`,
    `https://pubmaxxing.com/plan/abc#${TOKENS}`,
    `https://pubmaxxing.com/r/CODE1#${ERROR}`,
  ])("refuses a token or error fragment on an allowed path in both forms: %s", (url) => {
    expect(nativeDeepLinkPath(url)).toBeNull();
  });

  it("still refuses a token fragment while this device has a sign-in in flight", () => {
    startLocalAttempt();
    expect(nativeDeepLinkPath(`https://pubmaxxing.com/map?sel=venue-1#${TOKENS}`)).toBeNull();
    expect(nativeDeepLinkPath(`${NATIVE_URL_SCHEME}://map?sel=venue-1#${TOKENS}`)).toBeNull();
  });

  it.each([
    `https://pubmaxxing.com/auth/callback?next=%2Fmap#${TOKENS}`,
    `https://pubmaxxing.com/auth/callback#${TOKENS}`,
    `https://pubmaxxing.com/auth/callback?_authAttempt=${"a".repeat(32)}#${TOKENS}`,
    "https://pubmaxxing.com/auth/callback?code=abc",
    "https://pubmaxxing.com/auth/callback?error=access_denied&next=%2Ftonight",
  ])("refuses the https callback when this device started no matching attempt: %s", (url) => {
    expect(nativeDeepLinkPath(url)).toBeNull();
  });

  it("refuses the https callback for an attempt this device did not start", () => {
    startLocalAttempt();
    const foreign = `https://pubmaxxing.com/auth/callback?_authAttempt=${"b".repeat(32)}#${TOKENS}`;
    expect(nativeDeepLinkPath(foreign)).toBeNull();
  });

  it("admits the https callback for the attempt this device started", () => {
    const attempt = startLocalAttempt();
    const own = `https://pubmaxxing.com/auth/callback?_authAttempt=${attempt}#${TOKENS}`;
    expect(nativeDeepLinkPath(own)).toBe(`/auth/callback?_authAttempt=${attempt}#${TOKENS}`);
    const ownError = `https://pubmaxxing.com/auth/callback?_authAttempt=${attempt}&error=access_denied`;
    expect(nativeDeepLinkPath(ownError)).toBe(`/auth/callback?_authAttempt=${attempt}&error=access_denied`);
  });

  it("refuses the https callback once the local attempt has expired", () => {
    const attempt = startLocalAttempt();
    const later = Date.now() + 2 * 60 * 60 * 1000;
    const own = `https://pubmaxxing.com/auth/callback?_authAttempt=${attempt}#${TOKENS}`;
    expect(nativeDeepLinkPath(own, { now: later })).toBeNull();
  });

  it("keeps ordinary app fragments", () => {
    expect(nativeDeepLinkPath(`${NATIVE_URL_SCHEME}://share?text=The%20Ship#details`))
      .toBe("/share?text=The%20Ship#details");
    expect(nativeDeepLinkPath("https://pubmaxxing.com/p/pub-1#prices")).toBe("/p/pub-1#prices");
    expect(nativeDeepLinkPath(`${NATIVE_URL_SCHEME}://plan/abc#crew`)).toBe("/plan/abc#crew");
  });
});

describe("activateNativeDeepLinks", () => {
  it("is a plugin-free no-op on the web", async () => {
    native.mockReturnValue(false);

    const cleanup = await activateNativeDeepLinks(vi.fn());
    cleanup();

    expect(appMocks.addListener).not.toHaveBeenCalled();
    expect(appMocks.getLaunchUrl).not.toHaveBeenCalled();
  });

  it("routes both cold-start and warm links, then removes the listener", async () => {
    let onOpen: ((event: { url: string }) => void) | undefined;
    appMocks.addListener.mockImplementation(async (_event, callback) => {
      onOpen = callback;
      return { remove: appMocks.remove };
    });
    appMocks.getLaunchUrl.mockResolvedValue({
      url: "https://pubmaxxing.com/plan/cold?invite=1#crew",
    });
    const navigate = vi.fn();

    const cleanup = await activateNativeDeepLinks(navigate);
    expect(navigate).toHaveBeenCalledWith("/plan/cold?invite=1#crew");

    onOpen?.({ url: "https://pubmaxxing.com/rounds/warm" });
    onOpen?.({ url: "https://evil.example/p/nope" });
    expect(navigate).toHaveBeenCalledWith("/rounds/warm");
    expect(navigate).toHaveBeenCalledTimes(2);

    // The custom scheme reaches the same listener on both shells.
    onOpen?.({ url: "pubmaxx://tonight" });
    onOpen?.({ url: "pubmaxx://auth/callback?code=secret" });
    expect(navigate).toHaveBeenLastCalledWith("/tonight");
    expect(navigate).toHaveBeenCalledTimes(3);

    cleanup();
    expect(appMocks.remove).toHaveBeenCalledOnce();
  });

  it("keeps the callback document alive until the native browser has closed", async () => {
    let onOpen: ((event: { url: string }) => void) | undefined;
    appMocks.addListener.mockImplementation(async (_event, callback) => {
      onOpen = callback;
      return { remove: appMocks.remove };
    });
    let finishClose: (() => void) | undefined;
    browserMocks.close.mockImplementation(() => new Promise<void>((resolve) => { finishClose = resolve; }));
    const navigate = vi.fn();
    const cleanup = await activateNativeDeepLinks(navigate);
    const attempt = startLocalAttempt();

    onOpen?.({ url: `https://pubmaxxing.com/auth/callback?_authAttempt=${attempt}&error=access_denied&next=%2Ftonight` });
    await vi.waitFor(() => expect(browserMocks.close).toHaveBeenCalledOnce());
    expect(navigate).not.toHaveBeenCalled();
    finishClose?.();
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledExactlyOnceWith(
      `/auth/callback?_authAttempt=${attempt}&error=access_denied&next=%2Ftonight`,
    ));
    cleanup();
  });

  it("does not replay the cold link after a full document navigation", async () => {
    appMocks.addListener.mockResolvedValue({ remove: appMocks.remove });
    appMocks.getLaunchUrl.mockResolvedValue({ url: "pubmaxx://map?sel=venue-1" });
    const navigate = vi.fn();
    const cleanup = await activateNativeDeepLinks(navigate);
    expect(navigate).toHaveBeenCalledExactlyOnceWith("/map?sel=venue-1");
    cleanup();

    // A document reload loses the module but retains the WebView session.
    vi.resetModules();
    const reloaded = await import("@/lib/nativeDeepLinks");
    const nextNavigate = vi.fn();
    const nextCleanup = await reloaded.activateNativeDeepLinks(nextNavigate);
    expect(nextNavigate).not.toHaveBeenCalled();
    expect(appMocks.getLaunchUrl).toHaveBeenCalledOnce();
    nextCleanup();
  });

  it("still routes repeated and new warm links after the launch was consumed", async () => {
    let onOpen: ((event: { url: string }) => void) | undefined;
    appMocks.addListener.mockImplementation(async (_event, callback) => {
      onOpen = callback;
      return { remove: appMocks.remove };
    });
    appMocks.getLaunchUrl.mockResolvedValue({ url: "pubmaxx://map?sel=venue-1" });
    const coldCleanup = await activateNativeDeepLinks(vi.fn());
    coldCleanup();
    vi.resetModules();
    const reloaded = await import("@/lib/nativeDeepLinks");
    const navigate = vi.fn();
    const cleanup = await reloaded.activateNativeDeepLinks(navigate);
    onOpen?.({ url: "pubmaxx://map?sel=venue-1" });
    onOpen?.({ url: "pubmaxx://tonight" });
    expect(navigate.mock.calls).toEqual([["/map?sel=venue-1"], ["/tonight"]]);
    cleanup();
  });

  it("consumes a launch once when activations overlap", async () => {
    appMocks.addListener.mockResolvedValue({ remove: appMocks.remove });
    appMocks.getLaunchUrl.mockResolvedValue({ url: "pubmaxx://tonight" });
    const navigate = vi.fn();
    const cleanups = await Promise.all([
      activateNativeDeepLinks(navigate),
      activateNativeDeepLinks(navigate),
    ]);
    expect(navigate).toHaveBeenCalledExactlyOnceWith("/tonight");
    cleanups.forEach((cleanup) => cleanup());
  });

  it("fails soft if the native plugin is unavailable", async () => {
    appMocks.addListener.mockRejectedValue(new Error("plugin unavailable"));

    await expect(activateNativeDeepLinks(vi.fn())).resolves.toEqual(expect.any(Function));
  });
});
