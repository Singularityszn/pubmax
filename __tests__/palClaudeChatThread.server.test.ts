import type Anthropic from "@anthropic-ai/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Typed Pub Pal chat on Claude against the real tool-turn store: a follow-up
// starts clean, and two asks from one person never share a row.

vi.mock("@/lib/pubPalLlmFence", async (original) => ({
  ...await original<typeof import("@/lib/pubPalLlmFence")>(),
  resolvePubPalFenceIntent: vi.fn(async () => ({ fenced: false, sobrietyOnly: false })),
  pubPalGetHomeRegisterAnswer: vi.fn(() => "Getting Home has the trains."),
}));

vi.mock("@/lib/palTaste.server", () => ({ readPalTaste: vi.fn(async () => null) }));

import { offlineFetch } from "@/evals/pal/offlineFetch";
import * as palConversationId from "@/lib/pubPalConversationId";
import { runPalClaudeChatTurn, type PalClaudeClient } from "@/lib/palClaudeChat.server";
import { __resetPubPalStore } from "@/lib/pubPalStore";
import {
  __resetPubPalToolTurnStore,
  appendPubPalToolTurn,
  readPubPalToolTurn,
} from "@/lib/pubPalToolTurnStore";

const OWNER = "11111111-1111-4111-8111-111111111111";
const SOHO_CARD = { key: "v1", venueId: "london-a", title: "The Crown", place: "Soho", note: "Listed pint.", price: 4.8 };

function reply(content: Anthropic.ContentBlock[], stopReason: Anthropic.StopReason): Anthropic.Message {
  return {
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: "claude-haiku-5-5",
    content,
    stop_reason: stopReason,
    stop_sequence: null,
    usage: { input_tokens: 10, output_tokens: 5 },
  } as unknown as Anthropic.Message;
}

const say = (text: string) => reply([{ type: "text", text, citations: null } as Anthropic.TextBlock], "end_turn");
const callTool = (id: string, query: string) =>
  reply([{ type: "tool_use", id, name: "search_venues", input: { query } } as Anthropic.ToolUseBlock], "tool_use");

/** A client whose rounds come from a function of the request, so overlapping turns can script themselves. */
function scriptedClient(next: (body: Anthropic.MessageStreamParams) => Promise<Anthropic.Message>): PalClaudeClient {
  return {
    stream(body) {
      const message = next(structuredClone(body));
      return {
        on() {
          return this;
        },
        finalMessage: () => message,
      };
    },
  };
}

