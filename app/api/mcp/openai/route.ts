import { createDirectoryServer } from "@/lib/chatgpt/directory.server";
import { serveMcpRateLimited } from "@/lib/chatgpt/http.server";

export { GET, OPTIONS } from "@/lib/chatgpt/http.server";
export const runtime = "nodejs";
export const maxDuration = 30;

export async function POST(request: Request): Promise<Response> {
  return serveMcpRateLimited(request, "openai-directory", createDirectoryServer);
}
