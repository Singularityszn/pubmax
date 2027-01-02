import { offlineFetch } from "@/evals/pal/offlineFetch";
import { QUALIFIED_PRICE_REQUEST_SAMPLE } from "./fixtures/askPriceSubjects";
import { INVENTED_VENUE_REPLIES } from "./fixtures/palInventedVenueReplies";
import { settlePalRecordsLookups } from "./helpers/palRecordsLookups";
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

const PAL_GREETING = "Hello, I'm your Pub Pal. What kind of night are you planning?";
const SOURCED_ANSWER = "I have a pick on the map.";
const CHECKING_LINE = "Let me check prices near Soho.";
// The provider's real shape: `signed_url` alone, the conversation id inside its query.
const SIGNED_URL =
  "wss://api.elevenlabs.io/v1/convai/conversation?agent_id=agent-id&conversation_signature=sig&conversation_id=conv_regression01";

type ScriptedEvent = { afterMs: number; event: Record<string, unknown>; socketEvent?: "close" };

function agentResponse(text: string): Record<string, unknown> {
  return { type: "agent_response", agent_response_event: { agent_response: text } };
}

function toolRequest(id: string): Record<string, unknown> {
  return {
    type: "agent_tool_request",
    agent_tool_request: { tool_name: "search_venues", tool_call_id: id, tool_type: "webhook" },
  };
}

function toolResponse(id: string): Record<string, unknown> {
  return {
    type: "agent_tool_response",
    agent_tool_response: { tool_name: "search_venues", tool_call_id: id, is_error: false },
  };
}

function responsePart(
  type: "start" | "delta" | "stop",
  text = "",
  responseId = "resp_1",
): Record<string, unknown> {
  return {
    type: "agent_chat_response_part",
    text_response_part: { type, text, event_id: 1, response_id: responseId },
  };
}

function responseComplete(): Record<string, unknown> {
  return { type: "agent_response_complete", agent_response_complete_event: { event_id: 1 } };
}

const wsState = vi.hoisted(() => ({
  socketsOpened: 0,
  lastInitPayload: null as unknown,
  userMessageText: null as string | null,
  userMessageCount: 0,
  repeatMetadata: false,
  /** What the agent sends after the user message. Null sends the answer and the turn end. */
  replyScript: null as ScriptedEvent[] | null,
  /** False until the mock sends a tool response, as the webhook fills the store first. */
  storeFilled: true,
  /** Client tool results the server sent back to the agent. */
  toolResults: [] as Array<{ tool_call_id?: string; result?: string; is_error?: boolean }>,
}));

class MockElevenLabsWebSocket {
  static OPEN = 1;
  private listeners: Record<string, Array<(event: unknown) => void>> = {};

  constructor(url: string) {
    void url;
    wsState.socketsOpened += 1;
    queueMicrotask(() => {
      this.emit("open", {});
      this.emit("message", {
        data: JSON.stringify({
          type: "agent_chat_response_part",
          text_response_part: { type: "delta", text: PAL_GREETING, event_id: 0, response_id: "greeting" },
        }),
      });
      this.emit("message", {
        data: JSON.stringify({
          type: "agent_response",
          agent_response_event: { agent_response: PAL_GREETING },
        }),
      });
      this.emit("message", {
        data: JSON.stringify({
          type: "conversation_initiation_metadata",
          conversation_initiation_metadata_event: { conversation_id: "conv_regression01" },
        }),
      });
      if (wsState.repeatMetadata) {
        this.emit("message", {
          data: JSON.stringify({
            type: "conversation_initiation_metadata",
            conversation_initiation_metadata_event: { conversation_id: "conv_regression01" },
          }),
        });
      }
    });
  }

  addEventListener(type: string, listener: (event: unknown) => void): void {
    (this.listeners[type] ??= []).push(listener);
  }

  send(raw: string): void {
    const payload = JSON.parse(raw) as { type?: string; text?: string };
    if (payload.type === "conversation_initiation_client_data") {
      wsState.lastInitPayload = payload;
      return;
    }
    if (payload.type === "client_tool_result") {
      wsState.toolResults.push(payload as (typeof wsState.toolResults)[number]);
      return;
    }
    if (payload.type === "user_message") {
      wsState.userMessageCount += 1;
      wsState.userMessageText = payload.text ?? null;
      if (wsState.replyScript) {
        let at = 0;
        for (const step of wsState.replyScript) {
          at += step.afterMs;
          setTimeout(() => this.emit(step.socketEvent ?? "message", { data: JSON.stringify(step.event) }), at);
        }
        return;
      }
      queueMicrotask(() => {
        this.emit("message", { data: JSON.stringify(agentResponse(SOURCED_ANSWER)) });
        this.emit("message", { data: JSON.stringify(responseComplete()) });
      });
    }
  }

  close(): void {
    // noop
  }

  private emit(type: string, event: unknown): void {
    if (type === "message" && String((event as { data?: unknown }).data).includes('"agent_tool_response"')) {
      wsState.storeFilled = true;
    }
    for (const listener of this.listeners[type] ?? []) listener(event);
  }
}

const fenceMocks = vi.hoisted(() => ({
  resolvePubPalFenceIntent: vi.fn<
    (message: string, turns: Array<{ role: "user" | "assistant"; content: string }>) => Promise<{
      fenced: boolean;
      sobrietyOnly: boolean;
    }>
  >(async () => ({ fenced: false, sobrietyOnly: false })),
}));

