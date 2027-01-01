import { readProfilePoints } from "@/lib/points.server";
import { passportRoute } from "@/lib/passportRoute.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = passportRoute("profile-points", readProfilePoints);
