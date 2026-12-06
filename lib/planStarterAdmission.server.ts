import "server-only";

import { PLAN_STARTER_ASK, planStarterRequestBody } from "@/lib/planStarter";
import { clientIp, hashIp } from "@/lib/supabase";

const starterRequests = new WeakSet<Request>();

export function planStarterGenerationRequest(): Request {
  const request = new Request("http://localhost/api/plans/generate", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(planStarterRequestBody(PLAN_STARTER_ASK)),
  });
  starterRequests.add(request);
  return request;
}

export function planGenerationLimitKey(request: Request): string {
  const admitted = starterRequests.has(request);
  starterRequests.delete(request);
  return admitted ? "plan-generate:starter" : `plan-generate:${hashIp(clientIp(request))}`;
}
