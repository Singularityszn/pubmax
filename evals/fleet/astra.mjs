import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

export const model = "gpt-6.3-astra";

// Each task gets its own Codex process. Never pass an API key, local tools or a project directory.
export async function ask({ system, instructions, tools, prompt, schema, call, effort, maxCalls = 6 }) {
  const cwd = mkdtempSync(join(tmpdir(), "work-"));
  const { HOME, PATH, TMPDIR, CODEX_HOME } = process.env;
  const child = spawn("codex", ["app-server", "--forced-login-method", "chatgpt"], {
    cwd, env: { HOME, PATH, TMPDIR, CODEX_HOME }, stdio: ["pipe", "pipe", "ignore"],
  });
  const send = message => child.stdin.write(JSON.stringify(message) + "\n");
  const rpc = (id, method, params) => send({ id, method, params });
  const evidence = { messages: [], calls: [] };
  let failure;
  const cancel = error => { failure = error; child.kill(); };
  child.on("error", cancel);
  child.stdin.on("error", cancel);
  const timer = setTimeout(() => cancel(new Error("Codex turn timed out")), 180_000);
  try {
    rpc(1, "initialize", { clientInfo: { name: "pubmax", version: "1" }, capabilities: { experimentalApi: true } });
    for await (const line of createInterface({ input: child.stdout })) {
      const { id, result, method, params, error } = JSON.parse(line);
      if (error) throw new Error(error.message);
      if (method === "item/tool/call") {
        if (params.threadId !== evidence.thread) throw new Error("Unexpected session");
        if (evidence.calls.length >= maxCalls) throw new Error("Exceeded the " + maxCalls + " call limit");
        const reply = await call(params.tool, params.arguments);
        evidence.calls.push({ tool: params.tool, args: params.arguments, ...reply.record });
        send({ id, result: { success: reply.ok, contentItems: [{ type: "inputText", text: reply.text }] } });
      } else if (method && id != null) {
        throw new Error("Unexpected server request " + method);
      } else if (id === 1) {
        send({ method: "initialized" });
        rpc(2, "account/read", {});
      } else if (id === 2) {
        if (result.account?.type !== "chatgpt") throw new Error("ChatGPT login required");
        evidence.auth = result.account.type;
        rpc(3, "thread/start", {
          model, ephemeral: true, environments: [], isolatedDynamicTools: true, dynamicTools: tools,
          baseInstructions: system, developerInstructions: instructions,
        });
      } else if (id === 3) {
        if (result.model !== model || result.modelProvider !== "openai" ||
          !result.isolatedDynamicTools || result.instructionSources.length) throw new Error("Model or isolation mismatch");
        evidence.thread = result.thread.id;
        evidence.model = result.model;
        evidence.isolated = true;
        rpc(4, "turn/start", {
          threadId: evidence.thread, effort, input: [{ type: "text", text: prompt }], outputSchema: schema,
        });
      } else if (method === "model/rerouted") {
        throw new Error("Model rerouted");
      } else if (method === "thread/tokenUsage/updated") {
        evidence.usage = params.tokenUsage.total;
      } else if (method === "item/completed" && params.item.type === "agentMessage") {
        evidence.messages.push(params.item.text);
      } else if (method === "turn/completed") {
        if (params.threadId !== evidence.thread || params.turn.status !== "completed") {
          throw new Error(params.turn.error?.message ?? "Turn did not complete");
        }
        return evidence;
      }
    }
    throw failure ?? new Error("Codex closed before completion");
  } catch (error) {
    return { ...evidence, error: error.message };
  } finally {
    clearTimeout(timer);
    child.stdin.end();
    child.kill();
    rmSync(cwd, { recursive: true, force: true });
  }
}
