import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";

import { describe, expect, it, vi } from "vitest";

// The shared top nav is a client component that needs the app router; these
// pages are read as server markup, so the nav renders nothing here.
vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));
vi.mock("@/components/landing/DesktopPourHero", () => ({
  default: () => null,
}));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ prefetch: () => Promise.resolve() }),
}));

import PrivacyPage from "@/app/privacy/page";
import ChatGPTPage from "@/app/connect/chatgpt/page";
import directory from "@/integrations/openai-plugin/plugin.json";
import connection from "@/integrations/openai-plugin/mcp.json";

// The /privacy + /terms fence. These pages are the only surfaces where the site
// makes promises about data ON THE RECORD, so the regressions that matter are
// (a) a reader who cannot find them, (b) a dead contact address, and (c) a
// privacy claim drifting away from what the code does.

function pageVisibleText(markup: string): string {
  return markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

const privacyText = pageVisibleText(renderToStaticMarkup(createElement(PrivacyPage)));

describe("legal content pages", () => {
  it("keeps ChatGPT setup, support and privacy on the restricted connector", () => {
    const listing = directory.extensions["com.openai"].interface;
    const endpoint = connection.mcpServers.pubmaxx.url;
    const setup = new JSDOM(renderToStaticMarkup(createElement(ChatGPTPage))).window.document;
    const privacy = new JSDOM(renderToStaticMarkup(createElement(PrivacyPage))).window.document;
    expect(endpoint).toBe("https://pubmaxxing.com/api/mcp/openai");
    expect(listing.websiteURL).toBe("https://pubmaxxing.com/connect/chatgpt");
    expect(directory.homepage).toBe(listing.websiteURL);
    expect(directory.author.url).toBe(listing.websiteURL);
    expect(listing.privacyPolicyURL).toBe("https://pubmaxxing.com/privacy#ai-assistants");
    expect(listing.supportURL).toBe(listing.websiteURL + "#support");
    expect(setup.querySelector("#support a[href^='mailto:']")).not.toBeNull();
    expect(setup.querySelector("code")?.textContent).toBe(endpoint);
    const notice = privacy.querySelector(new URL(listing.privacyPolicyURL).hash);
    expect(notice?.nextElementSibling?.querySelector("code")?.textContent).toBe(new URL(endpoint).pathname);
  });

  it("discloses account-held Plan public invite RSVPs", () => {
    expect(privacyText).toMatch(/Plan can also publish a separate public invite link/i);
    expect(privacyText).toMatch(/We store the name you type, your RSVP choice, and a salted hash of a random id kept in a cookie/i);
    expect(privacyText).toMatch(/salted hash of your account id/i);
    expect(privacyText).not.toMatch(/salted hash of a browser device id/i);
    expect(privacyText).toMatch(/Plan host can remove an RSVP/i);
  });

  it("names every host a typed Pub Pal ask reaches", async () => {
    // Runs a real typed turn. The provider hands back a socket on the host the
    // app asked for a signed URL, as ElevenLabs does, and every host that then
    // receives the typed text, by request body or socket message, must be named.
    const thirdPartySection = new JSDOM(renderToStaticMarkup(createElement(PrivacyPage)))
      .window.document.querySelector('[aria-labelledby="third"]')?.textContent ?? "";
    const query = "a quiet pub near the Lamb and Flag for six";
    const signedUrlHosts = new Set<string>();
    const promptHosts = new Set<string>();

    class ProviderSocket {
      private listeners: Record<string, Array<(event: unknown) => void>> = {};
      private readonly url: URL;

      constructor(url: string) {
        this.url = new URL(url);
        queueMicrotask(() => {
          this.emit("open", {});
          this.emit("conversation_initiation_metadata", {
            conversation_initiation_metadata_event: {
              conversation_id: this.url.searchParams.get("conversation_id"),
            },
          });
        });
      }

      addEventListener(type: string, listener: (event: unknown) => void): void {
        (this.listeners[type] ??= []).push(listener);
      }

      send(raw: string): void {
        if (raw.includes(query)) promptHosts.add(this.url.host);
        if ((JSON.parse(raw) as { type?: string }).type !== "user_message") return;
        queueMicrotask(() => {
          this.emit("agent_response", { agent_response_event: { agent_response: "Two quiet picks." } });
          this.emit("agent_response_complete", {});
        });
      }

      close(): void {}

      private emit(type: string, event: Record<string, unknown>): void {
        const listeners = type === "open" ? this.listeners.open : this.listeners.message;
        const message = type === "open" ? event : { data: JSON.stringify({ type, ...event }) };
        for (const listener of listeners ?? []) listener(message);
      }
    }

    vi.stubEnv("ELEVENLABS_API_KEY", "test-key");
    vi.stubEnv("ELEVENLABS_PUB_PAL_AGENT_ID", "agent-id");
    vi.stubGlobal("WebSocket", ProviderSocket);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(input instanceof Request ? input.url : String(input));
        if (String(init?.body ?? "").includes(query)) promptHosts.add(url.host);
        if (!url.pathname.endsWith("/get-signed-url")) return new Response(null, { status: 503 });
        signedUrlHosts.add(url.host);
        return Response.json({
          signed_url: `wss://${url.host}/v1/convai/conversation?agent_id=agent-id&conversation_signature=sig&conversation_id=conv_legalfence01`,
        });
      }),
    );
    try {
      const { runPalElevenLabsChatTurn } = await import("@/lib/palElevenLabsChat.server");
      const outcome = await runPalElevenLabsChatTurn({
        query,
        ownerId: "11111111-1111-4111-8111-111111111111",
      });
      expect(outcome.ok).toBe(true);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }

    expect([...signedUrlHosts]).toEqual(["api.elevenlabs.io"]);
    expect(promptHosts.has("api.elevenlabs.io")).toBe(true);
    expect(thirdPartySection, "Missing recipient name ElevenLabs").toContain("ElevenLabs");
    for (const host of promptHosts) {
      expect(thirdPartySection, `Missing recipient host ${host}`).toContain(host);
    }
  });

  it("names every host a typed Pub Pal ask reaches on Claude", async () => {
    // Runs a real typed turn through the Anthropic SDK. The network answers as
    // the Messages API does, and every host that receives the typed text must
    // be named.
    const thirdPartySection = new JSDOM(renderToStaticMarkup(createElement(PrivacyPage)))
      .window.document.querySelector('[aria-labelledby="third"]')?.textContent ?? "";
    const query = "a quiet pub near the Lamb and Flag for six";
    const promptHosts = new Set<string>();
    const events = [
      { type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model: "claude-haiku-5-5", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 0 } } },
      { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Two quiet picks." } },
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 4 } },
      { type: "message_stop" },
    ];
    const sse = events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join("");

    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(input instanceof Request ? input.url : String(input));
        if (String(init?.body ?? "").includes(query)) promptHosts.add(url.host);
        if (!url.pathname.endsWith("/v1/messages")) return new Response(null, { status: 503 });
        return new Response(sse, { headers: { "content-type": "text/event-stream" } });
      }),
    );
    try {
      const { runPalClaudeChatTurn } = await import("@/lib/palClaudeChat.server");
      const outcome = await runPalClaudeChatTurn({
        query,
        ownerId: "11111111-1111-4111-8111-111111111111",
      });
      expect(outcome).toMatchObject({ ok: true });
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }

    expect([...promptHosts]).toEqual(["api.anthropic.com"]);
    expect(thirdPartySection, "Missing recipient name Anthropic").toContain("Anthropic");
    for (const host of promptHosts) {
      expect(thirdPartySection, `Missing recipient host ${host}`).toContain(host);
    }
  });

  it("sends an SDK-streamed tool call and its result back before answering", async () => {
    const requests: Array<{ url: string; body: unknown }> = [];
    const unexpected: string[] = [];
    const toolEvents = [
      { type: "message_start", message: { id: "msg_tool", type: "message", role: "assistant", model: "claude-haiku-5-5", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 0 } } },
      { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "tool_1", name: "search_venues", input: {} } },
      { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: '{"query":"quiet ' } },
      { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: 'pubs in Soho"}' } },
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: "tool_use", stop_sequence: null }, usage: { output_tokens: 4 } },
      { type: "message_stop" },
    ];
    const answerEvents = [
      { type: "message_start", message: { id: "msg_answer", type: "message", role: "assistant", model: "claude-haiku-5-5", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 0 } } },
      { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Try The Crown." } },
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 4 } },
      { type: "message_stop" },
    ];
    const runTool = vi.fn(async () => ({ venues: [{ name: "The Crown" }] }));
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.href !== "https://api.anthropic.com/v1/messages" || requests.length >= 2) {
        unexpected.push(url.href);
        throw new Error(`Unexpected fetch: ${url.href}`);
      }
      requests.push({ url: url.href, body: JSON.parse(String(init?.body)) });
      const events = requests.length === 1 ? toolEvents : answerEvents;
      const sse = events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join("");
      return new Response(sse, { headers: { "content-type": "text/event-stream" } });
    }));
    try {
      const { runPalClaudeChatTurn } = await import("@/lib/palClaudeChat.server");
      const outcome = await runPalClaudeChatTurn({
        query: "Find a quiet pub in Soho",
        ownerId: "11111111-1111-4111-8111-111111111111",
      }, undefined, { runTool });
      expect(outcome).toMatchObject({ ok: true });
      expect(runTool).toHaveBeenCalledOnce();
      expect(runTool).toHaveBeenCalledWith("search_venues", { query: "quiet pubs in Soho" }, expect.any(String));
      expect(requests).toHaveLength(2);
      expect(requests[1]?.body).toMatchObject({ messages: [
        { role: "user" },
        { role: "assistant", content: [{ type: "tool_use", id: "tool_1", name: "search_venues", input: { query: "quiet pubs in Soho" } }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "tool_1", content: '{"venues":[{"name":"The Crown"}]}' }] },
      ] });
      expect(unexpected).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
});
