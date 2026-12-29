import { runLastTrainRoute } from "@/lib/lastTrain.server";

export const runtime = "nodejs";
// Concurrent timetable reads can take a few seconds from a serverless region.
// The station comes from the bundled list, and the route keeps its own shorter budget.
export const maxDuration = 30;

export async function GET(request: Request): Promise<Response> {
  return runLastTrainRoute(request);
}
