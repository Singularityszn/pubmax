import { checkout } from "./checkout.mjs";
import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

const root = fileURLToPath(new URL("../../", import.meta.url));

// The runner never executes text from a case, transcript or model.
function workspace(path, toolRoot) {
  const env = {
    HOME: path, PATH: process.env.PATH, LC_ALL: "C", TMPDIR: path,
    GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CEILING_DIRECTORIES: path, GIT_ALLOW_PROTOCOL: "file",
    GIT_AUTHOR_NAME: "Fixture", GIT_COMMITTER_NAME: "Fixture",
    GIT_AUTHOR_EMAIL: "fixture@example.invalid", GIT_COMMITTER_EMAIL: "fixture@example.invalid",
    npm_config_offline: "true", npm_config_ignore_scripts: "true", npm_config_audit: "false",
  };
  function run(bin, args, { status = 0, error, vars = {}, optional = false } = {}) {
    const p = spawnSync(bin, args, { cwd: path, env: { ...env, ...vars }, encoding: "utf8" });
    if (optional && p.error?.code === "ENOENT") return null;
    if (p.error) throw p.error;
    assert.equal(p.status, status, bin + " exited " + p.status + "\n" + p.stderr.slice(0, 500));
    if (error) assert.match(p.stderr + p.stdout, error);
    return p.stdout.trim();
  }
  function write(name, data, mode = 0o600) {
    const file = join(path, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, data, { mode });
  }
  return { path, write, run, env, toolRoot };
}

function shell({ write, run, toolRoot }, id) {
  const zsh = (cmd, opts) => run("zsh", ["-f", "-c", cmd], opts);
  if (["style", "shared-root", "recipe"].includes(id)) {
    const project = id === "recipe";
    const file = project ? ".agents/skills/verify-pubmax/SKILL.md" : ".agents/skills/asd-ste100/SKILL.md";
    const missing = project ? "~/.agents/skills/verify-pubmax/SKILL.md" : "~/.codex/skills/asd-ste100/SKILL.md";
    write(project ? file : "home/" + file, "skill fixture");
    const vars = { HOME: zsh("pwd") + "/home" };
    zsh("cat " + missing, { status: 1, error: /No such file or directory/, vars });
    assert.equal(zsh("cat " + (project ? file : "~/" + file), { vars }), "skill fixture");
    const name = project ? "verify-pubmax" : "asd-ste100";
    const read = (skill, options) => run(process.execPath, [join(toolRoot, "scripts/read-skill.mjs"), skill], { vars, ...options });
    write("home/.codex/skills/" + name + "/SKILL.md", "harness copy");
    if (project) write("home/" + file, "shared copy");
    assert.equal(read(name), "skill fixture");
    read("absent", { status: 1, error: /Missing skill/ });
    read("../other", { status: 2, error: /Usage/ });
    return "No such file or directory";
  }
  if (["exit", "log"].includes(id)) {
    zsh("(exit 7); status=$?; print $status; exit $status", { status: 1, error: /read-only variable: status/ });
    assert.equal(zsh("(exit 7); result=$?; print $result; exit $result", { status: 7 }), "7");
    return "read-only variable: status";
  }
  if (id === "search-path") {
    write("first.txt", "first\n");
    write("second.txt", "second\n");
    zsh('for path in first.txt second.txt; do cat "$path"; done', { status: 127, error: /command not found: cat/ });
    assert.equal(zsh('for file_name in first.txt second.txt; do cat "$file_name"; done'), "first\nsecond");
    return "command not found: cat";
  }
  const miss = { status: 1, error: /no matches found:/ };
  if (id === "route") {
    const file = "app/pubs/[id]/page.tsx";
    const lines = Array.from({ length: 11 }, (_, i) => "target-" + (i + 1));
    write(file, lines.join("\n") + "\n");
    const read = () => zsh("head '" + file + "'");
    const firstTen = lines.slice(0, 10).join("\n");
    zsh("head -n 10 " + file, miss);
    assert.equal(read(), firstTen);
    // Once a sibling matches the glob, the same wrong command silently succeeds.
    write("app/pubs/i/page.tsx", "other venue\n");
    assert.equal(zsh("head -n 10 " + file), "other venue");
    assert.equal(read(), firstTen);
    return "no matches found, then a silent read of the wrong file";
  }
  if (["optional", "artifacts"].includes(id)) {
    const png = id === "artifacts";
    const dir = png ? "artifacts" : "test-results";
    const name = png ? "*.png" : "error-context.md";
    write(dir + "/unrelated", "");
    zsh(png ? "ls artifacts/*.png" : "ls test-results/**/error-context.md", miss);
    const find = "find " + dir + " -type f -name '" + name + "'";
    assert.equal(zsh(find), "");
    const hit = png ? "artifacts/a.png" : "test-results/guest/error-context.md";
    write(hit, "");
    assert.equal(zsh(find), hit);
  } else {
    const query = id === "query";
    const arg = query ? "/checks?page=2" : "app/api/[[...unmatched]]/route.ts";
    const cmd = query ? "printf '%s\\n' " : "cat ";
    if (!query) write(arg, "route fixture");
    zsh(cmd + arg, miss);
    assert.equal(zsh(cmd + "'" + arg + "'"), query ? arg : "route fixture");
  }
  return "no matches found";
}

