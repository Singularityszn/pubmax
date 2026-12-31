import { mintOwnBeenCardShare } from "@/lib/beenCardMint.server";
import { passportRoute } from "@/lib/passportRoute.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = passportRoute("been-card-share", mintOwnBeenCardShare);
