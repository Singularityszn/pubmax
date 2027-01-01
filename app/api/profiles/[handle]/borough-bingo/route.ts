import { mintOwnBoroughBingoShare } from "@/lib/boroughBingoMint.server";
import { passportRoute } from "@/lib/passportRoute.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = passportRoute("borough-bingo-share", mintOwnBoroughBingoShare);
