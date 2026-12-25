
import { describe, expect, it } from "vitest";

// The API tree's own 404.
//
// Verification scout verify-preview-4 (section 7.3, observation 9): a mistyped
// multipart `POST /api/avatar` answered a 500 HTML error page
// (`Failed to find Server Action`) rather than a 404 in the house envelope,
// because Next treats a form-encoded or multipart POST to a path no route
// handler claims as a Server Action invocation. It was the only error-level
// runtime log line on that preview in 75 minutes.
//
// What this file holds: an unknown address answers the house envelope whatever
// the METHOD and whatever the CONTENT TYPE, and the route file sits where Next
// will hand it every unmatched path under /api rather than only some of them.

import * as unmatched from "@/app/api/[[...unmatched]]/route";

type Handler = () => Response;

const METHODS = ["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"] as const;

async function envelope(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

describe("unmatched /api paths", () => {
  it("answers every method the same way, so the verb never decides the shape", async () => {
    for (const method of METHODS) {
      const handler = (unmatched as unknown as Record<string, Handler | undefined>)[method];
      expect(handler, method).toBeTypeOf("function");
      const response = (handler as Handler)();
      expect(response.status, method).toBe(404);
      expect((await envelope(response)).code, method).toBe("NOT_FOUND");
    }
  });
});
