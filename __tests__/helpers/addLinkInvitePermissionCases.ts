import { describe, expect, it } from "vitest";

type Actors = { ALICE: string; BOB: string; CAROL: string; DAVE: string; BEARER_ALICE: string; BEARER_BOB: string; BEARER_CAROL: string; BEARER_DAVE: string };
type Dependencies = {
  actors: Actors;
  truth(statement: string): string;
  attemptAsRole(role: "anon" | "authenticated", sub: string | null, statement: string): { ok: boolean; err: string };
  request(path: string, options?: { bearer?: string; body?: Record<string, unknown>; method?: string }): Request;
};

export function addLinkInvitePermissionCases({ actors, truth, attemptAsRole, request }: Dependencies): void {
  describe("mutual add invites: owner consent and browser denial", () => {
    it("denies direct table and RPC access for owner, friend, blocked account, stranger and anonymous", () => {
      for (const sub of [null, actors.ALICE, actors.BOB, actors.CAROL, actors.DAVE]) {
        const role = sub ? "authenticated" : "anon";
        for (const table of ["add_link_invites", "add_link_accepts"]) {
          expect(truth(`select has_table_privilege('${role}','public.${table}','SELECT,INSERT,UPDATE,DELETE')::text`)).toBe("false");
          for (const statement of [`select count(*) from public.${table}`, `delete from public.${table}`]) {
            const result = attemptAsRole(role, sub, statement);
            expect(result.ok).toBe(false);
            expect(result.err).toMatch(/permission denied/i);
          }
        }
        const rpc = attemptAsRole(role, sub, `select public.write_add_link_invite('${actors.ALICE}','alicepm','revoke_all',null)`);
        expect(rpc.ok).toBe(false);
        expect(rpc.err).toMatch(/permission denied/i);
      }
    });

    it("requires owner consent for creation and bulk revocation and returns no secret on refusal", async () => {
      const { POST } = await import("@/app/api/profiles/[handle]/follow/route");
      const call = (target: string, body: Record<string, unknown>, bearer?: string) => POST(
        request(`/api/profiles/${target}/follow`, { method: "POST", body, bearer }),
        { params: Promise.resolve({ handle: target }) },
      );
      try {
        const made = await call("alicepm", { action: "create_invite" }, actors.BEARER_ALICE);
        expect(made.status).toBe(200);
        const { token } = await made.json();
        expect(token).toMatch(/^[a-f0-9]{64}$/);
        const before = truth(`select count(*) from public.add_link_invites where owner_user_id='${actors.ALICE}' and not revoked`);
        for (const bearer of [actors.BEARER_BOB, actors.BEARER_CAROL, actors.BEARER_DAVE]) {
          for (const action of ["create_invite", "revoke_all_invites"]) {
            const denied = await call("alicepm", { action }, bearer);
            const missing = await call("absentpm", { action }, bearer);
            expect(denied.status).toBe(404);
            expect(await denied.json()).toEqual(await missing.json());
          }
        }
        expect(truth(`select count(*) from public.add_link_invites where owner_user_id='${actors.ALICE}' and not revoked`)).toBe(before);
        expect((await call("alicepm", { action: "revoke_all_invites", follower: "alicepm" })).status).toBe(401);
        const blocked = await call("alicepm", { token }, actors.BEARER_CAROL);
        const missing = await call("absentpm", { token }, actors.BEARER_CAROL);
        expect(blocked.status).toBe(404);
        expect(await blocked.json()).toEqual(await missing.json());
        expect((await call("alicepm", { token }, actors.BEARER_ALICE)).status).toBe(400);
        const accepted = await call("alicepm", { token }, actors.BEARER_BOB);
        expect(await accepted.json()).toMatchObject({ following: true, mutual: true, inviteStatus: "accepted" });
        expect(await (await call("alicepm", { action: "revoke_all_invites" }, actors.BEARER_ALICE)).json()).toEqual({ status: "ok" });
        expect(truth(`select count(*) from public.add_link_invites where owner_user_id='${actors.ALICE}' and not revoked`)).toBe("0");
      } finally {
        truth(`delete from public.add_link_invites where owner_user_id='${actors.ALICE}'`);
      }
    });
  });
}
