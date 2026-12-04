import "server-only";

import { readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";

function fixtureEnabled(): boolean {
  return process.env.PUBMAX_E2E_KEYLESS === "1" &&
    process.env.PUBMAX_E2E_SOCIAL_FIXTURE === "1" &&
    !process.env.VERCEL && !process.env.VERCEL_ENV &&
    !process.env.SUPABASE_URL && !process.env.SUPABASE_SERVICE_ROLE_KEY &&
    (!process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL === "https://pubmaxx-e2e.supabase.co");
}

export function withE2eSocialFixture<T>(
  store: T,
  memoryStore: T,
  alreadySeeded: boolean,
  seed: (handle: string, userId: string) => unknown,
): T {
  if (
    store === memoryStore &&
    fixtureEnabled() &&
    !alreadySeeded
  ) {
    seed("karan", "00000000-0000-4000-8000-0000000000a1");
    seed("karansznx", "00000000-0000-4000-8000-0000000000b2");
  }
  return store;
}

export function seedE2eClaimProfile(
  userId: string,
  isMemoryStore: boolean,
  seed: (handle: string, userId: string) => unknown,
): void {
  const directory = process.env.PUBMAX_E2E_SOCIAL_PROFILE_DIR;
  if (!isMemoryStore || !fixtureEnabled() || !directory || !isAbsolute(directory) ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(userId)) return;
  try {
    const handle = readFileSync(join(directory, userId), "utf8");
    if (/^night_[0-9a-f]{8}$/.test(handle)) seed(handle, userId);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}