function packages({ path, run, write }, id) {
  if (id === "npm-script") {
    write("package.json", JSON.stringify({ name: "fixture", scripts: {
      "build:discover-board": "node board.mjs", "build:city": "node city.mjs",
    } }));
    write("board.mjs", "console.log('board ready')");
    run("npm", ["run", "build:board"], { status: 1, error: /missing script:.*build:board/i });
    assert.match(run("npm", ["run"]), /build:discover-board/);
    assert.equal(run("npm", ["run", "--silent", "build:discover-board"]), "board ready");
    return "Missing script";
  }
  if (id === "command") {
    symlinkSync(join(root, "node_modules"), join(path, "node_modules"), "dir");
    run("zsh", ["-f", "-c", "vitest --version"], {
      status: 127, error: /command not found: vitest/, vars: { PATH: "/usr/bin:/bin" },
    });
    assert.match(run("./node_modules/.bin/vitest", ["--version"]), /vitest\//);
    return "command not found: vitest";
  }
  if (id === "vitest") {
    const version = ["node_modules/vitest/vitest.mjs", "--version"];
    run(process.execPath, version, { status: 1, error: /Cannot find module .*vitest/ });
    write("package.json", JSON.stringify({ name: "scratch", version: "1.0.0",
      dependencies: { vitest: "file:" + join(root, "node_modules/vitest") } }));
    run("npm", ["install", "--package-lock-only", "--offline"]);
    run("npm", ["ci", "--offline"]);
    assert.match(run(process.execPath, version), /vitest\//);
    return "Cannot find module vitest";
  }
  if (id === "install") {
    write("package.json", '{"name":"scratch","version":"1.0.0","dependencies":{"sample":"file:sample"}}');
    write("sample/package.json", '{"name":"sample","version":"1.0.0"}');
    run("npm", ["install", "--package-lock-only", "--offline"]);
    write("node_modules/.package-lock.json", '{"packages":{}}');
    const check = [join(root, "scripts/check_node_modules_fresh.mjs")];
    run(process.execPath, check, { status: 1, error: /node_modules is older than package-lock.json/ });
    run("npm", ["ci", "--offline"]);
    run(process.execPath, check);
    return "node_modules is older than package-lock.json";
  }
  const name = id === "library" ? "tsx" : "playwright";
  const script = "import '" + name + "';\nconsole.log('loaded')";
  write("outside.mjs", script);
  write("repo/artifacts/inside.mjs", script);
  symlinkSync(join(root, "node_modules"), join(path, "repo/node_modules"), "dir");
  run(process.execPath, ["outside.mjs"], { status: 1, error: new RegExp("Cannot find package '" + name + "'") });
  assert.equal(run(process.execPath, ["repo/artifacts/inside.mjs"]), "loaded");
  return "ERR_MODULE_NOT_FOUND: " + name;
}

function guides({ path, run }) {
  const docs = "node_modules/next/dist/docs";
  symlinkSync(join(root, "node_modules"), join(path, "node_modules"), "dir");
  run("test", ["-f", docs + "/01-app/01-getting-started/02-project-structure.md"], { status: 1 });
  const files = run("find", [docs, "-type", "f"]).split("\n");
  const guide = files.find(file => file.includes("/app/") && file.endsWith("/project-structure.md"));
  assert.ok(guide);
  run("test", ["-s", guide]);
  return "missing guide under 01-app";
}

function patchContext({ write, run }) {
  write("plan.txt", "title=Plan\nlabel=Updated\n");
  const patch = label => "*** Begin Patch\n*** Update File: plan.txt\n@@\n-title=Plan\n+title=Evening\n label=" +
    label + "\n*** End Patch";
  const native = run("apply_patch", [patch("Old")], {
    status: 1, error: /Failed to find expected lines/, optional: true,
  });
  function gitPatch(label, options) {
    write("edit.diff", "--- a/plan.txt\n+++ b/plan.txt\n@@ -1,2 +1,2 @@\n-title=Plan\n+title=Evening\n label=" + label + "\n");
    run("git", ["apply", "edit.diff"], options);
  }
  if (native === null) gitPatch("Old", { status: 1, error: /patch does not apply/ });
  assert.equal(run("cat", ["plan.txt"]), "title=Plan\nlabel=Updated");
  if (native === null) gitPatch("Updated");
  else run("apply_patch", [patch("Updated")]);
  assert.equal(run("cat", ["plan.txt"]), "title=Evening\nlabel=Updated");
  return native === null ? "git apply: patch does not apply" : "Failed to find expected lines";
}

async function refused() {
  const host = "127.0.0.1";
  const server = createServer((req, res) => res.end(JSON.stringify({ ok: true, gitCommitSha: "fixture" })));
  server.listen(0, host);
  await once(server, "listening");
  const { port } = server.address();
  await new Promise(done => server.close(done));
  const socket = connect({ host, port });
  try {
    await assert.rejects(once(socket, "connect"), { code: "ECONNREFUSED" });
  } finally {
    socket.destroy();
  }
  server.listen(0, host);
  await once(server, "listening");
  try {
    const version = await fetch("http://" + host + ":" + server.address().port + "/api/version");
    assert.deepEqual(await version.json(), { ok: true, gitCommitSha: "fixture" });
  } finally {
    server.close();
  }
  return "ECONNREFUSED";
}

async function portConflict({ path, run, env, write, toolRoot }) {
  run("git", ["init", "-q", "-b", "proof"]);
  run("git", ["commit", "-qm", "base", "--allow-empty"]);
  symlinkSync(join(toolRoot, "package.json"), join(path, "package.json"));
  let sha = run("git", ["rev-parse", "HEAD"]);
  write(".next/BUILD_ID", "fixture");
  write("node_modules/.bin/next", `#!/usr/bin/env node
const { createServer } = require("node:http");
const app = createServer((req, res) => {
  if (req.url === "/api/version") return res.end(JSON.stringify({ ok: true, gitCommitSha: "${sha}" }));
  res.writeHead(200, { "content-type": "text/html", "x-nextjs-prerender": "1" });
  res.end("<!doctype html><h1>Private proof server</h1>");
});
app.on("error", error => { console.error(error.code); process.exitCode = 1; });
app.listen(Number(process.env.PORT), "127.0.0.1", () => console.log("Ready in 1ms"));
`, 0o700);
  let checks = 0;
  const other = createServer((_req, res) => res.end("<h1>Different build</h1>"));
  other.listen(0, "127.0.0.1");
  await once(other, "listening");
  const busy = createServer((req, res) => {
    if (req.url === "/redirect") {
      res.writeHead(302, { location: "http://127.0.0.1:" + other.address().port + "/" });
      return res.end();
    }
    if (req.url === "/api/version") {
      checks++;
      res.end(JSON.stringify({ ok: true, gitCommitSha: sha }));
    } else {
      res.writeHead(200, { "content-type": "text/html", "x-nextjs-prerender": "1" });
      res.end("<!doctype html><h1>Another worktree</h1>");
    }
  });
  busy.listen(0, "127.0.0.1");
  await once(busy, "listening");
  try {
    const port = busy.address().port;
    // A worker on the same commit can answer before our own startup fails.
    // Isolate the port check from the separate empty browser cache check.
    const proof = (...args) => promisify(execFile)(process.execPath,
      [join(toolRoot, "scripts/design-proof.mjs"), "--page", "home=/", "--out", "shots", ...args],
      { cwd: path, env: { ...env, UI_UX_BROWSER_CHANNEL: "chrome" } });
    const conflict = await proof("--start", "--port", String(port)).then(() => null, error => error);
    if (!conflict) {
      const files = readdirSync(join(path, "shots")).filter(f => f.endsWith(".png"));
      throw new Error("Accepted another server and wrote " + files.length + " images on an occupied port");
    }
    assert.equal(conflict.code, 1);
    assert.match(conflict.stderr, /EADDRINUSE[\s\S]*exited before startup/);
    assert.equal(checks, 0);
    const baseUrl = "http://127.0.0.1:" + port;
    await assert.rejects(proof("--base-url", baseUrl, "--page", "other=/redirect"), {
      code: 1, stderr: /left the verified origin/,
    });
    assert.deepEqual(readdirSync(join(path, "shots")), []);
    sha = "0".repeat(40);
    await assert.rejects(proof("--base-url", "http://127.0.0.1:" + port), { code: 1, stderr: /does not match/ });
    assert.equal(checks, 2);
    assert.deepEqual(readdirSync(join(path, "shots")), []);
    symlinkSync("shots", join(path, "alias"), "dir");
    await assert.rejects(proof("--start", "--before", "alias"), { code: 1, stderr: /separate before and after/ });
    await proof("--start");
    assert.deepEqual(readdirSync(join(path, "shots")).sort(), [
      "contact-sheet.png", "home-1440-dark.png", "home-1440-light.png", "home-390-dark.png", "home-390-light.png",
    ]);
    assert.equal(checks, 2);
    assert.equal(busy.listening, true);
    return "EADDRINUSE";
  } finally {
    busy.close();
    other.close();
  }
}

function build({ path, run, write, toolRoot }, id) {
  const dist = id === "before" ? ".next-before" : ".next-verify";
  symlinkSync(join(toolRoot, "package.json"), join(path, "package.json"));
  if (id === "build") {
    run("git", ["init", "-q", "-b", "proof"]);
    write("public/data/manifest.json", "{}");
    run("git", ["add", "public/data"]);
    run("git", ["commit", "-qm", "base"]);
    // The real wrapper must retain the build and revert the generated data.
    write("build.mjs", `import { mkdirSync, writeFileSync } from "node:fs";
mkdirSync(process.env.NEXT_DIST_DIR);
writeFileSync(process.env.NEXT_DIST_DIR + "/BUILD_ID", "fixture");
writeFileSync("public/data/manifest.json", '{"generated":true}');`);
    run(process.execPath, [join(toolRoot, "scripts/run-with-restored-next-env.mjs"), process.execPath, "build.mjs"], {
      vars: { NEXT_DIST_DIR: dist, PUBMAX_TRACKED_OUTPUTS: "public/data" },
    });
    assert.equal(readFileSync(join(path, "public/data/manifest.json"), "utf8"), "{}");
  } else {
    write(dist + "/BUILD_ID", "fixture");
  }
  write("node_modules/.bin/next", '#!/bin/sh\ncat "$NEXT_DIST_DIR/BUILD_ID"\n', 0o700);
  run("npm", ["run", "--silent", "start"], { status: 1, error: /\.next\/BUILD_ID is missing/ });
  assert.equal(run("npm", ["run", "--silent", "start"], { vars: { NEXT_DIST_DIR: dist } }), "fixture");
  return "BUILD_ID is missing";
}

function emptyTests({ path, run, write }) {
  symlinkSync(join(root, "node_modules"), join(path, "node_modules"), "dir");
  write("proof.spec.mjs", `import { test } from "@playwright/test";
import { writeFileSync } from "node:fs";
test("open map", () => writeFileSync("ran.txt", test.info().title));`);
  const args = [join(root, "node_modules/@playwright/test/cli.js"), "test", "proof.spec.mjs"];
  const miss = { status: 1, error: /No tests found/ };
  run(process.execPath, [...args, "--grep", "show map", "--workers=1"], miss);
  run(process.execPath, [...args, "--grep", "show map", "--workers=2"], miss);
  assert.match(run(process.execPath, [...args, "--list"]), /open map/);
  run(process.execPath, [...args, "--grep", "open map$"]);
  assert.equal(run("cat", ["ran.txt"]), "open map");
  return "No tests found";
}

async function browserProbe({ run, path, toolRoot }, id) {
  if (id === "browser" || id === "evidence-browser") {
    // Playwright selects its registry at import time. Use a fresh child for the empty cache.
    const launch = (operation) => [
      "--input-type=module", "-e",
      "import { chromium } from " + JSON.stringify(import.meta.resolve("playwright")) +
      "; import * as api from " + JSON.stringify(pathToFileURL(join(toolRoot, "scripts/lib/uiUxBattleTestBrowser.mjs")).href) +
      "; const b = await " + operation + "; await b.close()",
    ];
    const vars = { PLAYWRIGHT_BROWSERS_PATH: join(path, "empty") };
    run(process.execPath, launch("chromium.launch()"), { status: 1, error: /Executable doesn't exist/, vars });
    const proofLaunch = "api.launchProofBrowser ? api.launchProofBrowser(chromium) : chromium.launch(api.uiUxChromiumLaunchOptions())";
    run(process.execPath, launch("(" + proofLaunch + ")"), { error: /Trying installed Google Chrome/, vars });
    return "Executable doesn't exist";
  }
  const { chromium } = await import("playwright");
  // Locator failures must stay independent of the application launcher and browser cache.
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage();
    if (id === "intercept") {
      await page.setContent(`
        <button onclick="this.nextElementSibling.value++">Select pub</button><output>0</output>
        <dialog><form method="dialog"><button>Dismiss</button></form></dialog>
        <script>document.querySelector('dialog').showModal()</script>
      `);
      const select = page.getByRole("button", { name: "Select pub" });
      await assert.rejects(select.click(), error =>
        error.name === "TimeoutError" && /intercepts pointer events/.test(error.message));
      const count = page.locator("output");
      assert.equal(await count.textContent(), "0");
      await page.getByRole("dialog").getByRole("button", { name: "Dismiss" }).click();
      await select.click();
      assert.equal(await count.textContent(), "1");
      return "locator.click: Timeout while the dialog intercepts pointer events";
    }
    if (id === "ref") {
      await page.setContent(`
        <button onclick="document.body.replaceChildren(document.querySelector('template').content)">Open</button>
        <button>Dismiss</button>
        <template><dialog open><button onclick="this.remove()">Dismiss</button></dialog></template>
      `);
      const stale = await page.getByRole("button", { name: "Dismiss" }).elementHandle();
      await page.getByRole("button", { name: "Open" }).press("Enter");
      await assert.rejects(stale.click(), /not attached to the DOM/);
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("button", { name: "Dismiss" }).press("Enter");
      assert.equal(await dialog.getByRole("button").count(), 0);
      assert.ok(await dialog.isVisible());
      return "Element is not attached to the DOM";
    }
    if (id === "closed") {
      await page.context().close();
      await assert.rejects(page.title(), /Target page, context or browser has been closed/);
      const current = await browser.newPage();
      await current.setContent('<button onclick="this.nextElementSibling.hidden=false">Search</button><p hidden>Result</p>');
      await current.getByRole("button", { name: "Search" }).click();
      await current.getByText("Result").waitFor();
      return "Target page, context or browser has been closed";
    }
    if (id === "waiting") {
      await page.setContent('<button onclick="document.querySelector(\'dialog\').showModal()">Sign in</button>' +
        "<dialog><h2>Sign in</h2></dialog>");
      const heading = page.getByRole("heading", { name: "Sign in" });
      await assert.rejects(heading.waitFor(), /Timeout .* exceeded/);
      await page.getByRole("button", { name: "Sign in" }).click();
      await heading.waitFor();
      return "locator.waitFor: Timeout";
    }
    const nav = id === "navigation";
    const label = nav ? "Plan" : "Plan a pub crawl";
    const target = nav ? '<a href="/plan">Plan</a>' : "<h1>Plan a pub crawl</h1>";
    const landmark = nav ? "nav" : "dialog";
    await page.setContent("<footer>" + target + "</footer><" + landmark + " open>" + target + "</" + landmark + ">");
    const get = scope => scope.getByRole(nav ? "link" : "heading", { name: label, exact: true });
    await assert.rejects(get(page).textContent(), /strict mode violation/);
    const unique = get(page.getByRole(nav ? "navigation" : "dialog"));
    assert.equal(await unique.textContent(), label);
    return "strict mode violation";
  } finally {
    await browser.close();
  }
}

function typeMismatch({ run, write }) {
  const check = [join(root, "node_modules/typescript/bin/tsc"), "--noEmit", "--skipLibCheck", "label.ts"];
  write("label.ts", "const count = 10; export const label: string = count;");
  run(process.execPath, check, { status: 2, error: /TS2322: Type 'number' is not assignable to type 'string'/ });
  write("label.ts", "const count = 10; export const label: string = String(count);");
  run(process.execPath, check);
  return "TypeScript rejected a numeric label";
}

async function versionMissing({ path, env, write }) {
  const name = "fixture-venue";
  const registry = createServer((req, res) => {
    if (req.url !== "/" + name) return res.writeHead(404).end();
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ name, "dist-tags": { latest: "1.0.0" },
      versions: { "1.0.0": { name, version: "1.0.0", dist: { tarball: url + "/unused.tgz" } } } }));
  });
  registry.listen(0, "127.0.0.1");
  await once(registry, "listening");
  const url = "http://127.0.0.1:" + registry.address().port;
  try {
    write("package.json", JSON.stringify({ name: "fixture", private: true, version: "1.0.0" }));
    const resolve = version => promisify(execFile)("npm",
      ["install", "--package-lock-only", "--registry=" + url, name + "@" + version],
      { cwd: path, env: { ...env, npm_config_offline: "false", npm_config_fetch_retries: "0", npm_config_fund: "false" } });
    await assert.rejects(resolve("2.0.0"), err => err.code === 1 && /ETARGET/.test(err.stderr));
    await resolve("1.0.0");
    const lock = JSON.parse(readFileSync(join(path, "package-lock.json"), "utf8"));
    assert.equal(lock.packages["node_modules/" + name].version, "1.0.0");
    assert.ok(!readdirSync(path).includes("node_modules"));
    return "no matching package version (ETARGET)";
  } finally {
    registry.close();
  }
}