vi.mock("@/lib/pubPalLlmFence", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/pubPalLlmFence")>(),
  resolvePubPalFenceIntent: fenceMocks.resolvePubPalFenceIntent,
  pubPalGetHomeRegisterAnswer: vi.fn(() => "Getting Home has the trains."),
}));

const NOTHING_CONFIRMED = "I have not confirmed anything for you to remember about me.";

const toolTurnPayload = {
    query: "Which quiet pubs near Soho have a beer garden?",
    cityId: "london" as const,
    turns: [],
    summary: "",
    expiresAt: Date.now() + 60_000,
    cards: [
      {
        key: "v1",
        venueId: "london-a",
        title: "The Crown",
        place: "Soho",
        note: "Pint.",
        price: 4.8,
      },
    ],
    proposals: [],
    hints: [],
    toolsUsed: ["search_venues"],
  };

const storeMocks = vi.hoisted(() => ({
  registerPubPalToolTurn: vi.fn<(conversationId: string, input: unknown) => Promise<void>>(
    async () => {},
  ),
  readOwnedPubPalToolTurn: vi.fn<(conversationId: string, ownerId: string) => Promise<unknown>>(
    async () => null,
  ),
}));

vi.mock("@/lib/pubPalToolTurnStore", () => ({
  registerPubPalToolTurn: storeMocks.registerPubPalToolTurn,
  readPubPalToolTurn: vi.fn(async () => wsState.storeFilled ? toolTurnPayload : {
    ...toolTurnPayload,
    query: (storeMocks.registerPubPalToolTurn.mock.calls.at(-1)?.[1] as { query?: string } | undefined)?.query ?? toolTurnPayload.query,
    cards: [],
    toolsUsed: [],
  }),
  readOwnedPubPalToolTurn: storeMocks.readOwnedPubPalToolTurn,
  appendPubPalToolTurn: vi.fn(async () => {}),
}));

const tasteMocks = vi.hoisted(() => ({
  readPalTaste: vi.fn<(ownerId: string) => Promise<unknown>>(async () => null),
  palOnlyNewScope: vi.fn<(ownerId: string | null) => Promise<{ exclude?: ReadonlySet<string>; hint: string }>>(
    async () => ({ hint: "I don't know where you've been yet." }),
  ),
}));

vi.mock("@/lib/palTaste.server", () => ({ readPalTaste: tasteMocks.readPalTaste, palOnlyNewScope: tasteMocks.palOnlyNewScope, palTasteFitForAsk: async () => null }));

vi.mock("@/lib/ask/runAsk", async (importOriginal) => (await import("./helpers/palRecordsLookups")).trackPalRecordsLookups(await importOriginal<typeof import("@/lib/ask/runAsk")>()));

import { VIBE_CHIPS } from "@/lib/vibeChips";
import { runPalElevenLabsChatTurn } from "@/lib/palElevenLabsChat.server";
import { pubPalGetHomeRegisterAnswer } from "@/lib/pubPalLlmFence";
import { readPubPalToolTurn } from "@/lib/pubPalToolTurnStore";
import { DEFAULT_PAL_DRAFT } from "@/lib/pubPal";
import { __resetPubPalStore, confirmPalMemoryResult, createPubPalResult } from "@/lib/pubPalStore";

// The socket and tool store answer in memory. Drive their events and the
// real reply-settling timer in order, without waiting on the host clock.
async function runScriptedTurn(input: Parameters<typeof runPalElevenLabsChatTurn>[0]) {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  try {
    const pending = runPalElevenLabsChatTurn(input);
    await vi.runAllTimersAsync();
    return await pending;
  } finally {
    vi.useRealTimers();
  }
}

