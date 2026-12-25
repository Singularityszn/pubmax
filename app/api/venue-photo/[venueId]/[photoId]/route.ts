import { assertServerEnv } from "@/lib/serverEnv";
import { handleVenuePhotoServe } from "@/lib/venuePhotoServe.server";
import { venuePhotoServeRouteDeps } from "@/lib/venuePhotoServeRouteDeps.server";

assertServerEnv();

export async function GET(request: Request, context: RouteContext<"/api/venue-photo/[venueId]/[photoId]">): Promise<Response> {
  return handleVenuePhotoServe(request, await context.params, venuePhotoServeRouteDeps());
}