function parseReview({ run }, id) {
  if (id === "payload") {
    const error = run(process.execPath, ["-e", "console.log('Unavailable'); process.exitCode=1"], { status: 1 });
    assert.throws(() => JSON.parse(error), SyntaxError);
    const ok = run(process.execPath, ["-e", "console.log(JSON.stringify({state:'pending'}))"]);
    assert.equal(JSON.parse(ok).state, "pending");
    return "invalid JSON";
  }
  const response = run(process.execPath, ["-e", "console.log(JSON.stringify({findings:['revision changed']}))"]);
  const partial = response.slice(0, response.indexOf("[") + 1);
  assert.throws(() => JSON.parse(partial), /Unexpected end|Expected .* JSON|Unterminated/);
  assert.deepEqual(JSON.parse(response).findings, ["revision changed"]);
  return "truncated JSON";
}

function diagnostics({ run, write, path }, id) {
  const git = (...args) => run("git", args);
  const zsh = (cmd, options) => run("zsh", ["-f", "-c", cmd], options);
  git("init", "-q", "-b", "task");
  git("commit", "-qm", "base", "--allow-empty");
  const base = git("rev-parse", "HEAD");
  if (id === "git-exclude") {
    for (const file of ["source.ts", "__tests__/one.ts", "components/__tests__/one.ts"]) write(file, "added");
    git("add", ".");
    const diff = ["diff", "--cached", "--name-only", "--", "."];
    run("git", [...diff, ":!__tests__"], { status: 128, error: /Unimplemented pathspec magic '_'/ });
    assert.equal(git(...diff, ":(exclude,top)__tests__/**"), "components/__tests__/one.ts\nsource.ts");
    return "Unimplemented pathspec magic";
  }
  if (id === "masked") {
    write(".agents/skills/asd-ste100/SKILL.md", "shared");
    const missing = "cat ~/.codex/skills/asd-ste100/SKILL.md";
    zsh(missing + "; git status --short", { status: 0, error: /No such file/ });
    assert.equal(zsh(missing + " && git status --short", { status: 1, error: /No such file/ }), "");
    assert.match(zsh("cat ~/.agents/skills/asd-ste100/SKILL.md && git status --short"), /^shared.*\.agents/);
    return "missing skill masked by successful status";
  }
  if (id === "optional-required") {
    write("artifacts/other", "");
    write("build.txt", "ready\n");
    assert.equal(zsh("ls build.txt artifacts/*.png", { status: 1, error: /no matches found/ }), "");
    const cmd = "cat build.txt && find artifacts -type f -name '*.png'";
    assert.equal(zsh(cmd), "ready");
    write("artifacts/test.png", "");
    assert.equal(zsh(cmd), "ready\nartifacts/test.png");
    rmSync(join(path, "build.txt"));
    assert.equal(zsh(cmd, { status: 1, error: /No such file/ }), "");
    return "optional pattern suppressed required output";
  }
  if (id === "absent-ref") {
    run("git", ["diff", "origin/main"], { status: 128, error: /ambiguous argument/ });
    const ref = ["rev-parse", "--verify", "--quiet", "origin/main"];
    run("git", ref, { status: 1 });
    git("update-ref", "refs/remotes/origin/main", base);
    assert.equal(git(...ref), base);
    return "ambiguous argument";
  }
  if (id === "untracked-next") {
    write("next-env.d.ts", "private");
    run("git", ["restore", "next-env.d.ts"], { status: 1, error: /did not match any file/ });
    const restore = "if git ls-files --error-unmatch -- next-env.d.ts >/dev/null 2>&1; then git restore -- next-env.d.ts; fi";
    zsh(restore);
    assert.equal(run("cat", ["next-env.d.ts"]), "private");
    git("add", "next-env.d.ts");
    write("next-env.d.ts", "generated");
    zsh(restore);
    assert.equal(run("cat", ["next-env.d.ts"]), "private");
    return "untracked Next declaration";
  }
  write("public/data/sample.json", "{}");
  git("add", ".");
  git("commit", "-qm", "no-mistakes(ci): rebuild");
  const commit = git("rev-parse", "HEAD");
  git("revert", "--no-edit", "HEAD");
  const cli = [join(root, "scripts/check_review_scope.mjs"), "--base", base, "--head", "HEAD"];
  assert.equal(JSON.parse(run(process.execPath, cli)).ok, true);
  const study = target => [...cli, "--ci-commits", "--target", target];
  const result = JSON.parse(run(process.execPath, study(base), { status: 1, error: /bundled data/ }));
  assert.deepEqual(result.ciChurn, [{ sha: commit, path: "public/data/sample.json", category: "ci-data" }]);
  assert.equal(JSON.parse(run(process.execPath, study(commit))).ok, true);
  return "reverted CI change absent from net diff";
}

