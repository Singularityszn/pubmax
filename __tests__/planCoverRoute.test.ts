import sharp from "sharp";
import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  admin: null as unknown,
  identity: null as null | { memberId: string; role: "host" | "guest"; collaborationAuthorized: boolean },
}));
vi.mock("@/lib/planSeatAccount.server", async (original) => (await import("./helpers/planSeatAccount")).seatsDoEveryWrite(await original<typeof import("@/lib/planSeatAccount.server")>()));
vi.mock("@/lib/authServer", async original => ({
  ...await original<typeof import("@/lib/authServer")>(),
  verifyCallerAuth: (await import("./helpers/inviteRsvpAccount")).testAccountVerification,
}));
vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return { ...actual, isSupabaseConfigured: () => state.admin !== null, requireSupabaseAdmin: () => state.admin };
});
vi.mock("@/lib/planStore", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/planStore")>();
  return {
    ...actual,
    planMemberIdentityResult: (id: string, token: unknown) =>
      state.admin ? Promise.resolve({ ok: true, identity: state.identity }) : actual.planMemberIdentityResult(id, token),
    planMemberSeatResult: (id: string, token: unknown) =>
      state.admin
        ? Promise.resolve({ ok: true, seat: state.identity ? { identity: state.identity, userId: null } : null })
        : actual.planMemberSeatResult(id, token),
  };
});

import { DELETE, GET, POST } from "@/app/api/plans/[id]/cover/route";
import { __resetMemoryPlanCovers } from "@/lib/planCoverStore";
import { __resetMemoryPlans, memoryPlanStore, planInviteToken } from "@/lib/planStore";
import { readCredentialCookie } from "./helpers/planSeatAccount";

beforeEach(() => {
  state.admin = null;
  state.identity = null;
  __resetMemoryPlans();
  __resetMemoryPlanCovers();
});

async function photo(): Promise<File> {
  const bytes = await sharp({ create: { width: 64, height: 48, channels: 3, background: "#b8323c" } })
    .withExif({ IFD0: { Copyright: "secret-owner-name" } }).jpeg().toBuffer();
  expect(bytes.includes("secret-owner-name")).toBe(true);
  return new File([new Uint8Array(bytes)], "crawl.jpg", { type: "image/jpeg" });
}

async function night() {
  const created = await memoryPlanStore.create({
    title: "Cover night", creatorName: "Host",
    startTime: new Date(Date.now() + 3_600_000).toISOString(),
    stops: [{ venueId: "one", venueName: "First pub", position: 0 }],
  });
  if (!created.ok) throw new Error("Could not create test Plan");
  const id = created.plan.plan.id;
  const guest = await memoryPlanStore.join(id, "Guest", { collaborationAuthorized: true, userId: "cover-guest-account" });
  if (!guest.ok) throw new Error("Could not join test Plan");
  const invite = await planInviteToken(id);
  const url = (planId: string, query = "") => `http://localhost/api/plans/${planId}/cover${query}`;
  const guestAccount = await readCredentialCookie("cover-guest-account");
  const auth = (token?: string, signedOut = false): HeadersInit => (token
    ? { authorization: `Bearer ${token}`, ...(token === guest.memberToken && !signedOut ? { cookie: guestAccount } : {}) }
    : {});
  const read = (token?: string) => token === guest.memberToken
    ? { "x-test-account": "cover-guest-account", "x-plan-seat": token, cookie: guestAccount }
    : auth(token);
  const context = (planId: string) => ({ params: Promise.resolve({ id: planId }) });
  return {
    id,
    host: created.memberToken,
    guest: guest.memberToken,
    invite: invite.ok ? invite.inviteToken : null,
    meta: (token?: string, planId = id) => GET(new Request(url(planId, "?meta=1"), { headers: read(token) }), context(planId)),
    signedOutBytes: (token: string) => GET(new Request(url(id), { headers: auth(token, true) }), context(id)),
    bytes: (token?: string, query = "") => GET(new Request(url(id, query), { headers: read(token) }), context(id)),
    async upload(token: string | undefined, file: File | string) {
      const form = new FormData();
      form.set("photo", file);
      return POST(new Request(url(id), { method: "POST", headers: read(token), body: form }), context(id));
    },
    remove: (token?: string) => DELETE(new Request(url(id), { method: "DELETE", headers: read(token) }), context(id)),
  };
}