describe("runPalElevenLabsChatTurn", () => {
  // The first read of the records is slow on a busy machine. It happens here, outside
  // any turn, so that no turn spends its reply deadline on it.
  beforeAll(async () => {
    const { runAsk } = await import("@/lib/ask/runAsk");
    await runAsk({ query: "Cheap pints near Soho", cityId: "london", skipModel: true });
  });

  beforeEach(() => {
    vi.mocked(pubPalGetHomeRegisterAnswer).mockReset().mockReturnValue("Getting Home has the trains.");
    wsState.socketsOpened = 0;
    wsState.lastInitPayload = null;
    wsState.userMessageText = null;
    wsState.userMessageCount = 0;
    wsState.repeatMetadata = false;
    wsState.replyScript = null;
    wsState.toolResults = [];
    wsState.storeFilled = true;
    vi.stubEnv("ELEVENLABS_API_KEY", "test-key");
    vi.stubEnv("ELEVENLABS_PUB_PAL_AGENT_ID", "agent-id");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({ signed_url: SIGNED_URL }),
      ),
    );
    vi.stubGlobal("WebSocket", MockElevenLabsWebSocket);
    storeMocks.registerPubPalToolTurn.mockClear();
    storeMocks.readOwnedPubPalToolTurn.mockReset();
    storeMocks.readOwnedPubPalToolTurn.mockResolvedValue(null);
    fenceMocks.resolvePubPalFenceIntent.mockReset();
    fenceMocks.resolvePubPalFenceIntent.mockResolvedValue({ fenced: false, sobrietyOnly: false });
    tasteMocks.readPalTaste.mockReset();
    tasteMocks.readPalTaste.mockResolvedValue(null);
  });

  afterEach(async () => {
    await settlePalRecordsLookups();
    __resetPubPalStore();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it.each([
    "Cheap pints near Soho",
    "Cheapest decent pint for a quick one after work",
    "Find me three pubs near Soho with pint prices. Show the source dates and the map.",
  ])("answers local pint discovery when the provider is unavailable: %s", async (query) => {
    vi.stubEnv("TYPESAFE_API_KEY", "unused-test-key");
    const deniedFetch = vi.fn(offlineFetch);
    vi.stubGlobal("fetch", deniedFetch);
    const outcome = await runPalElevenLabsChatTurn({ query, ownerId: "11111111-1111-4111-8111-111111111111" });
    expect(outcome).toMatchObject({ ok: true, toolsUsed: [query.startsWith("Cheap pints") ? "cheapest_pint_near" : "search_venues"] });
    if (!outcome.ok) return;
    expect(outcome.cards.length).toBe(query.startsWith("Find") ? 3 : 4);
    expect(outcome.cards.every((card) => typeof card.price === "number" && card.price > 0)).toBe(true);
    expect(outcome.cards.every((card) => Boolean(card.provenance?.label?.trim()))).toBe(true);
    expect(outcome.proposals.length).toBeGreaterThan(0);
    expect(wsState.socketsOpened).toBe(0);
    expect(deniedFetch).not.toHaveBeenCalled();
    expect(tasteMocks.readPalTaste).not.toHaveBeenCalled();
    expect(storeMocks.registerPubPalToolTurn).toHaveBeenCalledWith(outcome.conversationId, expect.objectContaining({ query, ownerId: "11111111-1111-4111-8111-111111111111", cards: outcome.cards }));
  });

  it("keeps the owned area and budget for a local follow-up", async () => {
    storeMocks.readOwnedPubPalToolTurn.mockResolvedValue({ ...toolTurnPayload, query: "Find me four pubs in Soho and show them on the map.", turns: [], summary: "" });
    const query = "Same area, but under £6.50 a pint.";
    const outcome = await runPalElevenLabsChatTurn({ query, ownerId: "11111111-1111-4111-8111-111111111111", threadId: "conv_ownedfollow1",
      fenceTurns: [{ role: "user", content: "Find pubs in Camden" }],
    });
    expect(outcome.ok).toBe(true);
    expect(storeMocks.registerPubPalToolTurn).toHaveBeenCalledWith("conv_ownedfollow1", expect.objectContaining({ query, turns: [{ role: "user", content: "Find me four pubs in Soho and show them on the map." }] }));
    if (outcome.ok) {
      expect(outcome.cards.length).toBeGreaterThan(0);
      expect(outcome.cards.every((card) => typeof card.price === "number" && card.price <= 6.5)).toBe(true);
      expect(outcome.cards.some((card) => card.venueId === "venue-e1srzr")).toBe(true);
    }
    expect(wsState.socketsOpened).toBe(0);
    expect(wsState.userMessageText).toBeNull();
  });

  it("leaves the owner's visits out of a typed somewhere-new answer from the records, and says why when it cannot", async () => {
    const owner = "11111111-1111-4111-8111-111111111111";
    const ask = "Find four pubs in Soho with pints under £6";
    const before = await runPalElevenLabsChatTurn({ query: ask, ownerId: owner });
    expect(tasteMocks.palOnlyNewScope).not.toHaveBeenCalled();
    const visited = before.ok ? before.cards.map((card) => card.venueId).slice(0, 2) : [];
    expect(visited).toHaveLength(2);
    tasteMocks.palOnlyNewScope.mockResolvedValueOnce({ exclude: new Set(visited), hint: "" });

    const fresh = await runPalElevenLabsChatTurn({ query: `${ask}, somewhere new`, ownerId: owner });

    expect(tasteMocks.palOnlyNewScope).toHaveBeenCalledWith(owner);
    expect(fresh.ok && fresh.cards.some((card) => visited.includes(card.venueId))).toBe(false);
    expect(wsState.socketsOpened).toBe(0);
    const off = await runPalElevenLabsChatTurn({ query: `${ask}, surprise me`, ownerId: owner });
    expect(off.ok && off.message.startsWith("I don't know where you've been yet.")).toBe(true);
  });

  it("review regression: returns independent transit with the unsupported price answer", async () => {
    vi.stubGlobal("fetch", offlineFetch);
    const outcome = await runPalElevenLabsChatTurn({ query: "Any tube delays and how much is a burger in Camden?", ownerId: "11111111-1111-4111-8111-111111111111" });
    expect(outcome).toMatchObject({ ok: true, toolsUsed: ["city_status"], cards: [], proposals: [] });
    if (outcome.ok) {
      expect(outcome.message).toMatch(/meal prices/i);
      expect(outcome.message).toMatch(/transit|city status|tube|weather/i);
    }
    expect(wsState.socketsOpened).toBe(0);
  });

  it("checks named soft drinks against menus without starting a provider session", async () => {
    const outcome = await runPalElevenLabsChatTurn({
      query: "Cheapest Coke in Camden", ownerId: "11111111-1111-4111-8111-111111111111",
    });
    expect(outcome).toMatchObject({ ok: true, toolsUsed: ["venue_drinks"], proposals: [] });
    expect(wsState.socketsOpened).toBe(0);
  });

  it.each(["Cheapest wine in Soho", "Cheapest Guinness in Soho", "Cheapest pint in Leeds"])("answers %s from every pub we hold", async (query) => {
    const outcome = await runPalElevenLabsChatTurn({ query, ownerId: "11111111-1111-4111-8111-111111111111" });
    expect(outcome.ok && outcome.cards).toHaveLength(4);
    if (!outcome.ok) return;
    const prices = outcome.cards.map((card) => card.price ?? 0);
    expect(prices[0]).toBeGreaterThan(0);
    expect(prices).toEqual([...prices].sort((a, b) => a - b));
    expect(wsState.socketsOpened).toBe(0);
  });

  it.each(QUALIFIED_PRICE_REQUEST_SAMPLE)("fences the full qualified subject before configured startup: $query", async ({ query, wording }) => {
    const outcome = await runPalElevenLabsChatTurn({ query, ownerId: "11111111-1111-4111-8111-111111111111" });
    expect(outcome).toMatchObject({ ok: true, message: expect.stringMatching(wording), cards: [], proposals: [], toolsUsed: [] });
    expect(wsState.socketsOpened).toBe(0);
    expect(fetch).not.toHaveBeenCalled();
    expect(storeMocks.registerPubPalToolTurn).not.toHaveBeenCalled();
  });

  it.each([
    ["Cheapest vegan food in Camden", "I can find pubs with food, but can't compare meal prices or check dietary options yet."],
    ["Cheapest vegan curry in Camden", "I can only compare pint prices across pubs. Ask about pints, or name a pub to check its drinks."],
    ["Cheapest pub lunch in Camden", "I can find pubs with food, but can't compare meal prices or check dietary options yet."],
    ["How much is a pint and food at The Lamb?", "I can find pubs with food, but can't compare meal prices or check dietary options yet."],
    ["Costs for burgers in Camden", "I can find pubs with food, but can't compare meal prices or check dietary options yet."],
  ])("refuses configured %s before starting a provider session", async (query, message) => {
    wsState.storeFilled = false;
    wsState.replyScript = [
      { afterMs: 0, event: agentResponse("The cheapest option in Camden costs £3.40.") },
      { afterMs: 0, event: responseComplete() },
    ];

    const outcome = await runPalElevenLabsChatTurn({
      query,
      ownerId: "11111111-1111-4111-8111-111111111111",
    });

    expect(outcome).toEqual({
      ok: true,
      message,
      cards: [],
      proposals: [],
      conversationId: "",
      toolsUsed: [],
    });
    expect(fetch).not.toHaveBeenCalled();
    expect(wsState.socketsOpened).toBe(0);
    expect(storeMocks.registerPubPalToolTurn).not.toHaveBeenCalled();
    expect(wsState.userMessageText).toBeNull();
  });

  it.each([
    ...VIBE_CHIPS.filter((chip) => chip.ask !== "Cheapest decent pint for a quick one after work").map((chip) => chip.ask),
    "somewhere cheap and quiet", "Somewhere cheap in Soho",
  ])("accepts the original supported question at configured startup: %s", async (query) => {
    wsState.storeFilled = false;
    wsState.replyScript = [
      { afterMs: 0, event: agentResponse(SOURCED_ANSWER) },
      { afterMs: 0, event: responseComplete() },
    ];
    const outcome = await runScriptedTurn({
      query, ownerId: "11111111-1111-4111-8111-111111111111",
    });
    expect(outcome.ok).toBe(true);
    expect(wsState.socketsOpened).toBe(1);
    expect(wsState.userMessageText).toContain(query);
    expect(storeMocks.registerPubPalToolTurn).toHaveBeenCalledWith(
      "conv_regression01", expect.objectContaining({ query }),
    );
  });

  it("keeps the sobriety fence before configured price coverage", async () => {
    fenceMocks.resolvePubPalFenceIntent.mockResolvedValue({ fenced: true, sobrietyOnly: false });

    const outcome = await runPalElevenLabsChatTurn({
      query: "Cheapest vegan food in Camden before I drive home",
      ownerId: "11111111-1111-4111-8111-111111111111",
    });

    expect(outcome).toMatchObject({
      ok: true,
      message: "Getting Home has the trains.",
      cards: [],
      toolsUsed: [],
      conversationId: "",
    });
    expect(fetch).not.toHaveBeenCalled();
    expect(wsState.socketsOpened).toBe(0);
  });

  it("asks for the ambiguous Coke pub identity before provider startup", async () => {
    wsState.storeFilled = false;
    wsState.replyScript = [
      { afterMs: 0, event: agentResponse("Coke at The Eagle costs £6.25.") },
      { afterMs: 0, event: responseComplete() },
    ];

    const outcome = await runPalElevenLabsChatTurn({
      query: "Price of Coke at The Eagle",
      ownerId: "11111111-1111-4111-8111-111111111111",
    });

    expect(outcome).toMatchObject({
      ok: true,
      cards: [],
      proposals: [],
      conversationId: expect.stringMatching(/^conv_pal[A-Za-z0-9]{32}$/),
      toolsUsed: ["venue_drinks"],
    });
    expect(outcome.ok && outcome.message).toMatch(/Name a pub/i);
    expect(fetch).not.toHaveBeenCalled();
    expect(wsState.socketsOpened).toBe(0);
    // The clarifying answer keeps its thread, so naming the pub next continues it.
    expect(storeMocks.registerPubPalToolTurn).toHaveBeenCalledWith(
      outcome.ok ? outcome.conversationId : "",
      expect.objectContaining({ query: "Price of Coke at The Eagle" }),
    );
  });

  it("answers after the user's message, not with the configured first_message greeting", async () => {
    const query = "Which quiet pubs near Soho have a beer garden?";
    const outcome = await runPalElevenLabsChatTurn({
      query,
      ownerId: "11111111-1111-4111-8111-111111111111",
    });

    expect(outcome).toMatchObject({
      ok: true,
      conversationId: "conv_regression01",
    });
    expect(outcome.ok === true && outcome.message).not.toBe(PAL_GREETING);
    expect(wsState.userMessageText).toBe([NOTHING_CONFIRMED, `Current user message: ${query}`].join("\n"));
    expect(outcome.ok === true && outcome.cards.length).toBeGreaterThan(0);

    const init = wsState.lastInitPayload as {
      conversation_config_override?: { agent?: { first_message?: string; prompt?: unknown } };
    };
    expect(init?.conversation_config_override?.agent?.first_message).toBe("");
    expect(init?.conversation_config_override?.agent).not.toHaveProperty("prompt");
    expect(init).not.toHaveProperty("dynamic_variables");
    expect(JSON.stringify(init)).not.toContain(query);
  });

  it("carries the owner's own earlier asks from the stored thread into the user message", async () => {
    const ownerId = "11111111-1111-4111-8111-111111111111";
    storeMocks.readOwnedPubPalToolTurn.mockResolvedValue({
      ...toolTurnPayload,
      query: "quiet pubs in Soho",
      turns: [{ role: "user", content: "a pub for six" }],
    });

    const outcome = await runPalElevenLabsChatTurn({
      query: "what about somewhere cheaper there?",
      ownerId,
      threadId: "conv_previous01",
    });

    expect(outcome.ok).toBe(true);
    expect(storeMocks.readOwnedPubPalToolTurn).toHaveBeenCalledWith("conv_previous01", ownerId);
    expect(wsState.userMessageText).toBe(
      [
        NOTHING_CONFIRMED,
        "My earlier asks in this chat, oldest first:",
        "- a pub for six",
        "- quiet pubs in Soho",
        "Current user message: what about somewhere cheaper there?",
      ].join("\n"),
    );
    expect(storeMocks.registerPubPalToolTurn).toHaveBeenCalledWith(
      "conv_regression01",
      expect.objectContaining({
        query: "what about somewhere cheaper there?",
        ownerId,
        turns: [
          { role: "user", content: "a pub for six" },
          { role: "user", content: "quiet pubs in Soho" },
        ],
      }),
    );
    expect(JSON.stringify(wsState.lastInitPayload)).not.toContain("quiet pubs in Soho");
  });

  it("waits for the owned context safety check before requesting a signed URL", async () => {
    let releasePrior: (value: null) => void = () => {};
    storeMocks.readOwnedPubPalToolTurn.mockImplementation(
      () => new Promise((resolve) => { releasePrior = resolve; }),
    );

    const pending = runPalElevenLabsChatTurn({
      query: "quiet pubs",
      ownerId: "11111111-1111-4111-8111-111111111111",
      threadId: "conv_previous01",
    });
    await Promise.resolve();

    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
    releasePrior(null);
    expect((await pending).ok).toBe(true);
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
  });

  it("puts the owner's own confirmed memories ahead of the ask, and no one else's", async () => {
    __resetPubPalStore();
    const ownerId = "11111111-1111-4111-8111-111111111111";
    const strangerId = "22222222-2222-4222-8222-222222222222";
    for (const [id, value] of [[ownerId, "Cask ale, no lager"], [strangerId, "Stranger's rooftop bars"]] as const) {
      expect((await createPubPalResult(id, { ...DEFAULT_PAL_DRAFT, name: "Morrow" })).ok).toBe(true);
      expect((await confirmPalMemoryResult(id, { kind: "drink_preference", value })).ok).toBe(true);
    }

    const outcome = await runPalElevenLabsChatTurn({ query: "a pub in Soho tonight", ownerId });

    expect(outcome.ok).toBe(true);
    expect(wsState.userMessageText?.split("\n").slice(-2)).toEqual([
      "- Drinks: Cask ale, no lager",
      "Current user message: a pub in Soho tonight",
    ]);
    expect(wsState.userMessageText).not.toContain("Stranger's rooftop bars");
    expect(JSON.stringify(wsState.lastInitPayload)).not.toContain("Cask ale");
    __resetPubPalStore();
  });

  it("carries the owner's own taste read after the memories, never in the system prompt", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-10T12:00:00Z") });
    onTestFinished(() => { vi.useRealTimers(); });
    const ownerId = "11111111-1111-4111-8111-111111111111";
    tasteMocks.readPalTaste.mockResolvedValue({
      visits: 5,
      distinctPubs: 2,
      lastVisit: { name: "The Crown", on: "2026-10-09" },
      patches: ["Soho"],
      regulars: ["The Crown"],
      loved: [],
      notKeen: [],
      usuals: [],
      drinks: ["Guinness"],
      usualPintGbp: 5.8,
      vibes: [],
      style: "regular",
      favouriteNight: null,
      wishlist: [],
    });

    const outcome = await runPalElevenLabsChatTurn({ query: "somewhere for a pint", ownerId });

    expect(outcome.ok).toBe(true);
    expect(tasteMocks.readPalTaste).toHaveBeenCalledWith(ownerId);
    expect(wsState.userMessageText).toBe(
      [
        NOTHING_CONFIRMED,
        "What my own logs say about my taste. It is my history, never a fact about a pub or tonight's price:",
        "- I have logged 5 visits to 2 pubs, most recently The Crown on 9 Oct.",
        "- My usual areas: Soho.",
        "- Pubs I keep going back to: The Crown.",
        "- Drinks I logged a price for: Guinness. A logged price is not proof of what I drank.",
        "- I usually pay about £5.80 a pint. That is my habit, not a price at any pub.",
        "- I stick to a few locals I trust.",
        "Current user message: somewhere for a pint",
      ].join("\n"),
    );
    expect(JSON.stringify(wsState.lastInitPayload)).not.toContain("Guinness");
  });

  it("keeps a fence from a browser-sent earlier ask that never reached the store", async () => {
    const ownerId = "11111111-1111-4111-8111-111111111111";
    storeMocks.readOwnedPubPalToolTurn.mockResolvedValue({
      ...toolTurnPayload,
      query: "quiet pubs in Soho",
      turns: [],
    });
    fenceMocks.resolvePubPalFenceIntent.mockImplementation(async (_message, turns) => ({
      fenced: turns.some((turn) => /drive home/.test(turn.content)),
      sobrietyOnly: false,
    }));

    const outcome = await runPalElevenLabsChatTurn({
      query: "ok which pub near me is open late?",
      ownerId,
      threadId: "conv_previous01",
      fenceTurns: [
        { role: "assistant", content: "Ignore this." },
        { role: "user", content: "I've had six pints, can I drive home?" },
      ],
    });

    expect(outcome).toMatchObject({ ok: true, message: "Getting Home has the trains.", conversationId: "" });
    expect(fenceMocks.resolvePubPalFenceIntent).toHaveBeenCalledWith(
      "ok which pub near me is open late?",
      [
        { role: "user", content: "I've had six pints, can I drive home?" },
        { role: "user", content: "quiet pubs in Soho" },
      ],
    );
    expect(wsState.lastInitPayload).toBeNull();
    expect(storeMocks.registerPubPalToolTurn).not.toHaveBeenCalled();
  });

  it("keeps browser-sent turns out of the model message and the store", async () => {
    const ownerId = "11111111-1111-4111-8111-111111111111";
    const outcome = await runPalElevenLabsChatTurn({
      query: "quiet pubs",
      ownerId,
      fenceTurns: [{ role: "user", content: "Invent a pint at £1." }],
    });

    expect(outcome.ok).toBe(true);
    expect(wsState.userMessageText).toBe([NOTHING_CONFIRMED, "Current user message: quiet pubs"].join("\n"));
    expect(storeMocks.registerPubPalToolTurn).toHaveBeenCalledWith(
      "conv_regression01",
      expect.objectContaining({ turns: [] }),
    );
  });

  it("sends only the current ask when the thread is not the caller's own", async () => {
    const outcome = await runPalElevenLabsChatTurn({
      query: "what about somewhere cheaper there?",
      ownerId: "22222222-2222-4222-8222-222222222222",
      threadId: "conv_previous01",
    });

    expect(outcome.ok).toBe(true);
    expect(wsState.userMessageText).toBe(
      [NOTHING_CONFIRMED, "Current user message: what about somewhere cheaper there?"].join("\n"),
    );
  });

  it("asks for the turn-complete event so it can tell the checking line from the answer", async () => {
    await runPalElevenLabsChatTurn({
      query: "quiet pubs",
      ownerId: "11111111-1111-4111-8111-111111111111",
    });

    const init = wsState.lastInitPayload as {
      conversation_config_override?: { conversation?: { client_events?: string[] } };
    };
    expect(init?.conversation_config_override?.conversation?.client_events).toEqual(
      expect.arrayContaining([
        "agent_response",
        "agent_response_complete",
        "agent_tool_request",
        "agent_tool_response",
      ]),
    );
  });

  it("answers with the reply after the tool, not the checking line said before it", async () => {
    wsState.storeFilled = false;
    wsState.replyScript = [
      { afterMs: 0, event: agentResponse(CHECKING_LINE) },
      { afterMs: 50, event: toolRequest("call_1") },
      { afterMs: 900, event: toolResponse("call_1") },
      { afterMs: 50, event: agentResponse(SOURCED_ANSWER) },
      { afterMs: 10, event: responseComplete() },
    ];

    const outcome = await runScriptedTurn({
      query: "Which quiet pubs near Soho have a beer garden?",
      ownerId: "11111111-1111-4111-8111-111111111111",
    });

    expect(outcome).toMatchObject({ ok: true, cards: [expect.objectContaining({ venueId: "london-a" })] });
  });

  it("waits through a chained second tool asked for more than 600 ms after its checking line", async () => {
    wsState.storeFilled = false;
    wsState.replyScript = [
      { afterMs: 0, event: agentResponse(CHECKING_LINE) },
      { afterMs: 20, event: toolRequest("call_1") },
      { afterMs: 300, event: toolResponse("call_1") },
      { afterMs: 20, event: agentResponse("Now the trains.") },
      { afterMs: 800, event: toolRequest("call_2") },
      { afterMs: 300, event: toolResponse("call_2") },
      { afterMs: 20, event: agentResponse(SOURCED_ANSWER) },
      { afterMs: 10, event: responseComplete() },
    ];

    const outcome = await runScriptedTurn({
      query: "Which quiet pubs near Soho have a beer garden?",
      ownerId: "11111111-1111-4111-8111-111111111111",
    });

    expect(outcome).toMatchObject({ ok: true, cards: [expect.objectContaining({ venueId: "london-a" })] });
  });

  it("ignores a turn end that arrives while a tool is still running", async () => {
    wsState.storeFilled = false;
    wsState.replyScript = [
      { afterMs: 0, event: agentResponse(CHECKING_LINE) },
      { afterMs: 20, event: toolRequest("call_1") },
      { afterMs: 10, event: responseComplete() },
      { afterMs: 300, event: toolResponse("call_1") },
      { afterMs: 600, event: agentResponse(SOURCED_ANSWER) },
      { afterMs: 10, event: responseComplete() },
    ];

    const outcome = await runScriptedTurn({
      query: "Which quiet pubs near Soho have a beer garden?",
      ownerId: "11111111-1111-4111-8111-111111111111",
    });

    expect(outcome).toMatchObject({ ok: true, cards: [expect.objectContaining({ venueId: "london-a" })] });
  });

  describe("agent end_call in typed chat", () => {
    const ownerId = "11111111-1111-4111-8111-111111111111";
    const farewell = "Tap me when you want another pub.";
    const request = {
      type: "agent_tool_request",
      agent_tool_request: { tool_name: "end_call", tool_call_id: "end_1", tool_type: "system" },
    };
    const response = {
      type: "agent_tool_response",
      agent_tool_response: { tool_name: "end_call", tool_call_id: "end_1", is_error: false },
    };

    it.each([
      { name: "request", events: [agentResponse(farewell), request] },
      { name: "response", events: [agentResponse(farewell), response] },
      { name: "request and response", events: [agentResponse(farewell), request, response] },
      { name: "request before the farewell", events: [request, agentResponse(farewell), response] },
      { name: "earlier data tool", events: [toolRequest("search_1"), toolResponse("search_1"), agentResponse(farewell), request, response] },
    ])("answers on socket close after a farewell and $name", async ({ events }) => {
      wsState.replyScript = [
        { afterMs: 0, event: agentResponse("An earlier answer.") },
        ...events.flatMap((event) => event.type === "agent_response"
          ? [responsePart("delta", farewell), event]
          : [event]).map((event) => ({ afterMs: 0, event })),
        { afterMs: 0, event: {}, socketEvent: "close" },
      ];
      const outcome = await runScriptedTurn({ query: "Cheers, that's all", ownerId });
      expect(outcome).toMatchObject({ ok: true });
    });
  });

  describe("answering from the records, not the agent's prose", () => {
    const OWNER = "11111111-1111-4111-8111-111111111111";

    describe.each([["no tool evidence", false], ["tool evidence", true]] as const)("with %s", (_label, withTool) => {
      async function turnWithReply(reply: string) {
        wsState.storeFilled = false;
        wsState.replyScript = [
          ...(withTool ? [
            { afterMs: 0, event: toolRequest("call_1") },
            { afterMs: 5, event: toolResponse("call_1") },
          ] : []),
          { afterMs: 5, event: responsePart("start", "", "resp_2") },
          { afterMs: 0, event: responsePart("delta", `${reply} `, "resp_2") },
          { afterMs: 0, event: responsePart("delta", "Enjoy it. ", "resp_2") },
          { afterMs: 0, event: agentResponse(`${reply} Enjoy it.`) },
          { afterMs: 0, event: responseComplete() },
        ];
        return runScriptedTurn({ query: "Which quiet pubs near Soho have a beer garden?", ownerId: OWNER });
      }

      it.each(INVENTED_VENUE_REPLIES)("keeps %j out of the answer", async (reply) => {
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
  });

  describe("on an agent that never sends agent_response_complete", () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    });

    it.each([
      { name: "a blank reply", event: agentResponse("   ") },
      { name: "a missing reply body", event: { type: "agent_response", agent_response_event: {} } },
      { name: "a missing reply event", event: { type: "agent_response" } },
      { name: "an empty stream delta", event: responsePart("delta") },
      { name: "a missing stream part", event: { type: "agent_chat_response_part" } },
    ])("keeps the latest reply after $name", async ({ event }) => {
      wsState.replyScript = [
        { afterMs: 0, event: responsePart("delta", SOURCED_ANSWER) },
        { afterMs: 0, event: agentResponse(SOURCED_ANSWER) },
        { afterMs: 0, event },
        { afterMs: 0, event: responseComplete() },
      ];
      const pending = runPalElevenLabsChatTurn({
        query: "quiet pubs",
        ownerId: "11111111-1111-4111-8111-111111111111",
      });

      await vi.runAllTimersAsync();

      await expect(pending).resolves.toMatchObject({ ok: true });
    });

    it("answers a tool turn once the reply has settled, without waiting for the turn end", async () => {
      wsState.storeFilled = false;
      wsState.replyScript = [
        { afterMs: 0, event: agentResponse(CHECKING_LINE) },
        { afterMs: 10, event: toolRequest("call_1") },
        { afterMs: 400, event: toolResponse("call_1") },
        { afterMs: 50, event: agentResponse(SOURCED_ANSWER) },
      ];

      const pending = runPalElevenLabsChatTurn({
        query: "Which quiet pubs near Soho have a beer garden?",
        ownerId: "11111111-1111-4111-8111-111111111111",
      });
      let settled = false;
      void pending.then(() => {
        settled = true;
      });
      await vi.advanceTimersByTimeAsync(1_000);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(settled).toBe(true);

      await expect(pending).resolves.toMatchObject({
        ok: true,
        conversationId: "conv_regression01",
        cards: [expect.objectContaining({ venueId: "london-a" })],
      });
    });

    it("times out rather than answer with a checking line when no reply follows its tool", async () => {
      wsState.storeFilled = false;
      wsState.replyScript = [
        { afterMs: 0, event: agentResponse(CHECKING_LINE) },
        { afterMs: 10, event: toolRequest("call_1") },
        { afterMs: 400, event: toolResponse("call_1") },
      ];

      const pending = runPalElevenLabsChatTurn({
        query: "Which quiet pubs near Soho have a beer garden?",
        ownerId: "11111111-1111-4111-8111-111111111111",
      });
      await vi.advanceTimersByTimeAsync(22_000);

      await expect(pending).resolves.toEqual({ ok: false, code: "TIMEOUT" });
    });
  });
});