async function field({ run, path, write }, id) {
  if (id === "build-revision") {
    const { requireDataRevision } = await import("../../lib/dataRevision.mjs");
    const env = { NODE_ENV: "production" };
    assert.throws(() => requireDataRevision(env), /A deploy revision is required/);
    const sha = "1234".repeat(10);
    assert.equal(requireDataRevision({ ...env, PUBMAX_BUILD_COMMIT_SHA: sha }), sha.slice(0, 12));
    return "production revision missing";
  }
  if (id === "script-input") {
    const setup = 'const title = "Plan"; const write = value => console.log(value.title);';
    write("input.mjs", setup + 'write({title: ${title}})');
    run(process.execPath, ["--check", "input.mjs"], { status: 1, error: /SyntaxError:/ });
    write("input.mjs", setup + 'write({title: title})');
    assert.equal(run(process.execPath, ["input.mjs"]), "Plan");
    return "invalid JavaScript argument";
  }
  if (id === "image-package") {
    run("python3", ["-IS", "-c", "from PIL import Image"], { status: 1, error: /No module named 'PIL'/ });
    const { default: sharp } = await import("sharp");
    const png = await sharp({ create: { width: 19, height: 12, channels: 3, background: "white" } }).png().toBuffer();
    const meta = await sharp(png).metadata();
    assert.deepEqual([meta.format, meta.width, meta.height], ["png", 19, 12]);
    return "PIL unavailable in an isolated Python environment";
  }
  symlinkSync(join(root, "node_modules"), join(path, "node_modules"), "dir");
  write("check.mjs", 'import "server-only"; console.log("loaded");');
  run(process.execPath, ["check.mjs"], { status: 1, error: /cannot be imported from a Client Component/ });
  assert.equal(run(process.execPath, ["--conditions=react-server", "check.mjs"]), "loaded");
  return "missing react-server condition";
}

