import { describe, expect, it } from "vitest";

import {
  AUTH_RESUME_COOKIE,
  authResumeCookieFromHeader,
  decodeAuthResumeCookie,
  encodeAuthResumeCookie,
} from "@/lib/authSessionResume";

describe("auth session resume cookie helpers", () => {
  it("round-trips refresh token and email", () => {
    const encoded = encodeAuthResumeCookie({
      refreshToken: "rt_abc123456",
      email: "person@example.com",
    });
    expect(decodeAuthResumeCookie(encoded)).toEqual({
      refreshToken: "rt_abc123456",
      email: "person@example.com",
      userId: null,
    });
  });

  it("reads junk cookie bytes as ABSENT rather than throwing", () => {
    // `decodeURIComponent` throws URIError on an invalid escape, and this helper
    // is called outside the try in verifySupabaseSessionFromRequest — so the
    // throw used to leave every Social read as an unhandled 500 for anyone whose
    // own cookie got corrupted.
    for (const junk of ["%zz", "%", "%E0%A4%A", "abc%"]) {
      expect(authResumeCookieFromHeader(`${AUTH_RESUME_COOKIE}=${junk}`)).toBeNull();
    }
    expect(
      authResumeCookieFromHeader(`theme=dark; ${AUTH_RESUME_COOKIE}=%zz; other=1`),
    ).toBeNull();
  });
});
