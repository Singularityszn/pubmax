import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = path.join(ROOT, "scripts", "pubpal", "create-elevenlabs-agent.mjs");
const SECRET = "0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0";
const BASE_URL = "https://pubmaxxing.com";
const AGENT_ID = "agent_check";
const SECRET_ID = "live-secret-id";

// Stands in for ElevenLabs. It serves the live agent and tools from a fixture
// file and records every call that is not a GET, which --check must never make.
const MOCK_FETCH = `
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
const live = JSON.parse(readFileSync(process.env.PUBPAL_LIVE_FIXTURE, "utf8"));
function merge(stored, patch) {
  if (patch === null || typeof patch !== "object" || Array.isArray(patch)) return patch;
  const result = { ...stored };
  for (const [key, value] of Object.entries(patch)) result[key] = merge(stored?.[key], value);
  return result;
}
globalThis.fetch = async (url, init = {}) => {
  const method = init.method ?? "GET";
  const text = String(url);
  const body = init.body ? JSON.parse(init.body) : {};
  if (method !== "GET") {
    // Record identities and settings only. Secret payloads never enter proof.
    const entry = { method, url: text, tool_ids: body.conversation_config?.agent?.prompt?.tool_ids,
      agent_config: body.conversation_config ? { conversation_config: body.conversation_config, platform_settings: body.platform_settings } : undefined,
      tool_config: body.tool_config ? { ...body.tool_config, api_schema: {
        ...body.tool_config.api_schema, request_headers: "redacted" } } : undefined };
    appendFileSync(process.env.PUBPAL_WRITES_LOG, JSON.stringify(entry) + "\\n");
    if (!live.allowWrites) return new Response("write refused", { status: 500 });
    if (method === "PATCH" && text.includes("/convai/agents/")) {
      const updated = merge(live.agent, body);
      const prompt = updated.conversation_config.agent.prompt;
      if (live.reasoningContract && prompt.llm === live.reasoningContract.llm && prompt.reasoning_effort !== live.reasoningContract.reasoning_effort) {
        return Response.json({ detail: { code: "invalid_parameters", field: "agent.prompt", message: "Reasoning effort is not supported for this LLM" } }, { status: 400 });
      }
      live.agent = updated;
      writeFileSync(process.env.PUBPAL_LIVE_FIXTURE, JSON.stringify(live));
      return Response.json(updated);
    }
    if (text.includes("/convai/secrets")) return Response.json({ secret_id: "live-secret-id" });
    if (text.endsWith("/convai/tools")) return Response.json({ id: "created:" + body.tool_config.name });
    if (text.endsWith("/agents/create")) return Response.json({ agent_id: "agent_created" });
    return Response.json({});
  }
  if (text.includes("/agents?")) return Response.json({ agents: live.agent ? [live.agent] : [] });
  if (text.includes("/convai/agents/")) return Response.json(text.includes("branch_id=") || !live.mainAgent ? live.agent : live.mainAgent);
  if (text.includes("/convai/tools")) return Response.json({ tools: live.tools, has_more: live.hasMore ?? false });
  if (text.includes("/convai/secrets")) return Response.json({ secrets: live.secrets });
  return new Response("unexpected " + text, { status: 404 });
};
`;

// The ElevenLabs agent JSON, read and edited by path in these fixtures.
type Json = ReturnType<typeof JSON.parse>;

const directories: string[] = [];

function scratch() {
  const directory = mkdtempSync(path.join(tmpdir(), "pubmax-pubpal-check-"));
  directories.push(directory);
  return directory;
}

afterEach(() => {
  while (directories.length > 0) rmSync(directories.pop() as string, { recursive: true, force: true });
});

function run(args: string[], env: Record<string, string> = {}, cwd = scratch()) {
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      ELEVENLABS_LLM_SHARED_SECRET: SECRET,
      ELEVENLABS_API_KEY: "",
      ELEVENLABS_PUB_PAL_AGENT_ID: "",
      ...env,
    },
  });
}

