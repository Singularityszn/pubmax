import { capturePosthogAiGeneration } from "@/lib/posthog/posthogAiCapture";

type ModelUsage = {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
};

type ModelCall = {
  setUsage(usage: ModelUsage): void;
  fail(): void;
  end(): void;
};

/**
 * One request to a model provider. `end` sends PostHog one `$ai_generation`
 * with the model, latency, token counts and a static route tag, and no prompt,
 * reply or error text. `route` must never hold a URL, an IP address, a handle
 * or an account id.
 */
export function startModelCall(report: { route: string; model: string; provider: string }): ModelCall {
  const started = Date.now();
  let usage: ModelUsage = {};
  let failed = false;
  return {
    setUsage(next) {
      usage = next;
    },
    fail() {
      failed = true;
    },
    end() {
      capturePosthogAiGeneration({
        route: report.route,
        model: report.model,
        provider: report.provider,
        latencyMs: Date.now() - started,
        promptTokens: usage.promptTokens,
        completionTokens: usage.completionTokens,
        totalTokens: usage.totalTokens,
        isError: failed,
      });
    },
  };
}
