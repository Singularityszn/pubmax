import { venuePermalinkRedirect } from "@/lib/venuePermalinkRedirect";

export const runtime = "nodejs";

export async function GET(
  request: Request,
  context: RouteContext<"/pub/[slug]">,
): Promise<Response> {
  return venuePermalinkRedirect(request, context);
}
