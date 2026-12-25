import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getByHandle = vi.hoisted(() => vi.fn());
const getUserById = vi.hoisted(() => vi.fn());
const rpc = vi.hoisted(() => vi.fn());
const configured = vi.hoisted(() => ({ value: true }));

vi.mock("@/lib/profileStore", () => ({
  profileStore: () => ({ getByHandle }),
}));

vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return {
    ...actual,
    isSupabaseConfigured: () => configured.value,
    getSupabaseAdmin: () => ({
      auth: { admin: { getUserById } },
      rpc,
    }),
  };
});

beforeEach(() => {
  configured.value = true;
  getByHandle.mockReset();
  getUserById.mockReset();
  rpc.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("resolveAuthEmailForHandle", () => {
  it("resolves the same account whatever case the handle was typed in", async () => {
    const { resolveAuthEmailForHandle } = await import("@/lib/handlePasswordSignIn");
    getByHandle.mockResolvedValue({ userId: "user-1" });
    getUserById.mockResolvedValue({
      data: { user: { email: "owner@example.com" } },
      error: null,
    });

    // iOS capitalises the first letter of a text field. That may never be the
    // reason a sign-in fails.
    for (const typed of ["karan", "Karan", "KARAN", " @KaRaN ", "@karan"]) {
      getByHandle.mockClear();
      await expect(resolveAuthEmailForHandle(typed)).resolves.toBe(
        "owner@example.com",
      );
      expect(getByHandle).toHaveBeenCalledWith("karan");
    }
  });
});

describe("accountHasPassword", () => {
  it("says it could not tell rather than guessing", async () => {
    const { accountHasPassword } = await import("@/lib/handlePasswordSignIn");

    // The migration is not applied yet.
    rpc.mockResolvedValueOnce({
      data: null,
      error: { message: "function public.account_has_password does not exist" },
    });
    await expect(accountHasPassword("user-1")).resolves.toBeNull();

    // The read threw.
    rpc.mockRejectedValueOnce(new Error("network"));
    await expect(accountHasPassword("user-1")).resolves.toBeNull();

    // The answer was not a boolean.
    rpc.mockResolvedValueOnce({ data: "yes", error: null });
    await expect(accountHasPassword("user-1")).resolves.toBeNull();

    // No account to ask about.
    await expect(accountHasPassword("")).resolves.toBeNull();

    // Supabase is not configured on this build.
    configured.value = false;
    await expect(accountHasPassword("user-1")).resolves.toBeNull();
  });
});

describe("signInWithEmailPassword", () => {
  const ENV = {
    NEXT_PUBLIC_SUPABASE_URL: "https://mock-project.supabase.co",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
  };

  beforeEach(() => {
    for (const [key, value] of Object.entries(ENV)) vi.stubEnv(key, value);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns the session tokens on a grant", async () => {
    const { signInWithEmailPassword } = await import("@/lib/handlePasswordSignIn");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          access_token: "access-1",
          refresh_token: "refresh-1",
          expires_in: 3600,
        }),
      ),
    );
    await expect(
      signInWithEmailPassword("owner@example.com", "Pubmaxx1!"),
    ).resolves.toMatchObject({
      access_token: "access-1",
      refresh_token: "refresh-1",
    });
  });

  it("answers null, not invalid, when GoTrue fails for any other reason", async () => {
    const { signInWithEmailPassword } = await import("@/lib/handlePasswordSignIn");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({ code: 500, msg: "Internal server error" }, { status: 500 }),
      ),
    );
    await expect(
      signInWithEmailPassword("owner@example.com", "Pubmaxx1!"),
    ).resolves.toBeNull();

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new DOMException("The operation timed out.", "TimeoutError");
      }),
    );
    await expect(
      signInWithEmailPassword("owner@example.com", "Pubmaxx1!"),
    ).resolves.toBeNull();
  });

  it("accepts a password that predates the character rules", async () => {
    // The character rules govern what a person may CREATE. Refusing an older
    // password at our own door would lock an owner out of their account.
    const { signInWithEmailPassword } = await import("@/lib/handlePasswordSignIn");
    const fetchMock = vi.fn(async () =>
      Response.json({ access_token: "a", refresh_token: "r" }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      signInWithEmailPassword("owner@example.com", "allsmallnodigits"),
    ).resolves.not.toBeNull();
    expect(fetchMock).toHaveBeenCalled();
  });
});
