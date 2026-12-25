import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const limitState = vi.hoisted(() => ({ limited: false }));
const storeState = vi.hoisted(() => ({ failure: null as null | "result" | "throw" }));

vi.mock("@/lib/pubPalStore", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/pubPalStore")>();
  return {
    ...actual,
    listPalMemoriesResult: async (ownerId: string) => {
      if (storeState.failure === "throw") throw new Error("store down");
      if (storeState.failure === "result") return { ok: false as const, error: "error" as const };
      return actual.listPalMemoriesResult(ownerId);
    },
  };
});

vi.mock("@/lib/pintDrops", () => ({
  isLimited: vi.fn(async () => limitState.limited),
}));

vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return { ...actual, isSupabaseConfigured: () => false };
});

import { POST } from "@/app/api/pub-pal/tools/[toolName]/route";
import {
  readConfirmedPalMemories,
  palMemoryPreamble,
} from "@/lib/palConfirmedMemories.server";
import { DEFAULT_PAL_DRAFT } from "@/lib/pubPal";
import { palChatLookupAnswer } from "@/lib/palElevenLabsChat.server";
import {
  __resetPubPalStore,
  confirmPalMemoryResult,
  createPubPalResult,
  deletePalMemoryResult,
} from "@/lib/pubPalStore";
import {
  __resetPubPalToolTurnStore,
  appendOwnedPubPalUserTurn,
  bindPubPalToolTurn,
  readPubPalToolTurn,
} from "@/lib/pubPalToolTurnStore";

const OWNER = "11111111-1111-4111-8111-111111111111";
const STRANGER = "22222222-2222-4222-8222-222222222222";

async function palWithMemories(ownerId: string, entries: Array<{ kind: string; value: string }>) {
  const created = await createPubPalResult(ownerId, { ...DEFAULT_PAL_DRAFT, name: "Morrow" });
  expect(created.ok).toBe(true);
  const ids: string[] = [];
  for (const entry of entries) {
    const confirmed = await confirmPalMemoryResult(ownerId, entry);
    if (!confirmed.ok) throw new Error("memory was not confirmed");
    ids.push(confirmed.value.id);
  }
  return ids;
}

function recall(conversationId: string | undefined, authorization = "Bearer test-llm-secret") {
  return POST(
    new Request("http://localhost/api/pub-pal/tools/recall_memories", {
      method: "POST",
      headers: { "content-type": "application/json", authorization },
      body: JSON.stringify(conversationId ? { conversation_id: conversationId } : {}),
    }),
    { params: Promise.resolve({ toolName: "recall_memories" }) },
  );
}

