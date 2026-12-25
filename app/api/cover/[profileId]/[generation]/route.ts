import { handleProfileImageServe } from "@/lib/profileImageServe.server";
import { coverServeRouteDeps } from "@/lib/profileImageServeRouteDeps.server";
import { assertServerEnv } from "@/lib/serverEnv";

assertServerEnv();

export async function GET(request: Request, context: RouteContext<"/api/cover/[profileId]/[generation]">): Promise<Response> {
  return handleProfileImageServe(request, "cover", await context.params, coverServeRouteDeps());
}
