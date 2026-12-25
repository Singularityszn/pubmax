import { describe, expect, it, vi } from "vitest";

import {
  checkPhoneCode,
  parsePhoneNumber,
  PHONE_CODE_CHECK_ERROR_MESSAGE,
  PHONE_CODE_SENT_MESSAGE,
  PHONE_NUMBER_INVALID_MESSAGE,
  requestPhoneCode,
  type PhoneSignInAuthClient,
} from "@/lib/phoneSignIn";

type Session = { access_token: string; refresh_token: string };

function client(overrides: Partial<PhoneSignInAuthClient<Session>> = {}): PhoneSignInAuthClient<Session> {
  return {
    signInWithOtp: vi.fn().mockResolvedValue({ error: null }),
    verifyOtp: vi.fn().mockResolvedValue({ data: { session: null }, error: null }),
    ...overrides,
  };
}

describe("parsePhoneNumber", () => {
  it.each([
    ["07700 900123", "+447700900123"],
    ["07700-900-123", "+447700900123"],
    ["+44 7700 900123", "+447700900123"],
    ["+44 (0) 7700 900123", "+447700900123"],
    ["0044 7700 900123", "+447700900123"],
    [" (07700) 900.123 ", "+447700900123"],
  ])("reads %s as a UK mobile", (input, expected) => {
    expect(parsePhoneNumber(input)).toBe(expected);
  });

  it.each([
    "",
    "7700900123",
    "020 7946 0123",
    "0770090012",
    "077009001234",
    "+1 415 555 0100",
    "+33 6 12 34 56 78",
    "07700 9OO123",
    "+44 20 7946 0123",
  ])("refuses %j, which is not a UK mobile", (input) => {
    expect(parsePhoneNumber(input)).toBeNull();
  });
});

describe("requestPhoneCode", () => {
  it("sends one SMS code to the E.164 number and makes the account on first use", async () => {
    const auth = client();
    await expect(requestPhoneCode(auth, "07700 900123")).resolves.toEqual({
      status: "sent",
      message: PHONE_CODE_SENT_MESSAGE,
    });
    expect(auth.signInWithOtp).toHaveBeenCalledWith({
      phone: "+447700900123",
      options: { shouldCreateUser: true, channel: "sms" },
    });
  });

  it("never spends a text on a number that is not a UK mobile", async () => {
    const auth = client();
    await expect(requestPhoneCode(auth, "+1 415 555 0100")).resolves.toEqual({
      status: "invalid",
      message: PHONE_NUMBER_INVALID_MESSAGE,
    });
    expect(auth.signInWithOtp).not.toHaveBeenCalled();
  });

  it.each([
    { code: "user_banned", status: 400 },
    { code: "signup_disabled", status: 422 },
    { code: "otp_disabled", status: 422 },
  ])("answers an account-state refusal (%j) with the sent words, so it is no oracle", async (error) => {
    const auth = client({ signInWithOtp: vi.fn().mockResolvedValue({ error }) });
    await expect(requestPhoneCode(auth, "07700900123")).resolves.toEqual({
      status: "sent",
      message: PHONE_CODE_SENT_MESSAGE,
    });
  });
});

describe("checkPhoneCode", () => {
  const session = { access_token: "a", refresh_token: "r" };

  it("hands back the session for the right code", async () => {
    const auth = client({ verifyOtp: vi.fn().mockResolvedValue({ data: { session }, error: null }) });
    await expect(checkPhoneCode(auth, "07700 900123", "123 456")).resolves.toEqual({
      status: "signed_in",
      session,
    });
    expect(auth.verifyOtp).toHaveBeenCalledWith({ phone: "+447700900123", token: "123456", type: "sms" });
  });

  it("never reads a reply with no session as signed in", async () => {
    const auth = client();
    await expect(checkPhoneCode(auth, "07700900123", "123456")).resolves.toMatchObject({ status: "wrong_code" });
  });

  it("owns a server failure and a thrown one", async () => {
    const broken = client({
      verifyOtp: vi.fn().mockResolvedValue({ data: { session: null }, error: { status: 500 } }),
    });
    await expect(checkPhoneCode(broken, "07700900123", "123456")).resolves.toEqual({
      status: "error",
      message: PHONE_CODE_CHECK_ERROR_MESSAGE,
    });
    const thrown = client({ verifyOtp: vi.fn().mockRejectedValue(new Error("x")) });
    await expect(checkPhoneCode(thrown, "07700900123", "123456")).resolves.toMatchObject({ status: "error" });
  });
});