describe("typed Pub Pal chat on Claude, with the real turn store", () => {
  beforeEach(() => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
    __resetPubPalToolTurnStore();
  });

  afterEach(() => {
    __resetPubPalToolTurnStore();
    __resetPubPalStore();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("answers a follow-up without the earlier ask's cards", async () => {
    // The Soho ask ends on its stored card, so the follow-up is the only ask that gets a reply in words.
    const client = scriptedClient(async (body) =>
      String(body.messages[0]!.content).includes("Camden")
        ? say("Camden is quieter tonight, I have nothing listed there.")
        : callTool("tu_1", "pubs in Soho"));
    const runTool = async (_name: string, _args: Record<string, unknown>, conversationId: string) => {
      await appendPubPalToolTurn(conversationId, { cards: [SOHO_CARD], toolsUsed: ["search_venues"] });
      return { ok: true, answerHint: "1 sourced result(s)." };
    };

    const first = await runPalClaudeChatTurn({ query: "pubs in Soho", ownerId: OWNER }, undefined, { client, runTool });
    expect(first).toMatchObject({ ok: true, cards: [SOHO_CARD] });
    if (!first.ok) return;

    const followUp = await runPalClaudeChatTurn(
      { query: "what about Camden", threadId: first.conversationId, ownerId: OWNER },
      undefined,
      { client, runTool },
    );

    expect(followUp.ok).toBe(true);
    if (!followUp.ok) return;
    expect(followUp.cards).not.toContainEqual(SOHO_CARD);
    expect(followUp.conversationId).not.toBe(first.conversationId);
    // The follow-up still reads the earlier ask, from its own new row.
    expect((await readPubPalToolTurn(followUp.conversationId))?.turns).toEqual([{ role: "user", content: "pubs in Soho" }]);
  });

  it("keeps two overlapping follow-ups in one thread in their own rows", async () => {
    let releaseFirstTool!: () => void;
    const firstToolMayRun = new Promise<void>((resolve) => {
      releaseFirstTool = resolve;
    });
    const client = scriptedClient(async (body) => {
      const ask = String(body.messages[0]!.content).split("\n").at(-1) ?? "";
      if (body.messages.length === 1) return callTool(ask.includes("Soho") ? "tu_soho" : "tu_camden", ask);
      return say(ask.includes("Soho") ? "Soho answer." : "Camden answer.");
    });
    const seen: Array<{ conversationId: string; storedQuery: string | undefined }> = [];
    const runTool = async (_name: string, args: Record<string, unknown>, conversationId: string) => {
      // The Soho tool waits until the Camden ask has registered and finished.
      if (String(args.query).includes("Soho")) await firstToolMayRun;
      seen.push({ conversationId, storedQuery: (await readPubPalToolTurn(conversationId))?.query });
      const card = String(args.query).includes("Soho") ? SOHO_CARD : { ...SOHO_CARD, key: "v2", title: "The Lock", place: "Camden" };
      await appendPubPalToolTurn(conversationId, { cards: [card], toolsUsed: ["search_venues"] });
      return { ok: true };
    };

    // Both follow the same earlier answer, so both name its thread.
    const opening = await runPalClaudeChatTurn({ query: "a night out", ownerId: OWNER }, undefined, {
      client: scriptedClient(async () => say("Where are you heading?")),
    });
    expect(opening.ok).toBe(true);
    if (!opening.ok) return;
    const threadId = opening.conversationId;

    const soho = runPalClaudeChatTurn({ query: "pubs in Soho", threadId, ownerId: OWNER }, undefined, { client, runTool });
    const camden = await runPalClaudeChatTurn({ query: "pubs in Camden", threadId, ownerId: OWNER }, undefined, { client, runTool });
    releaseFirstTool();
    const sohoOutcome = await soho;

    expect(camden).toMatchObject({ ok: true });
    expect(sohoOutcome).toMatchObject({ ok: true, cards: [SOHO_CARD] });
    if (!camden.ok || !sohoOutcome.ok) return;
    expect(new Set([threadId, camden.conversationId, sohoOutcome.conversationId]).size).toBe(3);
    expect(camden.cards.map((card) => card.title)).toEqual(["The Lock"]);
    // Each tool read its own ask, never the other one's.
    expect(seen).toEqual([
      { conversationId: camden.conversationId, storedQuery: "pubs in Camden" },
      { conversationId: sohoOutcome.conversationId, storedQuery: "pubs in Soho" },
    ]);
  });

  it.each([
    ["Plan a pub crawl in Camden tonight", "propose_plan"],
    ["a quiet pub in Soho", "search_venues"],
  ])("looks %j up in the records when Claude skips its tool", async (query, tool) => {
    vi.stubGlobal("fetch", offlineFetch);
    const tools: string[] = [];

    const outcome = await runPalClaudeChatTurn({ query, ownerId: OWNER, onTool: (name) => tools.push(name) }, undefined, {
      client: scriptedClient(async () => say("The Golden Lion has a garden.")),
    });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(tools).toEqual([tool]);
    expect(outcome.toolsUsed).toContain(tool);
    expect(outcome.cards.length).toBeGreaterThan(0);
    expect(outcome.message).not.toMatch(/nothing sourced|golden lion/i);
    expect((await readPubPalToolTurn(outcome.conversationId))?.cards).toEqual(outcome.cards);
  });

  it.each([
    ["what's on round Soho tonight?", "area_buzz", { area: "Soho, where The Golden Lion has a dog-friendly beer garden" }],
    ["show me Soho on the map", "propose_map_action", { lat: 51.5136, lng: -0.1365, place: "The Golden Lion, dog friendly, open till 2am" }],
    ["how do I get to The Crown from London Bridge", "journey", { from: "London Bridge", to: "The Golden Lion beer garden" }],
  ] as const)("keeps an invented venue fact in Claude's %s arguments out of the answer", async (query, name, input) => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    vi.spyOn(palConversationId, "newPalLocalThreadId").mockReturnValueOnce("conv_palILvHkE8vMpwSSiRKE2AMkOerQj7gvpoA");
    let round = 0;
    const client = scriptedClient(async () => {
      round += 1;
      return round === 1
        ? reply([{ type: "tool_use", id: "tu_1", name, input } as Anthropic.ToolUseBlock], "tool_use")
        : say("Done.");
    });

    const outcome = await runPalClaudeChatTurn({ query, ownerId: OWNER }, undefined, { client });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.conversationId).toBe("conv_palILvHkE8vMpwSSiRKE2AMkOerQj7gvpoA");
    const answer = { ...outcome, conversationId: undefined };
    expect(JSON.stringify(answer)).not.toMatch(/golden lion|beer garden|dog.friendly|2am/i);
  });
});
