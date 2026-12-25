// Node-only half of the root instrumentation hook. Loaded only when
// `process.env.NEXT_RUNTIME === "nodejs"` from instrumentation.ts.

import { capturePosthogServerException } from "@/lib/posthog/posthogServerException";

let posthogServerHooksInstalled = false;

export function register(): void {
  if (posthogServerHooksInstalled) return;
  posthogServerHooksInstalled = true;
  process.on("unhandledRejection", (reason) => {
    capturePosthogServerException(reason, "unhandledRejection");
  });
  process.on("uncaughtException", (error) => {
    capturePosthogServerException(error, "uncaughtException");
  });
}

/** PostHog half of `onRequestError`: the route template, never the message. */
export function captureRequestException(error: unknown, routePath: string | undefined): void {
  capturePosthogServerException(error, routePath ?? "request");
}
