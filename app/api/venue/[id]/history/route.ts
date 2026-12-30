import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { isNationalPubLinkId } from "@/lib/cityVenueIds";
import { priceHistoryForVenue } from "@/lib/priceHistory.server";
import { publicPriceReadLimit } from "@/lib/publicPriceReadLimit";
import { isVenueDetailId } from "@/lib/venueDetailArtifact.server";

// The map opens one venue at a time. The whole history stays on the server.
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const limited = publicPriceReadLimit(request);
  if (limited) return limited;
  const { id } = await params;
  if ((!isVenueDetailId(id) && !isNationalPubLinkId(id)) || new URL(request.url).search) {
    return publicApiError("Choose one venue for its price history.", "INVALID_REQUEST", 400);
  }
  return jsonNoStore({ observations: priceHistoryForVenue(id) });
}
