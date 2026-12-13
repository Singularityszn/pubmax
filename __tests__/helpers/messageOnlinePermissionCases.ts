import { expect } from "vitest";

type Attempt = (role: "anon" | "authenticated", subject: string | null, statement: string) => { ok: boolean; err: string };

export function assertOnlineTablePrivacy(attempt: Attempt, alice: string, bob: string): void {
  for (const [role, subject] of [["anon", null], ["authenticated", alice], ["authenticated", bob]] as const) {
    for (const statement of ["select count(*) from public.message_online_status", `select count(*) from public.message_online_read('${alice}')`]) {
      const result = attempt(role, subject, statement);
      expect(result.ok).toBe(false);
      expect(result.err).toMatch(/permission denied/i);
    }
  }
}
