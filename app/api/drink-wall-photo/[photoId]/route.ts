import { assertServerEnv } from "@/lib/serverEnv";
import { handleDrinkWallPhotoServe } from "@/lib/venuePhotoServe.server";
import { venuePhotoServeRouteDeps } from "@/lib/venuePhotoServeRouteDeps.server";

assertServerEnv();

export async function GET(request: Request, context: RouteContext<"/api/drink-wall-photo/[photoId]">): Promise<Response> {
  return handleDrinkWallPhotoServe(request, await context.params, venuePhotoServeRouteDeps());
}
