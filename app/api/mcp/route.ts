import { createNightArchitectServer } from "@/lib/chatgpt/server";
import { publicPubsById, searchPublicPubs } from "@/lib/chatgpt/data.server";
import { generatePublicEvening } from "@/lib/chatgpt/generation.server";
import { nightArchitectWidget } from "@/lib/chatgpt/widget.server";
import { POST as generate } from "@/app/api/plans/generate/route";
import { serveMcpRateLimited } from "@/lib/chatgpt/http.server";

export { GET, OPTIONS } from "@/lib/chatgpt/http.server";
export const runtime = "nodejs";
export const maxDuration = 30;

export async function POST(request: Request): Promise<Response> {
  return serveMcpRateLimited(request, "chatgpt-mcp", async scoped => createNightArchitectServer({
    search: searchPublicPubs, details: publicPubsById,
    generate: (input) => generatePublicEvening(input, scoped, generate),
  }, await nightArchitectWidget()));
}
