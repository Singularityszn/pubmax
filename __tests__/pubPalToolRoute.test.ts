import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@typesafe-ai/sdk", async (importOriginal) => ({
  ...await importOriginal<typeof import("@typesafe-ai/sdk")>(),
  TypeSafeClient: vi.fn(),
}));

const limitState = vi.hoisted(() => ({ limited: false }));

vi.mock("@/lib/pintDrops", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/pintDrops")>(),
  isLimited: vi.fn(async () => limitState.limited),
}));

vi.mock("@/lib/supabase", () => ({
  clientIp: () => "203.0.113.44",
  hashIp: (ip: string) => `hashed:${ip}`,
  hashActor: (ownerId: string) => `hashed:${ownerId}`,
  isSupabaseConfigured: () => false,
  requiresSupabaseStore: () => false,
  checkRateLimitDurableDetailed: async () => ({ verdict: false, reason: "counted" }),
}));

vi.mock("@/lib/ask/tools", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ask/tools")>();
  return {
    ...actual,
    runAskTool: vi.fn(async (tool: string) => ({
      ok: true,
      tool,
      data: null,
      provenance: [],
      cards: [
        {
          key: "v1",
          venueId: "london-a",
          title: "Pub A",
          place: "Clapham",
          note: "On record.",
          price: 5.5,
        },
      ],
      proposals: [],
      answerHint: "Two picks from the listed pubs.",
    })),
  };
});

import { TypeSafeClient } from "@typesafe-ai/sdk";
import { isLimited } from "@/lib/pintDrops";
import { POST } from "@/app/api/pub-pal/tools/[toolName]/route";
import { offlineFetch } from "@/evals/pal/offlineFetch";
import { runAskTool } from "@/lib/ask/tools";
import { __resetDiary, diaryStore } from "@/lib/diaryStore";
import { __resetPalTasteCache } from "@/lib/palTaste.server";
import { __resetMemoryProfiles, __seedMemoryOwnedProfile } from "@/lib/profileStore";
import { __resetPubPalStore } from "@/lib/pubPalStore";
import {
  __resetPubPalToolTurnStore,
  bindPubPalToolTurn,
  readPubPalToolTurn,
  registerPubPalToolTurn,
} from "@/lib/pubPalToolTurnStore";
import { __resetMemorySavedPubs } from "@/lib/savedPubsStore";

