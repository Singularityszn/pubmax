import { beforeEach, describe, expect, it, vi } from "vitest";

const authState = vi.hoisted(() => ({
  identity: null as {
    id: string;
    email: string | null;
    createdAt: string | null;
  } | null,
}));
vi.mock("@/lib/authServer", () => ({
  bearerToken: () => "original-access",
  callerAuthIdentity: async () => authState.identity,
}));

const limitState = vi.hoisted(() => ({ limited: false }));
vi.mock("@/lib/pintDrops", () => ({
  isLimited: async () => limitState.limited,
}));

const passwordState = vi.hoisted(() => ({ hasPassword: true as boolean | null }));
const passwordGrant = vi.hoisted(() => vi.fn());
vi.mock("@/lib/handlePasswordSignIn", () => ({
  accountHasPassword: async () => passwordState.hasPassword,
  signInWithEmailPassword: passwordGrant,
}));

vi.mock("@/lib/messageNotificationSession", () => ({
  messageNotificationSessionFromToken: () => "session-1",
}));

const changePassword = vi.hoisted(() => vi.fn());
vi.mock("@/lib/accountPasswordChange.server", () => ({
  changeAccountPassword: changePassword,
}));

const redeemRecovery = vi.hoisted(() => vi.fn());
vi.mock("@/lib/passwordRecovery.server", () => ({
  redeemPasswordRecoveryToken: redeemRecovery,
}));

import { passwordRecoveryFinisher } from "@/lib/passwordRecoveryClient";
import { POST } from "@/app/api/auth/change-password/verify/route";

const GOOD = "London123!";

function request(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/api/auth/change-password/verify", {
    method: "POST",
    headers: {
      authorization: "Bearer original-access",
      "content-type": "application/json",
      "sec-fetch-site": "same-origin",
      "x-forwarded-for": "198.51.100.4",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  authState.identity = {
    id: "user-1",
    email: "owner@example.com",
    createdAt: null,
  };
  limitState.limited = false;
  passwordState.hasPassword = true;
  passwordGrant.mockReset().mockResolvedValue({
    access_token: "temporary-access",
    refresh_token: "temporary-refresh",
  });
  changePassword.mockReset().mockResolvedValue({
    status: "saved",
    session: {
      access_token: "temporary-access",
      refresh_token: "temporary-refresh",
    },
  });
  redeemRecovery.mockReset();
});

