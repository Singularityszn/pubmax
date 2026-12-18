import { loadLlmsAnswerSheet } from "@/lib/llmsAnswerSheet.server";

// A plain-text answer sheet for AI answer engines, built from the shipped price
// data. Prerendered and refreshed hourly like the guide pages it links to.
export const dynamic = "force-static";
export const revalidate = 3600;

export async function GET(): Promise<Response> {
  return new Response(await loadLlmsAnswerSheet(), {
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}