function request(toolName: string, body: unknown, headers: Record<string, string> = {}) {
  return new Request(`http://localhost/api/pub-pal/tools/${toolName}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer test-llm-secret",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

describe("POST /api/pub-pal/tools/[toolName]", () => {
  beforeEach(() => {
    limitState.limited = false;
    vi.mocked(isLimited).mockImplementation(async () => limitState.limited);
    vi.mocked(TypeSafeClient).mockClear();
    vi.stubEnv("ELEVENLABS_LLM_SHARED_SECRET", "test-llm-secret");
    vi.stubEnv("TYPESAFE_API_KEY", "");
    vi.mocked(runAskTool).mockClear();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    __resetPubPalToolTurnStore();
  });

  it("charges the bound owner across conversations and ignores supplied identities", async () => {
    vi.stubEnv("TYPESAFE_API_KEY", "fake");
    vi.stubEnv("PUBMAX_PAID_SPEND_BUDGET_TYPESAFE", "4");
    const counts = new Map<string, number>();
    vi.mocked(isLimited).mockImplementation(async (key, _ip, limit = 0) => {
      if (!key.startsWith("paid-spend:")) return false;
      const used = counts.get(key) ?? 0;
      if (used >= limit) return true;
      counts.set(key, used + 1);
      return false;
    });
    for (const [conversation, owner] of [["conv_budgetFirst", "owner-one"], ["conv_budgetSecond", "owner-one"], ["conv_budgetOther", "owner-two"]]) {
      await bindPubPalToolTurn(conversation!, owner!, "london");
    }
    const invoke = (conversation: string) => POST(request("search_venues", {
      conversation_id: conversation, query: "pubs in Soho", ownerId: "forged-owner",
    }, { "x-real-ip": "203.0.113.99" }), { params: Promise.resolve({ toolName: "search_venues" }) });
    expect((await invoke("conv_budgetFirst")).status).toBe(200);
    expect((await invoke("conv_budgetSecond")).status).toBe(200);
    vi.mocked(TypeSafeClient).mockClear();
    expect((await invoke("conv_budgetFirst")).status).toBe(200);
    expect(TypeSafeClient).not.toHaveBeenCalled();
    expect((await invoke("conv_budgetOther")).status).toBe(200);
    expect(TypeSafeClient).toHaveBeenCalledOnce();
    expect(counts.get("paid-spend:typesafe")).toBe(3);
    expect(counts.get("paid-spend:typesafe:owner:hashed:owner-one")).toBe(2);
  });

  it("limits the webhook before reading the body", async () => {
    limitState.limited = true;
    const body = new Request("http://localhost/api/pub-pal/tools/search_venues", { method: "POST", headers: { authorization: "Bearer test-llm-secret" }, body: "{" });
    expect((await POST(body, { params: Promise.resolve({ toolName: "search_venues" }) })).status).toBe(429);
    expect(body.bodyUsed).toBe(false);
  });

  it("returns 401 without the shared secret", async () => {
    const response = await POST(
      new Request("http://localhost/api/pub-pal/tools/search_venues", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: "pubs in Soho" }),
      }),
      { params: Promise.resolve({ toolName: "search_venues" }) },
    );
    expect(response.status).toBe(401);
    expect(runAskTool).not.toHaveBeenCalled();
  });

  it("returns 401 for a wrong bearer or a wrong secret header", async () => {
    const wrongCredentials: Array<Record<string, string>> = [
      { authorization: "Bearer not-the-secret" },
      { authorization: "", "x-elevenlabs-llm-secret": "not-the-secret" },
    ];
    for (const headers of wrongCredentials) {
      const response = await POST(
        request("search_venues", { parameters: { query: "Soho" } }, headers),
        { params: Promise.resolve({ toolName: "search_venues" }) },
      );
      expect(response.status).toBe(401);
    }
    expect(runAskTool).not.toHaveBeenCalled();
  });

  it("accepts the secret in its dedicated header", async () => {
    const response = await POST(
      request(
        "search_venues",
        { parameters: { query: "quiet pubs" } },
        { authorization: "", "x-elevenlabs-llm-secret": "test-llm-secret" },
      ),
      { params: Promise.resolve({ toolName: "search_venues" }) },
    );
    expect(response.status).toBe(200);
    expect(runAskTool).toHaveBeenCalled();
    expect(await response.json()).toMatchObject({ requestedTool: "search_venues", result: { tool: "search_venues" } });
  });

  it("fails closed when the shared secret is unset, even for a listed tool", async () => {
    vi.stubEnv("ELEVENLABS_LLM_SHARED_SECRET", "");
    for (const toolName of ["search_venues", "not_a_tool"]) {
      const response = await POST(request(toolName, { parameters: { query: "Soho" } }), {
        params: Promise.resolve({ toolName }),
      });
      expect(response.status).toBe(503);
    }
    expect(runAskTool).not.toHaveBeenCalled();
  });

  it("stores the tool result for the chat when the body carries conversation_id", async () => {
    const conversationId = "conv_routeplan01";
    const query = "Plan me a 3 pub crawl in Shoreditch tonight";
    await registerPubPalToolTurn(conversationId, {
      query,
      cityId: "london",
      ownerId: "11111111-1111-4111-8111-111111111111",
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const response = await POST(
      request("propose_plan", { conversation_id: conversationId, query }),
      { params: Promise.resolve({ toolName: "propose_plan" }) },
    );

    expect(response.status).toBe(200);
    const turn = await readPubPalToolTurn(conversationId);
    expect(turn?.toolsUsed).toEqual(["propose_plan"]);
    expect(turn?.cards.map((card) => card.venueId)).toEqual(["london-a"]);
    expect(warn).not.toHaveBeenCalledWith("pub-pal-tool.uncorrelated", expect.anything());
  });
});

describe("somewhere new over POST /api/pub-pal/tools/search_venues", () => {
  const OWNER = "22222222-2222-4222-8222-222222222222";
  const ask = "Find four pubs in Soho";

  beforeEach(async () => {
    limitState.limited = false;
    vi.stubEnv("ELEVENLABS_LLM_SHARED_SECRET", "test-llm-secret");
    vi.stubEnv("TYPESAFE_API_KEY", "");
    vi.stubGlobal("fetch", offlineFetch);
    // These cases run the real search over the real index.
    const actual = await vi.importActual<typeof import("@/lib/ask/tools")>("@/lib/ask/tools");
    vi.mocked(runAskTool).mockImplementation(actual.runAskTool);
    __seedMemoryOwnedProfile("newpubs", OWNER);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    __resetPubPalToolTurnStore();
    __resetDiary();
    __resetMemoryProfiles();
    __resetPubPalStore();
    __resetPalTasteCache();
    __resetMemorySavedPubs();
  });

  async function search(conversationId: string, onlyNew?: boolean, owner: string | null = OWNER, query = ask) {
    if (owner) await bindPubPalToolTurn(conversationId, owner, "london");
    const response = await POST(request("search_venues", { conversation_id: conversationId, query, ...(onlyNew ? { onlyNew } : {}) }), {
      params: Promise.resolve({ toolName: "search_venues" }),
    });
    expect(response.status).toBe(200);
    return (await response.json()).result as { cards: Array<{ venueId: string; title: string }>; answerHint: string };
  }

  it("says it does not know where the person has been with no history or no bound owner", async () => {
    expect((await search("conv_routenew05", true)).answerHint).toContain("I don't know where you've been yet.");
    const listForOwner = vi.spyOn(diaryStore(), "listForOwner");
    expect((await search("conv_routenew06", true, null)).answerHint).toContain("I don't know where you've been yet.");
    expect(listForOwner).not.toHaveBeenCalled();
  });
});