describe("POST /api/auth/change-password/verify", () => {
  it("changes an existing password only through its fresh password-grant session", async () => {
    const response = await POST(request({
      currentPassword: "Oldpass1!",
      password: GOOD,
    }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      saved: true,
      session: {
        access_token: "temporary-access",
        refresh_token: "temporary-refresh",
      },
    });
    expect(passwordGrant).toHaveBeenCalledWith("owner@example.com", "Oldpass1!");
    expect(changePassword).toHaveBeenCalledWith(
      "user-1",
      "session-1",
      {
        access_token: "temporary-access",
        refresh_token: "temporary-refresh",
      },
      GOOD,
      "account",
    );
  });

  it("never mutates an existing password without the current password", async () => {
    const response = await POST(request({ password: GOOD }));

    expect(response.status).toBe(401);
    expect(changePassword).not.toHaveBeenCalled();
  });

  it("names a wrong current password only when GoTrue refused that password", async () => {
    passwordGrant.mockResolvedValue("invalid");

    const response = await POST(request({
      currentPassword: "Wrongpass1!",
      password: GOOD,
    }));

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({
      code: "CURRENT_PASSWORD_WRONG",
      error: "That is not your current password.",
    });
    expect(changePassword).not.toHaveBeenCalled();
  });

  it("uses one generic failure for an upstream failure or banned account", async () => {
    passwordGrant.mockResolvedValueOnce(null).mockResolvedValueOnce("banned");

    const upstream = await POST(request({ currentPassword: "Rightpass1!", password: GOOD }));
    const banned = await POST(request({ currentPassword: "Rightpass1!", password: GOOD }));

    expect([upstream.status, banned.status]).toEqual([401, 401]);
    expect(await upstream.json()).toEqual(await banned.json());
    expect(changePassword).not.toHaveBeenCalled();
  });

  it("ignores body identities and mutates only the verified bearer account", async () => {
    await POST(request({
      userId: "someone-else",
      email: "someone-else@example.com",
      currentPassword: "Oldpass1!",
      password: GOOD,
    }));

    expect(passwordGrant).toHaveBeenCalledWith("owner@example.com", "Oldpass1!");
    expect(changePassword.mock.calls[0]?.[0]).toBe("user-1");
  });

  it("routes first-password creation through the same guarded mutation", async () => {
    passwordState.hasPassword = false;

    const response = await POST(request({ password: GOOD }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ saved: true });
    expect(passwordGrant).not.toHaveBeenCalled();
    expect(changePassword).toHaveBeenCalledWith(
      "user-1",
      "session-1",
      { access_token: "original-access", refresh_token: "" },
      GOOD,
      "account",
    );
  });

  it("binds recovery to the session minted by the one-use reset token", async () => {
    redeemRecovery.mockResolvedValue({
      access_token: "recovery-access",
      refresh_token: "recovery-refresh",
      user: { id: "recovered-user" },
    });
    changePassword.mockResolvedValue({
      status: "saved",
      session: {
        access_token: "recovery-access",
        refresh_token: "recovery-refresh",
      },
    });

    const response = await POST(request({
      recoveryTokenHash: "a".repeat(56),
      password: GOOD,
    }));

    expect(response.status).toBe(200);
    expect(changePassword).toHaveBeenCalledWith(
      "recovered-user",
      "session-1",
      expect.objectContaining({ access_token: "recovery-access" }),
      GOOD,
      "recovery",
      undefined,
    );
  });

  it.each(["same_password", "weak_password"])("lets recovery correct %s without redeeming another link", async (code) => {
    const session = {
      access_token: "recovery-access",
      refresh_token: "recovery-refresh",
      user: { id: "recovered-user", email: "owner@example.com" },
    };
    const marker = { purpose: "recovery", sessionId: "session-1", proof: "b".repeat(64), mutationId: "mutation" };
    redeemRecovery.mockResolvedValueOnce(session).mockResolvedValue("invalid");
    changePassword.mockResolvedValueOnce({ status: "refused", error: { code }, marker })
      .mockResolvedValueOnce({ status: "saved", session });
    let refusal = "";
    const finish = passwordRecoveryFinisher("a".repeat(56), async (_, init) => {
      const response = await POST(request(JSON.parse(String(init?.body))));
      if (!response.ok) refusal = await response.clone().text();
      return response;
    });
    expect(await finish(GOOD)).toMatchObject({ status: "retry", field: "password" });
    expect(refusal).not.toContain(session.access_token);
    expect(refusal).not.toContain(session.refresh_token);
    expect(refusal).not.toContain(marker.proof);
    expect(await finish("NewLondon456!")).toMatchObject({ status: "saved", session: { user: session.user } });
    expect(redeemRecovery).toHaveBeenCalledOnce();
    expect(changePassword.mock.calls[1]?.[5]).toEqual(marker);
  });

  it("keeps the original recovery deadline across multiple corrections", async () => {
    const clock = vi.spyOn(Date, "now");
    const start = Date.now();
    try {
      clock.mockReturnValue(start);
      redeemRecovery.mockResolvedValueOnce({
        user: { id: "owner" }, access_token: "access", refresh_token: "refresh",
      });
      changePassword.mockResolvedValue({
        status: "refused", error: { code: "weak_password" },
        marker: { purpose: "recovery", sessionId: "session-1" },
      });
      const finish = passwordRecoveryFinisher("a".repeat(56), (_, init) =>
        POST(request(JSON.parse(String(init?.body)))));
      expect(await finish(GOOD)).toMatchObject({ status: "retry" });
      clock.mockReturnValue(start + 40_000);
      expect(await finish(GOOD)).toMatchObject({ status: "retry" });
      clock.mockReturnValue(start + 60_001);
      expect(await finish(GOOD)).toEqual({ status: "invalid" });
      expect(redeemRecovery).toHaveBeenCalledOnce();
      expect(changePassword).toHaveBeenCalledTimes(2);
    } finally {
      clock.mockRestore();
    }
  });

  it("requires a verified caller outside the recovery branch", async () => {
    authState.identity = null;

    const response = await POST(request({
      currentPassword: "Oldpass1!",
      password: GOOD,
    }));

    expect(response.status).toBe(401);
    expect(changePassword).not.toHaveBeenCalled();
  });

  it("rate limits attempts before checking either proof", async () => {
    limitState.limited = true;

    const response = await POST(request({
      currentPassword: "Oldpass1!",
      password: GOOD,
    }));

    expect(response.status).toBe(429);
    expect(passwordGrant).not.toHaveBeenCalled();
    expect(redeemRecovery).not.toHaveBeenCalled();
  });

  it("rejects cross-site requests", async () => {
    const response = await POST(
      request(
        { currentPassword: "Oldpass1!", password: GOOD },
        { "sec-fetch-site": "cross-site" },
      ),
    );

    expect(response.status).toBe(403);
    expect(changePassword).not.toHaveBeenCalled();
  });
});