describe("confirmed Pub Pal memories in the agent loop", () => {
  beforeEach(() => {
    limitState.limited = false;
    storeState.failure = null;
    vi.stubEnv("ELEVENLABS_LLM_SHARED_SECRET", "test-llm-secret");
    __resetPubPalStore();
    __resetPubPalToolTurnStore();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("reads the owner's confirmed memories, newest first, and nothing for an account with no Pal", async () => {
    await palWithMemories(OWNER, [
      { kind: "drink_preference", value: "Cask ale, no lager" },
      { kind: "accessibility_preference", value: "Step-free   entrance\nplease" },
    ]);
    const memories = (await readConfirmedPalMemories(OWNER)) ?? [];
    expect(memories.map((memory) => memory.kind).sort()).toEqual(["accessibility_preference", "drink_preference"]);
    expect(memories.find((memory) => memory.kind === "accessibility_preference")?.value).toBe("Step-free entrance please");
    expect(await readConfirmedPalMemories(STRANGER)).toEqual([]);
  });

  it("recalls explicitly reported spend in a new owner-bound conversation", async () => {
    const outcome = "On 19 October 2026 I spent £26.80 at Golden Lion and drank cask ale.";
    await palWithMemories(OWNER, [{ kind: "night_outcome", value: outcome }]);
    for (const id of ["conv_spendfirst01", "conv_spendreturn1"]) {
      await bindPubPalToolTurn(id, OWNER, "london");
      await appendOwnedPubPalUserTurn(id, OWNER, { role: "user", content: "What did I spend last time?" }, "london");
      const body = await (await recall(id)).json();
      expect(body.result.memories).toContainEqual({ kind: "night_outcome", value: outcome });
      expect(body.result.answerHint).toMatch(/reported spend/i);
      expect(body.result.answerHint).toContain("£26.80");
      expect(body.result.answerHint).toMatch(/never.*(?:infer|sum)/i);
    }
    const typed = palMemoryPreamble(await readConfirmedPalMemories(OWNER, "What did I spend last time?")).join(" ");
    expect(typed).toContain(outcome);
    expect(typed).toMatch(/reported spend/i);
    const answer = await palChatLookupAnswer(await readPubPalToolTurn("conv_spendfirst01"), "conv_spendfirst01", {
      ownerId: OWNER,
      deadline: Date.now() + 10_000,
      memories: await readConfirmedPalMemories(OWNER, "What did I spend last time?"),
    });
    expect(answer.message).toContain(outcome);
    const unavailable = await palChatLookupAnswer(await readPubPalToolTurn("conv_spendfirst01"), "conv_spendfirst01", {
      ownerId: OWNER,
      deadline: Date.now() + 10_000,
      memories: null,
    });
    expect(unavailable.message).toMatch(/could not be read/i);
    expect(unavailable.message).not.toContain("£26.80");
    await bindPubPalToolTurn("conv_spendother01", STRANGER, "london");
    await appendOwnedPubPalUserTurn("conv_spendother01", STRANGER, { role: "user", content: "What did I spend last time?" }, "london");
    const empty = await palChatLookupAnswer(await readPubPalToolTurn("conv_spendother01"), "conv_spendother01", {
      ownerId: STRANGER,
      deadline: Date.now() + 10_000,
      memories: await readConfirmedPalMemories(STRANGER, "What did I spend last time?"),
    });
    expect(empty.message).toMatch(/don't have a confirmed past-night report/i);
    expect(empty.message).not.toContain("£26.80");
    expect(JSON.stringify(await (await recall("conv_spendother01")).json())).not.toContain("26.80");
  });

  it("drops a memory the moment the owner deletes it", async () => {
    const [cask] = await palWithMemories(OWNER, [
      { kind: "drink_preference", value: "Cask ale" },
      { kind: "transport_preference", value: "Near the Northern line" },
    ]);
    expect((await deletePalMemoryResult(OWNER, cask as string)).ok).toBe(true);
    expect(((await readConfirmedPalMemories(OWNER)) ?? []).map((memory) => memory.value)).toEqual(["Near the Northern line"]);
  });

  it("answers the recall webhook with the memories of the account bound to the conversation", async () => {
    await palWithMemories(OWNER, [{ kind: "drink_preference", value: "Cask ale" }]);
    await palWithMemories(STRANGER, [{ kind: "drink_preference", value: "Stranger's lager" }]);
    await bindPubPalToolTurn("conv_ownervoice01", OWNER, "london");

    const response = await recall("conv_ownervoice01");
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.result).toMatchObject({
      ok: true,
      tool: "recall_memories",
      memories: [{ kind: "drink_preference", value: "Cask ale" }],
    });
    expect(body.result.answerHint).toContain("Drinks: Cask ale");
    expect(JSON.stringify(body)).not.toContain("Stranger");
  });

  it("returns nothing for a conversation no signed-in account opened", async () => {
    await palWithMemories(OWNER, [{ kind: "drink_preference", value: "Cask ale" }]);
    for (const conversationId of ["conv_neverbound01", "not-a-conversation", undefined]) {
      const body = await (await recall(conversationId)).json();
      expect(body.result).toMatchObject({ ok: false, memories: [] });
      expect(JSON.stringify(body)).not.toContain("Cask ale");
    }
  });

  it("refuses the recall webhook without the shared secret", async () => {
    await palWithMemories(OWNER, [{ kind: "drink_preference", value: "Cask ale" }]);
    await bindPubPalToolTurn("conv_ownervoice01", OWNER, "london");
    const response = await recall("conv_ownervoice01", "Bearer wrong-secret");
    expect(response.status).toBe(401);
    expect(await response.text()).not.toContain("Cask ale");
  });
});