/** The agent exactly as the provisioner would write it, shaped as ElevenLabs reads it back. */
function matchingLive(baseUrl = BASE_URL): { agent: Json; tools: Json[]; secrets: Json[] } {
  const printed = run(["--dry-run", "--base-url", baseUrl]).stdout.split("\nDefault voice resolved:")[0] ?? "";
  const preview = JSON.parse(printed.slice(printed.indexOf("{"), printed.lastIndexOf("}") + 1)) as Json;
  const tools = [...(preview.webhook_tools as Json[]).map((config, index) => ({
    id: `tool_${index}`,
    tool_config: {
      ...config,
      api_schema: {
        ...config.api_schema,
        request_headers: { "x-elevenlabs-llm-secret": { secret_id: SECRET_ID } },
      },
    },
  })), ...(preview.client_tools as Json[]).map((config, index) => ({ id: `client_${index}`, tool_config: config }))];
  const agent = {
    agent_id: AGENT_ID,
    name: preview.name,
    conversation_config: {
      ...preview.conversation_config,
      agent: {
        ...preview.conversation_config.agent,
        prompt: { ...preview.conversation_config.agent.prompt, tool_ids: tools.map((tool) => tool.id) },
      },
    },
    platform_settings: preview.platform_settings,
  };
  const secrets = [{ secret_id: SECRET_ID, name: "PUBMAXX_PUB_PAL_LLM_SECRET" }];
  return { agent, tools, secrets };
}

function check(live: { agent: Json; mainAgent?: Json; tools: Json[]; secrets: Json[]; allowWrites?: boolean; hasMore?: boolean;
  reasoningContract?: { llm: "gemini-2.5-flash"; reasoning_effort: null } }, update = false, baseUrl = BASE_URL, extra: string[] = []) {
  const directory = scratch();
  writeFileSync(path.join(directory, "live.json"), JSON.stringify(live));
  writeFileSync(path.join(directory, "mock-fetch.mjs"), MOCK_FETCH);
  const writes = path.join(directory, "writes.log");
  writeFileSync(writes, "");
  const result = spawnSync(
    process.execPath,
    ["--import", path.join(directory, "mock-fetch.mjs"), SCRIPT, ...(update ? [] : ["--check"]), "--base-url", baseUrl, ...extra],
    {
      cwd: directory,
      encoding: "utf8",
      env: {
        ...process.env,
        ELEVENLABS_API_KEY: "test-key",
        ELEVENLABS_PUB_PAL_AGENT_ID: live.agent ? AGENT_ID : "",
        ELEVENLABS_LLM_SHARED_SECRET: update ? SECRET : "",
        PUBPAL_LIVE_FIXTURE: path.join(directory, "live.json"),
        PUBPAL_WRITES_LOG: writes,
      },
    },
  );
  return { ...result, output: `${result.stdout}${result.stderr}`, writes: readFileSync(writes, "utf8"), live: JSON.parse(readFileSync(path.join(directory, "live.json"), "utf8")) };
}

describe("pubpal:agent --check", () => {
  it("exits 1 and names an agent that accepts unsigned conversations", () => {
    const live = matchingLive();
    live.agent.platform_settings.auth = { enable_auth: false, allowlist: [] };
    const result = check(live);
    expect(result.status).toBe(1);
    expect(result.output).toContain("platform_settings.auth.enable_auth: live false, wanted true");
  });

  it("exits 1 when a tool names a different workspace secret, without printing either id", () => {
    const live = matchingLive();
    const first = live.tools[0] as Json;
    first.tool_config.api_schema.request_headers["x-elevenlabs-llm-secret"].secret_id = "someone-elses-secret";
    const result = check(live);
    expect(result.status).toBe(1);
    expect(result.output).toContain(`tools.${first.tool_config.name}.api_schema.request_headers.x-elevenlabs-llm-secret: live a different secret`);
    expect(result.output).not.toContain("someone-elses-secret");
    expect(result.output).not.toContain(SECRET_ID);
  });
});
