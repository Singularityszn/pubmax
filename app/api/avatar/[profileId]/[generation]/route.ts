import {
  handleProfileImageServe,
} from "@/lib/profileImageServe.server";
import { avatarServeRouteDeps } from "@/lib/profileImageServeRouteDeps.server";
import { assertServerEnv } from "@/lib/serverEnv";

assertServerEnv();

export async function GET(request: Request, context: RouteContext<"/api/avatar/[profileId]/[generation]">): Promise<Response> {
  return handleProfileImageServe(request, "avatar", await context.params, avatarServeRouteDeps());
}
