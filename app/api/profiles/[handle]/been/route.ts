import { readPassportBeen } from "@/lib/profilePassport.server";
import { passportRoute } from "@/lib/passportRoute.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = passportRoute("passport-been", readPassportBeen);
