import "server-only";

export function withE2eSocialFixture<T>(
  store: T,
  memoryStore: T,
  alreadySeeded: boolean,
  seed: (handle: string, userId: string) => unknown,
): T {
  if (
    store === memoryStore &&
    process.env.PUBMAX_E2E_KEYLESS === "1" &&
    process.env.PUBMAX_E2E_SOCIAL_FIXTURE === "1" &&
    !process.env.VERCEL && !process.env.VERCEL_ENV &&
    !process.env.SUPABASE_URL && !process.env.SUPABASE_SERVICE_ROLE_KEY &&
    (!process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL === "https://pubmaxx-e2e.supabase.co") &&
    !alreadySeeded
  ) {
    seed("karan", "00000000-0000-4000-8000-0000000000a1");
  }
  return store;
}
