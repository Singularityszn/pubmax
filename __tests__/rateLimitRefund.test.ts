import { createClient } from "@supabase/supabase-js";
import { beforeEach, expect, it, vi } from "vitest";
import type { Database } from "@/types/database";

const boundary = vi.hoisted(() => ({ getClient: () => null as unknown }));
vi.mock("@/lib/supabase", () => ({ getSupabaseAdmin: () => boundary.getClient() }));
import { refundRateLimitHit } from "@/lib/rateLimitRefund.server";

const KEY = "ors-global:2026-10-23";
const FIRST = "2026-10-23T10:00:00+00:00";
const SECOND = "2026-10-23T10:01:00+00:00";
let hits: string[];
let writes: number;
let beforeWrite: (() => void) | undefined;
let refuseWrites: boolean;
let loseWriteReply: boolean;
let stallWrite: boolean;
let throwWriteReply: boolean;
let signals: AbortSignal[];

beforeEach(() => {
  hits = [FIRST, SECOND];
  writes = 0;
  beforeWrite = undefined;
  refuseWrites = false;
  loseWriteReply = false;
  stallWrite = false;
  throwWriteReply = false;
  signals = [];
  boundary.getClient = () => createClient<Database>("http://fixture.invalid", "fixture-key", {
    auth: { persistSession: false },
    global: { fetch: async (input, init) => {
      const url = new URL(String(input));
      if (init?.signal) signals.push(init.signal);
      if (url.href.length > 8_192) return Response.json({ message: "URI too long" }, { status: 414 });
      if (init?.method === "POST") {
        expect(url.pathname).toBe("/rest/v1/rpc/refund_rate_limit_hit");
        expect(url.search).toBe("");
        writes += 1;
        if (stallWrite) {
          const signal = init.signal;
          if (!signal) throw new Error("Missing timeout signal");
          await new Promise<void>((_, reject) => {
            if (signal.aborted) reject(signal.reason);
            else signal.addEventListener("abort", () => reject(signal.reason), { once: true });
          });
        }
        beforeWrite?.();
        beforeWrite = undefined;
        const body = JSON.parse(String(init.body)) as { p_key: string };
        expect(body.p_key).toBe(KEY);
        if (refuseWrites) return Response.json(false);
        hits = hits.slice(0, -1);
        if (throwWriteReply) throw new TypeError("connection lost");
        if (loseWriteReply) return Response.json({ message: "reply unavailable" }, { status: 500 });
        return Response.json(true);
      }
      throw new Error(`Unexpected refund request: ${init?.method} ${url.pathname}`);
    } },
  });
});

it("does not repeat a committed write after a network rejection", async () => {
  throwWriteReply = true;
  expect(await refundRateLimitHit(KEY)).toBe(false);
  expect(writes).toBe(1);
  expect(hits).toEqual([FIRST]);
});
