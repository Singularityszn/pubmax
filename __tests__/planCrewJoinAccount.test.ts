import { afterEach, expect, it, vi } from "vitest";

import { setProviderIdentity } from "@/lib/authProviderRevision";
import { submitPlanCrewJoin } from "@/components/plan/PlanCrew";

afterEach(() => {
  setProviderIdentity("supabase", null);
  setProviderIdentity("clerk", null);
});

it("does not send a crew join when the account changes before the request", async () => {
  setProviderIdentity("supabase", "account-a");
  let finish!: (key: string) => void;
  const request = vi.fn(async () => new Response(null, { status: 200 }));
  const pending = submitPlanCrewJoin(
    { planId: "plan-1", inviteToken: "a".repeat(32), userId: "account-a" },
    undefined,
    () => new Promise((resolve) => { finish = resolve; }),
    request,
  );
  setProviderIdentity("supabase", "account-b");
  finish("join-key");
  expect(await pending).toBeNull();
  expect(request).not.toHaveBeenCalled();
});
