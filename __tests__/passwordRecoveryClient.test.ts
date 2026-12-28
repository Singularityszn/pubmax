import type { Session } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";

import { passwordRecoveryFinisher } from "@/lib/passwordRecoveryClient";
import { recoveryFormTransition, recoveryToken } from "@/lib/passwordRecovery";

const session: Session = {
  access_token: "recovery-access",
  refresh_token: "recovery-refresh",
  expires_in: 3600,
  token_type: "bearer",
  user: {
    id: "owner",
    aud: "authenticated",
    created_at: "2026-11-17T00:00:00Z",
    app_metadata: {},
    user_metadata: {},
  },
};

function response(
  body: unknown,
  status = 200,
) {
  return vi.fn<typeof fetch>().mockResolvedValue(
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );
}

it("refuses a weak password without sending the recovery proof", async () => {
  const request = response({ saved: true, session });

  expect(await passwordRecoveryFinisher("token", request)("weak"))
    .toMatchObject({ status: "retry", passwordSaved: false });
  expect(request).not.toHaveBeenCalled();
});

it("cannot change a password with an expired or reused link", async () => {
  const request = response({ code: "RECOVERY_PROOF_INVALID" }, 401);

  expect(await passwordRecoveryFinisher("token", request)("London123!"))
    .toEqual({ status: "invalid" });
});

it("sends the token and password to one server mutation and caches its session", async () => {
  const request = response({ saved: true, session });
  const finish = passwordRecoveryFinisher("token", request);

  expect(await finish("London123!")).toEqual({ status: "saved", session });
  expect(await finish("")).toEqual({ status: "saved", session });
  expect(request).toHaveBeenCalledOnce();
  const [path, init] = request.mock.calls[0] ?? [];
  expect(path).toBe("/api/auth/change-password/verify");
  expect(JSON.parse(String(init?.body))).toEqual({
    recoveryTokenHash: "token",
    password: "London123!",
  });
});

it("does not publish a recovered session after the active operation changes", async () => {
  const request = response({ saved: true, session });
  let current = true;
  request.mockImplementationOnce(async () => {
    current = false;
    return new Response(JSON.stringify({ saved: true, session }));
  });
  const finish = passwordRecoveryFinisher("token", request);

  expect(await finish("London123!", () => current)).toMatchObject({
    status: "retry",
    passwordSaved: true,
  });
  current = true;
  expect(await finish("", () => current)).toEqual({ status: "saved", session });
  expect(request).toHaveBeenCalledOnce();
});

it("offers manual sign-in when the password saved but session cleanup failed", async () => {
  const request = response({
    code: "PASSWORD_CHANGE_UNAVAILABLE",
    details: { passwordSaved: true },
  }, 503);

  expect(await passwordRecoveryFinisher("token", request)("London123!"))
    .toEqual({ status: "sign-in" });
});

it("identifies a server password-policy refusal as a password-field error", async () => {
  const request = response({
    code: "PASSWORD_UPDATE_REFUSED",
    error: "Pick another password.",
  }, 400);

  expect(await passwordRecoveryFinisher("token", request)("London123!"))
    .toMatchObject({
      status: "retry",
      passwordSaved: false,
      field: "password",
    });
});

it("accepts one recovery proof and rejects duplicate or malformed proofs", () => {
  const token = "a".repeat(56);
  expect(recoveryToken(`#token_hash=${token}`)).toBe(token);
  expect(recoveryToken(`#token_hash=${token}&token_hash=${token}`)).toBeNull();
  expect(recoveryToken("#token_hash=invalid")).toBeNull();
});

it("keeps the saved password locked while session cleanup needs another attempt", () => {
  const pending = recoveryFormTransition(
    { status: "busy" },
    { type: "failed", message: "retry", passwordSaved: true },
  );
  expect(pending).toEqual({ status: "securing", error: "retry" });
  expect(recoveryFormTransition({ status: "complete" }, { type: "submit" }))
    .toEqual({ status: "complete" });
});
