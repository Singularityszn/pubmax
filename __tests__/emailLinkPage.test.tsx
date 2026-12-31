// @vitest-environment jsdom
import { act, createElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import EmailLinkPage from "@/components/auth/EmailLinkPage";
import { emailSignInLink } from "@/lib/emailSignInLink";

const SUPABASE = "https://proj.supabase.co";
const PAGE = `${window.location.origin}/auth/email-link`;
const callback = (query = "") => encodeURIComponent(`${window.location.origin}/auth/callback?next=%2Fu%2Fyou&_authAttempt=${"0".repeat(32)}${query}`);
const verify = (type = "magiclink", redirect = callback(), token = "a".repeat(56)) =>
  `${SUPABASE}/auth/v1/verify?token=${token}&type=${type}&redirect_to=${redirect}`;
// The bytes that Go's html/template writes: every reserved byte once, in lower-case hex.
const emailed = (link: string) => `${PAGE}#link=${encodeURIComponent(link).replace(/%[0-9A-F]{2}/g, hex => hex.toLowerCase())}`;

it.each([
  ["a returning account", verify()],
  ["a new account", verify("signup")],
  ["an iPhone PKCE return", verify("magiclink", callback("&native=ios-email-pkce"), `pkce_${"a".repeat(56)}`)],
])("hands back the confirmation URL unchanged for %s", (_, link) => {
  expect(emailSignInLink(emailed(link), SUPABASE)).toBe(link);
  expect(emailSignInLink(`${PAGE}#link=${link}`, SUPABASE)).toBe(link);
});

it.each([
  ["another host", verify().replace("proj.", "evil.")],
  ["a look-alike host", verify().replace(SUPABASE, `${SUPABASE}.evil.example`)],
  ["credentials before the host", verify().replace("https://", "https://a@")],
  ["another path", verify().replace("/verify", "/authorize")],
  ["a script URL", "javascript:alert(1)"],
  ["no token", verify("magiclink", callback(), "")],
  ["two tokens", `${verify()}&token=b`],
  ["a password reset", verify("recovery")],
  ["a foreign return", verify("magiclink", encodeURIComponent("https://evil.example/auth/callback"))],
  ["a link decoded twice", decodeURIComponent(verify())],
  ["a return with no sign-in attempt", verify("magiclink", encodeURIComponent(`${window.location.origin}/auth/callback?next=%2Fmap`))],
  ["a return to another page", verify("magiclink", encodeURIComponent(`${window.location.origin}/map`))],
])("refuses %s", (_, link) => {
  expect(emailSignInLink(emailed(link), SUPABASE)).toBeNull();
});

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", SUPABASE);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it("opens the emailed link once, on a tap and never on load", () => {
  const open = vi.fn();
  window.history.replaceState(null, "", emailed(verify()));
  act(() => root.render(createElement(StrictMode, null, createElement(EmailLinkPage, { open }))));
  expect(window.location.hash).toBe("");
  expect(open).not.toHaveBeenCalled();
  expect(host.innerHTML).not.toContain("/auth/v1/verify");
  const button = host.querySelector("button")!;
  act(() => { button.click(); button.click(); });
  expect(open.mock.calls).toEqual([[verify()]]);
});

it("leaves the session tokens of a finished sign-in for AuthProvider", () => {
  const tokens = "#access_token=a&refresh_token=b";
  window.history.replaceState(null, "", `/auth/email-link?_authCallback=1${tokens}`);
  act(() => root.render(createElement(EmailLinkPage)));
  expect(window.location.hash).toBe(tokens);
  expect(window.location.search).toBe("?_authCallback=1");
});
