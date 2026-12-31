import { expect, it, vi } from "vitest";
import { AVAILABILITY_PATH, freeMatches } from "@/lib/friendAvailability";
import { londonDayKey } from "@/lib/londonHour";

type Boundaries = {
  actors: { ALICE: string; BOB: string; BEARER_ALICE: string; BEARER_BOB: string; BEARER_CAROL: string; BEARER_DAVE: string };
  truth(statement: string): string;
  attemptAsRole(role: "anon" | "authenticated", sub: string | null, statement: string): { ok: boolean; err: string };
  request(path: string, options?: { bearer?: string; body?: Record<string, unknown>; method?: string; readAs?: string }): Request;
};

export function friendAvailabilityPermissionCases({ actors, truth, attemptAsRole, request }: Boundaries) {
  it("private availability requires a bearer and a current audience in both directions", async () => {
    vi.stubEnv("PUBMAX_FRIEND_AVAILABILITY", "1");
    const { GET, PUT } = await import("@/app/api/check-ins/route");
    const today = londonDayKey(Date.now());
    const { BEARER_ALICE: alice, BEARER_BOB: bob } = actors;
    const share = (bearer: string, handle: string, audience: string[]) => PUT(request(AVAILABILITY_PATH, { bearer, method: "PUT",
      body: { handle, audience, action: "share", today, when: "tonight", areaSlug: "brixton", expected: null } }));
    const read = async (bearer: string) => {
      const result = await GET(request(AVAILABILITY_PATH, { bearer }));
      expect(result.status, await result.clone().text()).toBe(200);
      return result.json();
    };
    try {
      expect((await GET(request(AVAILABILITY_PATH, { readAs: actors.ALICE }))).status).toBe(401);
      expect((await share("not-an-account", "alicepm", ["bobpm"])).status).toBe(401);
      expect((await share(bob, "alicepm", ["bobpm"])).status).toBe(403);
      expect((await share(alice, "alicepm", ["bobpm", "carolpm"])).status).toBe(409);
      expect(truth("select count(*) from pubmax_private.friend_availability")).toBe("0");
      const shared = await share(alice, "alicepm", ["bobpm"]);
      expect(shared.status, await shared.clone().text()).toBe(200);
      const { mine } = await read(alice);
      expect(mine).toMatchObject({ audience: ["bobpm"], days: [today] });
      const friend = await read(bob);
      expect(friend.friends).toMatchObject([{ handle: "alicepm", free: { days: [today] } }]);
      expect(friend.friends[0].free).not.toHaveProperty("audience");
      expect(freeMatches(friend)).toEqual([]);
      for (const bearer of [actors.BEARER_CAROL, actors.BEARER_DAVE]) {
        expect((await read(bearer)).friends).toEqual([]);
      }
      expect((await share(bob, "bobpm", ["alicepm"])).status).toBe(200);
      expect(freeMatches(await read(alice))).toMatchObject([{ day: today, friends: [{ handle: "bobpm" }] }]);
      for (const sub of [null, actors.ALICE, actors.BOB]) {
        for (const statement of [
          "select count(*) from pubmax_private.friend_availability",
          "select public.friend_availability_for(null)",
          "select public.replace_friend_availability(null,null,null,null,null)",
        ]) expect(attemptAsRole(sub ? "authenticated" : "anon", sub, statement).err).toMatch(/permission denied/i);
      }
      const withdrawal = { action: "withdraw", handle: "alicepm", expected: mine.revision };
      expect((await PUT(request(AVAILABILITY_PATH, { bearer: alice, method: "PUT", body: withdrawal }))).ok).toBe(true);
      expect((await read(bob)).friends).toMatchObject([{ handle: "alicepm", free: null }]);
    } finally {
      truth("delete from pubmax_private.friend_availability");
      vi.unstubAllEnvs();
    }
  });
}
