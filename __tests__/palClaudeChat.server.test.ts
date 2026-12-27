import type Anthropic from "@anthropic-ai/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { INVENTED_VENUE_REPLIES } from "./fixtures/palInventedVenueReplies";

// Typed Pub Pal chat on Claude (lib/palClaudeChat.server.ts). The SDK call is
// a fake passed through the dependencies object, so no test reaches a model.

const fenceMocks = vi.hoisted(() => ({
  resolvePubPalFenceIntent: vi.fn(async () => ({ fenced: false, sobrietyOnly: false })),
}));
const { capturePosthogAiGeneration } = vi.hoisted(() => ({ capturePosthogAiGeneration: vi.fn() }));

vi.mock("@/lib/posthog/posthogAiCapture", () => ({ capturePosthogAiGeneration }));

vi.mock("@/lib/pubPalLlmFence", async (original) => ({
  ...await original<typeof import("@/lib/pubPalLlmFence")>(),
  resolvePubPalFenceIntent: fenceMocks.resolvePubPalFenceIntent,
  pubPalGetHomeRegisterAnswer: vi.fn(() => "Getting Home has the trains."),
}));

const storedTurn = {
  query: "a quiet pub in Soho",
  cityId: "london" as const,
  turns: [],
  summary: "",
  expiresAt: Date.now() + 60_000,
  cards: [{ key: "v1", venueId: "london-a", title: "The Crown", place: "Soho", note: "Listed pint.", price: 4.8 }],
  proposals: [],
  hints: [],
  toolsUsed: ["search_venues"],
};

const storeMocks = vi.hoisted(() => ({
  registerPubPalToolTurn: vi.fn<(conversationId: string, input: unknown) => Promise<void>>(async () => {}),
  readOwnedPubPalToolTurn: vi.fn<(conversationId: string, ownerId: string) => Promise<unknown>>(async () => null),
  readPubPalToolTurn: vi.fn<(conversationId: string) => Promise<unknown>>(async () => null),
}));

vi.mock("@/lib/pubPalToolTurnStore", () => ({
  registerPubPalToolTurn: storeMocks.registerPubPalToolTurn,
  readOwnedPubPalToolTurn: storeMocks.readOwnedPubPalToolTurn,
  readPubPalToolTurn: storeMocks.readPubPalToolTurn,
  appendPubPalToolTurn: vi.fn(async () => {}),
}));

vi.mock("@/lib/palTaste.server", () => ({ readPalTaste: vi.fn(async () => null) }));

import {
  PAL_CLAUDE_DEFAULT_MODEL,
  runPalClaudeChatTurn,
  type PalClaudeClient,
} from "@/lib/palClaudeChat.server";
import { isPalLocalThreadId } from "@/lib/pubPalConversationId";
import { DEFAULT_PAL_DRAFT } from "@/lib/pubPal";
import { __resetPubPalStore, confirmPalMemoryResult, createPubPalResult } from "@/lib/pubPalStore";
import type { PubPalToolTurn } from "@/lib/pubPalToolTurnStore";

const OWNER = "11111111-1111-4111-8111-111111111111";

type Round = {
  content: Anthropic.ContentBlock[];
  stop_reason: Anthropic.StopReason;
  deltas?: string[];
  throws?: Error;
};

function text(value: string): Anthropic.TextBlock {
  return { type: "text", text: value, citations: null } as Anthropic.TextBlock;
}

function toolUse(id: string, name: string, input: Record<string, unknown>): Anthropic.ToolUseBlock {
  return { type: "tool_use", id, name, input } as Anthropic.ToolUseBlock;
}

function fakeClient(rounds: Round[]): { client: PalClaudeClient; bodies: Anthropic.MessageStreamParams[] } {
  const bodies: Anthropic.MessageStreamParams[] = [];
  const client: PalClaudeClient = {
    stream(body) {
      // A snapshot: the runner appends to the same messages array later.
      bodies.push(structuredClone(body));
      const round = rounds.shift();
      const listeners: Array<(delta: string) => void> = [];
      return {
        on(_event: "text", listener: (delta: string) => void) {
          listeners.push(listener);
          return this;
        },
        async finalMessage() {
          if (!round) throw new Error("no scripted round left");
          for (const delta of round.deltas ?? []) for (const listener of listeners) listener(delta);
          if (round.throws) throw round.throws;
          return {
            id: "msg_test",
            type: "message",
            role: "assistant",
            model: PAL_CLAUDE_DEFAULT_MODEL,
            content: round.content,
            stop_reason: round.stop_reason,
            stop_sequence: null,
            usage: { input_tokens: 10, output_tokens: 5 },
          } as unknown as Anthropic.Message;
        },
      };
    },
  };
  return { client, bodies };
}

