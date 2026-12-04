import { traceArizeModelCall } from "@/lib/observability/arize";
import { fetchModerationPayload } from "@/lib/moderationTransport";

type Fetcher = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

const DEFAULT_MODERATION_TIMEOUT_MS = 10_000;
const MODERATION_URL = "https://api.openai.com/v1/moderations";
const MODEL = "omni-moderation-latest";
const BLOCKED_IMAGE_CATEGORIES = ["sexual", "sexual/minors", "violence/graphic", "illicit/violent"] as const;

export class SocialImageScreeningError extends Error {
  constructor(readonly code: "IMAGE_REFUSED" | "IMAGE_CHECK_UNAVAILABLE") {
    super(code === "IMAGE_REFUSED" ? "Choose a different image." : "We could not check that image. Try again.");
    this.name = "SocialImageScreeningError";
  }
}

export async function checkSocialImage(
  bytes: Buffer,
  options: { apiKey?: string; fetcher?: Fetcher; timeoutMs?: number } = {},
): Promise<void> {
  const apiKey = (options.apiKey ?? process.env.OPENAI_API_KEY ?? "").trim();
  const unavailable = () => new SocialImageScreeningError("IMAGE_CHECK_UNAVAILABLE");
  if (!apiKey) throw unavailable();
  return traceArizeModelCall({
    route: "moderation/social-post",
    model: MODEL,
    provider: "openai",
    call: async (span) => {
      const payload = await fetchModerationPayload(
        options.fetcher ?? fetch,
        MODERATION_URL,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            model: MODEL,
            input: [{ type: "image_url", image_url: { url: `data:image/jpeg;base64,${bytes.toString("base64")}` } }],
          }),
        },
        options.timeoutMs ?? DEFAULT_MODERATION_TIMEOUT_MS,
        "OpenAI",
        unavailable,
      );
      const result = payload as { results?: { categories?: Record<string, unknown> }[] } | null;
      const categories = result?.results?.[0]?.categories;
      if (typeof categories?.sexual !== "boolean" || typeof categories?.["violence/graphic"] !== "boolean"
        || BLOCKED_IMAGE_CATEGORIES.some((category) => category in (categories ?? {}) && typeof categories?.[category] !== "boolean")) throw unavailable();
      const flagged = BLOCKED_IMAGE_CATEGORIES.some((category) => categories?.[category] === true);
      span?.setOutput(JSON.stringify({ flagged }));
      if (flagged) throw new SocialImageScreeningError("IMAGE_REFUSED");
    },
  });
}
