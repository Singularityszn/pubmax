import { once } from "node:events";
import { createServer, type Server } from "node:http";
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return { ...actual, isSupabaseConfigured: () => false };
});
vi.mock("@/lib/authServer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/authServer")>();
  return { ...actual, callerUserId: async () => null };
});

import { POST as rsvp } from "@/app/api/invite/[token]/rsvp/route";
import { POST as price } from "@/app/api/price-submit/route";
import { POST as post } from "@/app/api/social/posts/route";
import { POST as message } from "@/app/api/messages/route";
import { __resetPintDrops } from "@/lib/pintDrops";
import { __resetMemoryPlans, planInviteToken, planStore } from "@/lib/planStore";
import { __resetMemoryRsvps, rsvpStore } from "@/lib/planInviteRsvpStore";

let server: Server;
let origin: string;
let token: string;
let planId: string;

beforeAll(async () => {
  __resetMemoryPlans();
  __resetMemoryRsvps();
  const created = await planStore().create({
    creatorName: "Fuzz host",
    startTime: "2026-12-04T19:00:00.000Z",
    stops: [{ venueId: "venue-1f5ygjb", venueName: "Fuzz fixture pub" }],
  });
  if (!created.ok) throw new Error(created.error);
  planId = created.plan.plan.id;
  const invite = await planInviteToken(planId);
  if (!invite.ok || !invite.inviteToken) throw new Error("Missing fixture invite");
  token = invite.inviteToken;

  // Exercise the real handlers over loopback HTTP with only in-memory stores.
  server = createServer(async (incoming, outgoing) => {
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of incoming) chunks.push(Buffer.from(chunk));
      const request = new Request(`${origin}${incoming.url}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": "fuzz-invalid-post" },
        body: Buffer.concat(chunks),
      });
      const handlers: Record<string, () => Promise<Response>> = {
        "/rsvp": () => rsvp(request, { params: Promise.resolve({ token }) }),
        "/price": () => price(request),
        "/post": () => post(request),
        "/message": () => message(request),
      };
      const response = await handlers[incoming.url!]!();
      outgoing.writeHead(response.status, Object.fromEntries(response.headers));
      outgoing.end(await response.text());
    } catch (error) {
      outgoing.writeHead(500, { "Content-Type": "text/plain" });
      outgoing.end(error instanceof Error ? error.message : String(error));
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing loopback port");
  origin = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  if (server?.listening) await new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  });
  __resetMemoryPlans();
  __resetMemoryRsvps();
  __resetPintDrops();
});

async function send(path: string, body: unknown): Promise<Response> {
  __resetPintDrops();
  return fetch(`${origin}/${path}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
}

const nonObject = fc.oneof(
  fc.constant(null), fc.boolean(), fc.integer(), fc.string(), fc.array(fc.jsonValue(), { maxLength: 5 }),
);

describe("public writes over loopback HTTP", () => {
  it.each(["rsvp", "price", "message"])("rejects non-object JSON on %s with the public error envelope", async (path) => {
    await fc.assert(fc.asyncProperty(nonObject, async (body) => {
      const response = await send(path, body);
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual(expect.objectContaining({
        error: expect.any(String), code: expect.any(String), retryable: false,
      }));
    }), { seed: 20261203, numRuns: 100, examples: [[null], [[]]] });
  });

  it("refuses signed-out Social writes for generated JSON bodies", async () => {
    await fc.assert(fc.asyncProperty(fc.jsonValue(), async (body) => {
      const response = await send("post", body);
      expect(response.status).toBe(401);
      expect(await response.json()).toMatchObject({ code: "SOCIAL_SIGN_IN_REQUIRED", retryable: false });
    }), { seed: 20261203, numRuns: 100 });
  });

  it("rejects malformed RSVP fields without adding guests", async () => {
    await fc.assert(fc.asyncProperty(fc.jsonValue(), async (status) => {
      fc.pre(status !== "going" && status !== "maybe" && status !== "declined");
      const response = await send("rsvp", { displayName: "Guest", submitterId: "fuzz-guest", status });
      expect(response.status).toBe(400);
    }), { seed: 20261203, numRuns: 100 });
    expect((await rsvpStore().summarize(planId)).guests).toEqual([]);
  });

  it("still saves a valid RSVP after rejecting malformed requests", async () => {
    const response = await send("rsvp", { displayName: "Guest", submitterId: "valid-guest", status: "going" });
    expect(response.status).toBe(200);
    expect((await rsvpStore().summarize(planId)).guests).toEqual([
      expect.objectContaining({ displayName: "Guest", status: "going" }),
    ]);
  });
});
