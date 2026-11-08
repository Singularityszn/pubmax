import { capturePosthogServerEvent } from "@/lib/posthogServer";

const SERVER_DISTINCT_ID = "pubmaxx-server-llm";

export type PosthogAiGenerationReport = {
  route: string;
  model: string;
  provider?: string;
  latencyMs: number;
  /** Every input token the call billed, cache reads and writes included. */
  promptTokens?: number;
  cacheReadInputTokens?: number;
  cacheCreationInputTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  /** The provider's own charge for the call (OpenRouter `usage.cost`). */
  costUsd?: number;
  isError?: boolean;
};

function finiteToken(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return undefined;
  return Math.floor(value);
}

function finiteCost(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return undefined;
  return value;
}

/**
 * Fire-and-forget `$ai_generation` without prompt or completion payloads.
 * PostHog prices an Anthropic call from fresh input plus the two cache counts,
 * so cache tokens leave the input count there. Without a provider cost,
 * PostHog computes one from the model and the token counts.
 */
export function capturePosthogAiGeneration(report: PosthogAiGenerationReport): void {
  const provider = (report.provider ?? "openrouter").slice(0, 40);
  const cacheRead = finiteToken(report.cacheReadInputTokens);
  const cacheCreation = finiteToken(report.cacheCreationInputTokens);
  const promptTokens = finiteToken(report.promptTokens);
  const inputTokens = promptTokens !== undefined && provider === "anthropic"
    ? Math.max(0, promptTokens - (cacheRead ?? 0) - (cacheCreation ?? 0))
    : promptTokens;
  const outputTokens = finiteToken(report.completionTokens);
  const totalTokens = finiteToken(report.totalTokens);
  const totalCostUsd = finiteCost(report.costUsd);
  const latencySeconds = Math.max(0, report.latencyMs) / 1000;

  capturePosthogServerEvent({
    event: "$ai_generation",
    distinctId: SERVER_DISTINCT_ID,
    properties: {
      $ai_model: report.model.slice(0, 120),
      $ai_provider: provider,
      $ai_latency: latencySeconds,
      ...(inputTokens !== undefined ? { $ai_input_tokens: inputTokens } : {}),
      ...(cacheRead !== undefined ? { $ai_cache_read_input_tokens: cacheRead } : {}),
      ...(cacheCreation !== undefined ? { $ai_cache_creation_input_tokens: cacheCreation } : {}),
      ...(outputTokens !== undefined ? { $ai_output_tokens: outputTokens } : {}),
      ...(totalTokens !== undefined ? { $ai_total_tokens: totalTokens } : {}),
      ...(totalCostUsd !== undefined ? { $ai_total_cost_usd: totalCostUsd } : {}),
      ...(report.isError ? { $ai_is_error: true } : {}),
      route: report.route.slice(0, 80),
    },
  });
}
