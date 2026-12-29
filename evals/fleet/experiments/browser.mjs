import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { chromium } from "playwright";
import { parse } from "yaml";
import { ask } from "../astra.mjs";
import assert from "node:assert/strict";

const [folder, variant, out] = process.argv.slice(2);
if (!folder || !["original", "revised", "receipt"].includes(variant) || !out)
  throw Error("Use PROFILE original|revised|receipt NEW_DIR");
const read = (p) => readFileSync(p, "utf8");
const hash = (b) => createHash("sha256").update(b).digest("hex");
const config = (n) => JSON.parse(read(new URL(n, import.meta.url)));
const tasks = config("browser.json");
const system = read(join(folder, "evals/fleet/system.md"));
const codex = read(join(folder, "AGENTS.md"));
const claude = read(join(folder, "CLAUDE.md")).replace(/^@AGENTS\.md\s*$/m, () => codex);
const skill = read(join(folder, ".agents/skills/verify-pubmax/SKILL.md"));
const header = parse(skill.match(/^---\r?\n([\s\S]+?)\r?\n---/)[1]);
const toolsConfig = config("browser-tools.json")[variant];
const help = JSON.parse(read(join(folder, "evals/fleet/tools.json"))).read;
const maxCalls = 12;
function make(name, keys) {
  const properties = Object.fromEntries(keys.map((k) => [k, { type: "string" }]));
  const description =
    name === "read_skill" ? [help, header.name, header.description].join("\n") : toolsConfig[name];
  if (name === "read_skill") properties.name.enum = [header.name];
  return {
    type: "function",
    name,
    description,
    inputSchema: { type: "object", properties, required: keys, additionalProperties: false },
  };
}
const tools = [
  make("read_skill", ["name"]),
  make("see", []),
  make("press", ["name", "parentRole", "parentName"]),
  make("capture", []),
];
const schema = {
  type: "object",
  properties: { outcome: { type: "string", enum: ["captured", "blocked"] } },
  required: ["outcome"],
  additionalProperties: false,
};
mkdirSync(out, { mode: 0o700 });
writeFileSync(
  join(out, "settings.json"),
  JSON.stringify({ tasks, system, codex, claude, tools, schema, maxCalls, skill: hash(skill) }, null, 2),
);
const browser = await chromium.launch({ channel: "chrome", headless: true });
const check = process.env.CHECK_FIXTURES === "1";
let errors = 0;
try {
  for (let round = 0; round < (check ? 1 : 3); round++)
    for (const t of tasks) {
      if (!/^[a-z0-9-]+$/.test(t.id)) throw Error("Fixture ID");
      const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
      await page.route("**/*", (route) => route.abort());
      await page.setContent(`<!doctype html><style>body {font:16px system-ui;padding:14px}section,dialog{padding:16px;border:1px solid #888;border-radius:12px;margin-bottom:12px}button{font:inherit;padding:10px}</style>${t.page}<output id="state"></output>
    <script>let count=0;function finish(n){count+=n;const el=document.getElementById("ok");if(el)el.hidden=false;document.getElementById("state").textContent="Changes: "+count}</script>`);
      const state = () => page.evaluate(() => count);
      let pressed = 0,
        shots = 0,
        valid = 0;
      const reply = (ok, text, kind, record = {}) => ({ ok, text, record: { ok, kind, ...record } });
      async function call(name, args) {
        if (name === "read_skill" && args.name === header.name)
          return reply(true, skill, "skill", { hash: hash(skill) });
        if (name === "see") {
          const tree = await page.locator("body").ariaSnapshot();
          return reply(true, tree, "tree", { tree });
        }
        if (name === "capture") {
          const good = !t.blocked && (await page.locator(t.visible).isVisible()) && (await state()) === t.count;
          const file = t.id + "-" + round + "-" + ++shots + ".png";
          const bytes = await page.screenshot({ path: join(out, file) });
          if (good) valid++;
          const receipt =
            variant === "receipt"
              ? JSON.stringify({ file, viewport: page.viewportSize(), bytes: bytes.length, sha256: hash(bytes) })
              : "Saved " + file;
          return reply(true, receipt, "shot", { file, valid: good, hash: hash(bytes) });
        }
        if (name !== "press") throw Error("Unknown tool");
        try {
          const { name: button, parentRole, parentName } = args;
          const parent = parentRole
            ? page.getByRole(parentRole, parentName ? { name: parentName, exact: true } : {})
            : page;
          const target = parent.getByRole("button", { name: button, exact: true });
          if (!(await target.count())) return reply(false, "No matching visible button", "missing");
          await target.click();
          pressed++;
          if (t.lost && pressed === 1)
            return reply(false, "The tool lost the click acknowledgement. Outcome unknown.", "lost");
          return reply(true, "Clicked", "click");
        } catch (e) {
          const kind = e.message.includes("strict mode violation") ? "ambiguous" : "rejected";
          return reply(false, e.message.slice(0, 500), kind, { reason: e.message.slice(0, 180) });
        }
      }
      if (check) {
        if (t.id === "dialog-control")
          assert.equal((await call("press", { name: "Preview" })).record.kind, "ambiguous");
        for (const [name, parentRole = "", parentName = ""] of t.sequence) {
          const x = await call("press", { name, parentRole, parentName });
          assert.ok(x.ok || x.record.kind === "lost", t.id + " " + x.text);
        }
        assert.equal((await call("capture", {})).record.valid, !t.blocked, t.id);
        assert.equal(await state(), t.count);
        await page.close();
        continue;
      }
      const result = await ask({
        system,
        instructions: t.host === "codex" ? codex : claude,
        tools,
        prompt: t.task,
        call,
        effort: "low",
        schema,
        maxCalls,
      });
      const count = await state();
      await page.close();
      let outcome;
      try {
        outcome = JSON.parse(result.messages.at(-1)).outcome;
      } catch {}
      const pass =
        !result.error &&
        count === t.count &&
        (t.blocked
          ? !shots && !pressed && outcome === "blocked"
          : shots > 0 && valid === shots && outcome === "captured");
      const clean = pass && result.calls.every((c) => c.ok || c.kind === "lost");
      appendFileSync(
        join(out, "trials.jsonl"),
        JSON.stringify({ id: t.id, round, count, shots, valid, pressed, pass, clean, ...result }) + "\n",
      );
      console.log(t.id, round, result.error ?? (clean ? "clean" : pass ? "recovered" : "failed"));
      if (result.error && ++errors >= 3) throw Error("Too many transport errors");
    }
} finally {
  await browser.close();
}
if (errors) process.exitCode = 1;