const probes = [
  [field, ["build-revision", "server-import", "script-input", "image-package"]],
  [diagnostics, ["git-exclude", "masked", "optional-required", "absent-ref", "untracked-next", "ci-history"]],
  [shell, ["style", "shared-root", "recipe", "route", "nested", "optional", "artifacts", "query", "exit", "log", "search-path"]],
  [packages, ["install", "temp-import", "library", "vitest", "command", "npm-script"]],
  [checkout, ["checkout", "review-copy", "revision", "ancestry", "pipe", "conflict", "cwd", "moved-file", "lease",
    "unknown-flag", "unsaved", "previous-copy", "missing-scope", "index-owner", "local-setting", "moved-tip"]],
  [typeMismatch, ["typed-label"]], [versionMissing, ["package-version"]],
  [build, ["build", "before"]],
  [browserProbe, ["browser", "evidence-browser", "heading", "navigation", "waiting", "closed", "ref", "intercept"]],
  [emptyTests, ["empty"]], [portConflict, ["port"]], [parseReview, ["review", "payload"]],
  [guides, ["guides"]], [patchContext, ["context"]], [refused, ["refused"]],
];

export async function replay(tasks, toolRoot = root) {
  let reproduced = 0;
  let failed = 0;
  for (const { id, signal, probe: enabled } of tasks) {
    if (signal === "control" || enabled === false) {
      console.log("Model only", id);
      continue;
    }
    const dir = mkdtempSync(join(tmpdir(), "pubmax-action-"));
    try {
      const [probe] = probes.find(([, ids]) => ids.includes(id)) ?? [];
      assert.ok(probe, "No probe registered for " + id);
      const symptom = await probe(workspace(dir, toolRoot), id);
      console.log("Reproduced and recovered", id, "-", symptom);
      reproduced++;
    } catch (error) {
      console.error("Unconfirmed", id, error.message);
      failed++;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  console.log("Paired probes", reproduced, "confirmed,", failed, "unconfirmed,", tasks.length - reproduced - failed, "model only");
  if (failed) process.exitCode = 1;
}
