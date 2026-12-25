import { describe, expect, it } from "vitest";

import { outputTail } from "@/scripts/e2e/command-output.mjs";

// Built at runtime so the fixture is not a committed secret.
const JWT = ["eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9", "eyJyb2xlIjoic2VydmljZV9yb2xlIn0", "c2lnbmF0dXJl"].join(".");

describe("disposable command failure output", () => {
  it("keeps the cause and hides the keys supabase start prints", () => {
    const tail = outputTail();
    tail.append(Buffer.from(`Started supabase local development setup.\n  service_role key: ${JWT}\n`));
    tail.append(`{"SERVICE_ROLE_KEY":"${JWT}","SECRET_KEY":"sb_secret_abc123","S3_PROTOCOL_ACCESS_KEY_SECRET":"850181e4652dd023"}\n`);
    tail.append("JWT_SECRET=super-secret-jwt-token-with-at-least-32-characters-long\n");
    tail.append("DB URL: postgresql://postgres:hunter2@127.0.0.1:54322/postgres\n");
    tail.append("│ Secret Key │ 2f9c41d7e8a0 │\n│ JWT Secret │ table-jwt-value │\n");
    tail.append("failed to start docker container: Bind for 0.0.0.0:54322 failed: port is already allocated\n");

    const shown = String(tail);

    expect(shown).toContain("port is already allocated");
    expect(shown).toContain("postgresql://postgres:[redacted]@127.0.0.1:54322/postgres");
    for (const secret of [JWT, "eyJ", "sb_secret_abc123", "850181e4652dd023", "super-secret-jwt-token", "hunter2", "2f9c41d7e8a0", "table-jwt-value"]) {
      expect(shown).not.toContain(secret);
    }
  });
});