it("lets only the host set and remove the cover, and stores a metadata-free JPEG", async () => {
  const n = await night();
  expect(await (await n.meta(n.host)).json()).toEqual({ available: true, coverId: null, canEdit: true });
  expect((await n.upload(n.guest, await photo())).status).toBe(403);
  expect((await n.upload(undefined, await photo())).status).toBe(403);
  expect((await n.upload(n.host, "not a file")).status).toBe(400);
  expect((await n.upload(n.host, new File(["GIF89a"], "x.gif", { type: "image/gif" }))).status).toBe(400);
  expect((await n.bytes(n.host)).status).toBe(404);

  const saved = await n.upload(n.host, await photo());
  expect(saved.status).toBe(200);
  const { coverId } = await saved.json();
  expect(await (await n.meta(n.guest)).json()).toEqual({ available: true, coverId, canEdit: false });

  const served = await n.bytes(n.guest);
  expect(served.headers.get("content-type")).toBe("image/jpeg");
  expect(served.headers.get("cache-control")).toBe("private, no-cache");
  const stored = Buffer.from(await served.arrayBuffer());
  expect((await sharp(stored).metadata()).format).toBe("jpeg");
  expect(stored.includes("secret-owner-name")).toBe(false);

  expect((await n.remove(n.guest)).status).toBe(403);
  expect((await n.bytes(n.host)).status).toBe(200);
  expect(await (await n.remove(n.host)).json()).toEqual({ available: true, coverId: null, canEdit: true });
  expect((await n.bytes(n.host)).status).toBe(404);
});

it("answers a stranger and an unknown Plan alike, and reads for the current invite link", async () => {
  const n = await night();
  await n.upload(n.host, await photo());
  const unknown = "10000000-0000-4000-8000-0000000000ff";

  const refusals = [await n.meta(), await n.meta("outsider"), await n.meta(undefined, unknown), await n.bytes(), await n.bytes("outsider"), await n.signedOutBytes(n.guest)];
  const bodies = await Promise.all(refusals.map(async (response) => [response.status, await response.json()]));
  expect(new Set(bodies.map((body) => JSON.stringify(body))).size).toBe(1);
  expect(bodies[0]?.[0]).toBe(403);
  expect(JSON.stringify(bodies)).not.toContain("coverId");

  expect((await n.bytes(undefined, `?invite=${n.invite}`)).status).toBe(200);
  expect((await n.bytes(undefined, "?invite=aaaaaaaaaaaaaaaaaaaaaa")).status).toBe(403);
});

it("reports a failed cover read as an outage, and leaves no photo behind when the write is refused", async () => {
  const id = "10000000-0000-4000-8000-000000000001";
  const objects = new Map<string, Blob>();
  const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: null, error: { message: "read boom" } }) };
  let refusal: { code?: string; message: string } = { message: "write boom" };
  state.admin = {
    from: () => query,
    rpc: async () => ({ data: null, error: refusal }),
    storage: { from: () => ({
      upload: async (key: string, body: Blob) => { objects.set(key, body); return { error: null }; },
      download: async (key: string) => ({ data: objects.get(key) ?? null, error: null }),
      remove: async (keys: string[]) => { keys.forEach((key) => objects.delete(key)); return { error: null }; },
    }) },
  };
  state.identity = { memberId: "host", role: "host", collaborationAuthorized: true };
  const context = { params: Promise.resolve({ id }) };
  const headers = { authorization: "Bearer host-token" };
  const url = `http://localhost/api/plans/${id}/cover`;
  const post = async () => {
    const form = new FormData();
    form.set("photo", await photo());
    return POST(new Request(url, { method: "POST", headers, body: form }), context);
  };

  expect((await GET(new Request(`${url}?meta=1`, { headers }), context)).status).toBe(503);
  expect((await GET(new Request(url, { headers }), context)).status).toBe(503);
  expect(await (await post()).json()).toMatchObject({ code: "PLAN_COVER_ERROR" });
  expect(objects.size).toBe(0);
  expect((await DELETE(new Request(url, { method: "DELETE", headers }), context)).status).toBe(503);

  refusal = { code: "PGRST202", message: "Could not find the function public.set_plan_cover" };
  expect(await (await post()).json()).toMatchObject({ code: "PLAN_COVER_UNAVAILABLE" });
  expect(objects.size).toBe(0);
});