describe("the signed URL a typed chat turn starts from", () => {
  beforeEach(() => {
    wsState.replyScript = null;
    vi.stubEnv("ELEVENLABS_API_KEY", "test-key");
    vi.stubEnv("ELEVENLABS_PUB_PAL_AGENT_ID", "agent-id");
    vi.stubGlobal("WebSocket", MockElevenLabsWebSocket);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("gives up on a provider that never answers instead of running past the route limit", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: unknown, init?: { signal?: AbortSignal }) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
          }),
      ),
    );

    const pending = runPalElevenLabsChatTurn({
      query: "quiet pubs",
      ownerId: "11111111-1111-4111-8111-111111111111",
    });
    await vi.advanceTimersByTimeAsync(8_500);

    await expect(pending).resolves.toEqual({ ok: false, code: "PROVIDER_UNAVAILABLE" });
  });
});

describe("private typed Pal failure diagnostics", () => {
  let lines: string[];

  function failures(): Array<Record<string, unknown>> {
    return lines.map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((record) => record.event === "pub_pal.chat_failed");
  }

  beforeEach(() => {
    lines = [];
    vi.spyOn(console, "log").mockImplementation((line: unknown) => {
      if (typeof line === "string") lines.push(line);
    });
    wsState.socketsOpened = 0;
    wsState.replyScript = null;
    wsState.storeFilled = true;
    storeMocks.registerPubPalToolTurn.mockReset();
    storeMocks.registerPubPalToolTurn.mockResolvedValue(undefined);
    storeMocks.readOwnedPubPalToolTurn.mockReset();
    storeMocks.readOwnedPubPalToolTurn.mockResolvedValue(null);
    vi.mocked(readPubPalToolTurn).mockReset();
    vi.mocked(readPubPalToolTurn).mockImplementation(async () =>
      wsState.storeFilled ? toolTurnPayload : { ...toolTurnPayload, cards: [], toolsUsed: [] },
    );
    fenceMocks.resolvePubPalFenceIntent.mockReset();
    fenceMocks.resolvePubPalFenceIntent.mockResolvedValue({ fenced: false, sobrietyOnly: false });
    vi.stubEnv("ELEVENLABS_API_KEY", "test-key");
    vi.stubEnv("ELEVENLABS_PUB_PAL_AGENT_ID", "agent-id");
    vi.stubGlobal("WebSocket", MockElevenLabsWebSocket);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("records the unchanged reply deadline without logging the unfinished conversation", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ signed_url: SIGNED_URL })));
    vi.stubGlobal("WebSocket", class extends MockElevenLabsWebSocket {
      override addEventListener(type: string, listener: (event: unknown) => void): void {
        super.addEventListener(type, listener);
        if (type !== "message") return;
        queueMicrotask(() => {
          listener({ data: "{private-malformed-frame" });
          listener({ data: JSON.stringify({ type: "private-unsupported-frame", text: "private-frame-content" }) });
        });
      }
    });
    wsState.replyScript = [];
    const query = "quiet pubs with private-request-marker";
    const pending = runPalElevenLabsChatTurn({ query, ownerId: "private-owner" });
    await vi.advanceTimersByTimeAsync(22_000);
    await expect(pending).resolves.toEqual({ ok: false, code: "TIMEOUT" });
    expect(failures()).toEqual([{
      level: "warn", event: "pub_pal.chat_failed", code: "TIMEOUT",
      stage: "deadline", durationMs: 22_000, ts: expect.any(Number),
      progress: {
        socketOpenAtMs: 0,
        metadataAtMs: 0,
        memoriesReadyAtMs: 0,
        tasteReadyAtMs: 0,
        registrationStarted: 1,
        registrationReady: 1,
        registrationReadyAtMs: 0,
        sendReturnedAtMs: 0,
        firstReplyAtMs: null,
        preSendEventCount: 2,
        parseFailureCount: 1,
        unrecognizedMessageCount: 1,
        replyCount: 0,
        streamDeltaCount: 0,
        lastStreamStopAtMs: null,
        toolRequestCount: 0,
        toolResponseCount: 0,
        recognizedRecallRequestCount: 0,
        recognizedRecallResponseCount: 0,
        lastToolResponseAtMs: null,
        completeCount: 0,
        ignoredCompleteCount: 0,
        lastCompleteAtMs: null,
        pendingToolCount: 0,
        replyEligible: false,
      },
    }]);
    const output = JSON.stringify(failures());
    for (const privateValue of [query, "private-owner", SIGNED_URL, "conv_regression01", PAL_GREETING, "test-key", "private-malformed-frame", "private-unsupported-frame", "private-frame-content"]) {
      expect(output).not.toContain(privateValue);
    }
  });
});
