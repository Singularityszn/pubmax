import { authedActionFetch } from "@/lib/authedFetch";

/** One change to the pub's stock list. Null when the request never got an answer. */
export async function changeStock(venueId: string, method: "POST" | "PATCH" | "DELETE", body: Record<string, unknown>): Promise<Response | null> {
  try {
    return await authedActionFetch("/api/business/stock", {
      method, headers: { "content-type": "application/json" }, body: JSON.stringify({ venueId, ...body }),
    }, { requiresIdentity: true });
  } catch {
    return null;
  }
}