describe("runPalClaudeChatTurn", () => {
  beforeEach(() => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
    vi.stubEnv("PUB_PAL_CLAUDE_MODEL", undefined);
    capturePosthogAiGeneration.mockClear();
    fenceMocks.resolvePubPalFenceIntent.mockReset().mockResolvedValue({ fenced: false, sobrietyOnly: false });
    storeMocks.registerPubPalToolTurn.mockReset().mockResolvedValue(undefined);
    storeMocks.readOwnedPubPalToolTurn.mockReset().mockResolvedValue(null);
    storeMocks.readPubPalToolTurn.mockReset().mockResolvedValue(storedTurn);
  });

  afterEach(() => {
    __resetPubPalStore();
    vi.unstubAllEnvs();
  });

  it("answers with the cards a tool stored, in its own thread, without asking the model again", async () => {
    const { client, bodies } = fakeClient([
      {
        content: [toolUse("tu_1", "search_venues", { query: "quiet pub in Soho", limit: 2 })],
        stop_reason: "tool_use",
      },
      { content: [text("The Crown is your quiet one.")], stop_reason: "end_turn" },
    ]);
    const runTool = vi.fn(async () => ({ ok: true, answerHint: "1 sourced result(s).", cards: storedTurn.cards }));

    const outcome = await runPalClaudeChatTurn({ query: "a quiet pub in Soho", ownerId: OWNER }, undefined, { client, runTool });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(isPalLocalThreadId(outcome.conversationId)).toBe(true);
    expect(storeMocks.registerPubPalToolTurn).toHaveBeenCalledWith(
      outcome.conversationId,
      expect.objectContaining({ query: "a quiet pub in Soho", ownerId: OWNER }),
    );
    expect(runTool).toHaveBeenCalledWith("search_venues", { query: "quiet pub in Soho", limit: 2 }, outcome.conversationId);
    expect(outcome.cards).toEqual(storedTurn.cards);
    expect(outcome.toolsUsed).toEqual(["search_venues"]);
    // The answer is the stored row, so the model's reply is never asked for.
    expect(bodies).toHaveLength(1);
    expect(capturePosthogAiGeneration).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["the tools left nothing in the row", "a quiet pub in Soho", ["search_venues"], "", { cards: [], toolsUsed: [] }],
    ["a tool said it could not answer", "a quiet pub in Soho", ["search_venues"], "search_venues", {}],
    ["the ask may join a second request", "find me a pub in Soho, I like stout", ["search_venues"], "", {}],
    ["the records router reads the ask as another tool's", "a pub in Soho to watch the football tonight", ["search_venues"], "", {}],
    ["the ask's own tool could not answer before another did", "a pub in Soho to watch the football tonight", ["whats_on", "search_venues"], "whats_on", {}],
  ])("sends every result back in one message and asks the model again when %s", async (_label, query, tools, failing, stored) => {
    storeMocks.readPubPalToolTurn.mockResolvedValue({ ...storedTurn, query, ...stored });
    const { client, bodies } = fakeClient([
      ...tools.map((name, round) => ({ content: [toolUse(`tu_${round + 1}`, name, { query })], stop_reason: "tool_use" as const })),
      { content: [text("The Crown is your quiet one.")], stop_reason: "end_turn" },
    ]);

    const outcome = await runPalClaudeChatTurn({ query, ownerId: OWNER }, undefined, {
      client,
      runTool: async (name) => ({ ok: name !== failing }),
    });

    expect(outcome.ok).toBe(true);
    expect(bodies).toHaveLength(tools.length + 1);
    const second = bodies[1]!.messages;
    expect(second.map((message) => message.role)).toEqual(["user", "assistant", "user"]);
    expect(second[2]!.content).toEqual([
      expect.objectContaining({ type: "tool_result", tool_use_id: "tu_1" }),
    ]);
  });

  it("returns the stored venue cards and plan proposal after Claude proposes a Soho crawl", async () => {
    const query = "A pub crawl in Soho for three, not pricey";
    const planTurn: PubPalToolTurn = {
      ...storedTurn,
      query,
      cards: [
        ...storedTurn.cards,
        { key: "v2", venueId: "london-b", title: "The Bell", place: "Soho", note: "Listed pint.", price: 5 },
      ],
      proposals: [{
        id: "plan-soho",
        kind: "draft_plan",
        label: "Open in Plan",
        query,
        stopIds: ["london-a", "london-b"],
        stopNames: ["The Crown", "The Bell"],
      }],
      toolsUsed: ["propose_plan"],
    };
    storeMocks.readPubPalToolTurn.mockResolvedValue({ ...storedTurn, cards: [], proposals: [], toolsUsed: [] });
    const { client } = fakeClient([
      { content: [toolUse("tu_plan", "propose_plan", { query })], stop_reason: "tool_use" },
      { content: [text("Here is a Soho crawl with listed pints.")], stop_reason: "end_turn" },
    ]);
    const runTool = vi.fn(async () => {
      storeMocks.readPubPalToolTurn.mockResolvedValue(planTurn);
      return { ok: true, answerHint: "Two sourced stops." };
    });

    const outcome = await runPalClaudeChatTurn({ query, ownerId: OWNER }, undefined, { client, runTool });

    expect(outcome).toMatchObject({
      ok: true,
      cards: planTurn.cards,
      proposals: planTurn.proposals,
      toolsUsed: ["propose_plan"],
    });
    if (!outcome.ok) return;
    expect(runTool.mock.calls).toEqual([["propose_plan", { query }, outcome.conversationId]]);
  });

  it.each([
    ["Plan a pub crawl for my birthday, six of us", [/which area/i, /what time/i], [/what kind of night/i]],
    ["Plan a pub crawl in Soho for my birthday", [/what time/i], [/which area/i]],
    ["Plan a pub crawl for Friday night", [/which area/i], [/what time/i]],
    ["How do I change my password?", [/password/i], [/area, a mood or a budget/i]],
    ["find me a pub", [/area, a mood or a budget/i], []],
    ["thanks", [/welcome/i], [/what kind of night/i]],
  ])("asks only for what %j leaves out when Claude runs no tool", async (query, asked, notAsked) => {
    storeMocks.readPubPalToolTurn.mockResolvedValue({ ...storedTurn, query, cards: [], proposals: [], hints: [], toolsUsed: [] });
    const { client } = fakeClient([{ content: [text("The Golden Lion is perfect.")], stop_reason: "end_turn" }]);

    const outcome = await runPalClaudeChatTurn({ query, ownerId: OWNER }, undefined, { client });

    expect(outcome).toMatchObject({ ok: true, cards: [], proposals: [], toolsUsed: [] });
    if (!outcome.ok) return;
    for (const pattern of asked) expect(outcome.message).toMatch(pattern);
    for (const pattern of notAsked) expect(outcome.message).not.toMatch(pattern);
    expect(outcome.message).not.toContain("Golden Lion");
  });

  it("answers a past-spend question from the owner's confirmed report", async () => {
    expect((await createPubPalResult(OWNER, { ...DEFAULT_PAL_DRAFT, name: "Morrow" })).ok).toBe(true);
    const report = "On 19 October 2026 I spent £26.80 at Golden Lion.";
    expect((await confirmPalMemoryResult(OWNER, { kind: "night_outcome", value: report })).ok).toBe(true);
    const query = "What did I spend last time?";
    storeMocks.readPubPalToolTurn.mockResolvedValue({ ...storedTurn, query, cards: [], proposals: [], hints: [], toolsUsed: [] });
    const { client } = fakeClient([{ content: [text("You spent £99.")], stop_reason: "end_turn" }]);

    const outcome = await runPalClaudeChatTurn({ query, ownerId: OWNER }, undefined, { client });

    expect(outcome.ok && outcome.message).toContain(report);
    expect(outcome.ok && outcome.message).not.toContain("£99");
  });

  describe.each([["no tool evidence", false], ["tool evidence", true]] as const)("with %s", (_label, withTool) => {
    // With a tool, the ask holds a second request, so the model is asked for the reply under test.
    const query = withTool ? "a quiet pub in Soho, then one in Camden" : "a quiet pub in Soho";
    async function turnWithReply(reply: string) {
      const { client, bodies } = fakeClient([
        ...(withTool ? [{ content: [toolUse("tu_1", "search_venues", { query: "quiet pub in Soho" })], stop_reason: "tool_use" as const }] : []),
        { content: [text(reply)], stop_reason: "end_turn", deltas: [`${reply} `, "Enjoy it. "] },
      ]);
      const outcome = await runPalClaudeChatTurn(
        { query, ownerId: OWNER },
        undefined,
        { client, runTool: async () => ({ ok: true, cards: storedTurn.cards }) },
      );
      expect(bodies).toHaveLength(withTool ? 2 : 1);
      return outcome;
    }

    it.each(INVENTED_VENUE_REPLIES)("keeps %j out of the answer", async (reply) => {
      if (!withTool) storeMocks.readPubPalToolTurn.mockResolvedValue({ ...storedTurn, cards: [], hints: [], toolsUsed: [] });
      const control = await turnWithReply("Okay.");
      const outcome = await turnWithReply(reply);

      expect(control.ok && control.message).toBeTruthy();
      expect(outcome).toMatchObject({
        ok: true,
        message: control.ok ? control.message : null,
        cards: control.ok ? control.cards : null,
      });
    });
  });

  it("starts no tool when the caller leaves while the model is still answering", async () => {
    const caller = new AbortController();
    const client: PalClaudeClient = {
      stream() {
        return {
          on() {
            return this;
          },
          async finalMessage() {
            // The caller leaves after the model has decided on a tool, before it runs.
            caller.abort();
            return {
              id: "msg_test",
              type: "message",
              role: "assistant",
              model: PAL_CLAUDE_DEFAULT_MODEL,
              content: [toolUse("tu_1", "journey", { query: "to Soho" })],
              stop_reason: "tool_use",
              stop_sequence: null,
              usage: { input_tokens: 10, output_tokens: 5 },
            } as unknown as Anthropic.Message;
          },
        };
      },
    };
    // Were it started, this tool would fail after the turn had already ended.
    const runTool = vi.fn(
      () => new Promise<Record<string, unknown>>((_, reject) => setTimeout(() => reject(new Error("CityMCP down")), 50)),
    );
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      const outcome = await runPalClaudeChatTurn(
        { query: "how do I get to Soho", ownerId: OWNER, signal: caller.signal },
        undefined,
        { client, runTool },
      );
      await new Promise((resolve) => setTimeout(resolve, 150));

      expect(outcome).toEqual({ ok: false, code: "TIMEOUT" });
      expect(runTool).not.toHaveBeenCalled();
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("leaves no unhandled rejection when a tool fails after its caller left", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      const { client } = fakeClient([
        { content: [toolUse("tu_1", "journey", { query: "to Soho" })], stop_reason: "tool_use" },
      ]);
      const caller = new AbortController();
      let toolStarted!: () => void;
      const started = new Promise<void>((resolve) => {
        toolStarted = resolve;
      });
      const turn = runPalClaudeChatTurn({ query: "how do I get to Soho", ownerId: OWNER, signal: caller.signal }, undefined, {
        client,
        runTool: () => {
          toolStarted();
          return new Promise((_, reject) => setTimeout(() => reject(new Error("CityMCP down")), 50));
        },
      });
      await started;
      caller.abort();

      expect(await turn).toEqual({ ok: false, code: "TIMEOUT" });
      // Past the tool's late failure.
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("tells the model a failed tool failed, and still answers", async () => {
    const { client, bodies } = fakeClient([
      { content: [toolUse("tu_1", "journey", { query: "to Soho" })], stop_reason: "tool_use" },
      { content: [text("I could not check the journey just now.")], stop_reason: "end_turn" },
    ]);

    const outcome = await runPalClaudeChatTurn({ query: "how do I get to Soho", ownerId: OWNER }, undefined, {
      client,
      runTool: async () => {
        throw new Error("CityMCP down");
      },
    });

    expect(outcome).toMatchObject({ ok: true });
    expect(bodies[1]!.messages[2]!.content).toEqual([
      expect.objectContaining({ type: "tool_result", tool_use_id: "tu_1", is_error: true }),
    ]);
  });

  it("asks no model when the safety fence answers", async () => {
    fenceMocks.resolvePubPalFenceIntent.mockResolvedValue({ fenced: true, sobrietyOnly: false });
    const { client, bodies } = fakeClient([]);

    const outcome = await runPalClaudeChatTurn({ query: "am I ok to drive home", ownerId: OWNER }, undefined, { client });

    expect(outcome).toMatchObject({ ok: true, message: "Getting Home has the trains." });
    expect(bodies).toHaveLength(0);
  });

  it("fails closed on a refusal, a provider error, or a loop that never replies", async () => {
    const refusal = fakeClient([{ content: [], stop_reason: "refusal" }]);
    expect(await runPalClaudeChatTurn({ query: "a pub", ownerId: OWNER }, undefined, { client: refusal.client }))
      .toEqual({ ok: false, code: "PROVIDER_UNAVAILABLE" });

    const broken = fakeClient([{ content: [], stop_reason: "end_turn", throws: new Error("529 overloaded") }]);
    expect(await runPalClaudeChatTurn({ query: "a pub", ownerId: OWNER }, undefined, { client: broken.client }))
      .toEqual({ ok: false, code: "PROVIDER_UNAVAILABLE" });

    // A loop that never replies leaves nothing in the row to answer from.
    storeMocks.readPubPalToolTurn.mockResolvedValue({ ...storedTurn, cards: [], toolsUsed: [] });
    const looping = fakeClient(
      Array.from({ length: 4 }, (_, index) => ({
        content: [toolUse(`tu_${index}`, "whats_on", { query: "quiz" })],
        stop_reason: "tool_use" as const,
      })),
    );
    expect(
      await runPalClaudeChatTurn({ query: "a quiz", ownerId: OWNER }, undefined, {
        client: looping.client,
        runTool: async () => ({ ok: true }),
      }),
    ).toEqual({ ok: false, code: "PROVIDER_UNAVAILABLE" });
    expect(looping.bodies).toHaveLength(4);
  });
});
