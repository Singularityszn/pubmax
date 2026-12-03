import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { gzipSync } from "node:zlib";
import { parse } from "parse5";

const budgets = JSON.parse(await readFile(new URL("../perf/build-budgets.json", import.meta.url), "utf8"));
const distDir = process.env.NEXT_DIST_DIR || ".next";
const sampleCount = 5;
const inviteTitle = "Build budget invite";

function startServer() {
  for (const file of [".env", ".env.local", ".env.production", ".env.production.local"]) {
    assert.ok(!existsSync(file), `Use a checkout without ${file} for the keyless budget check.`);
  }
  return spawn(process.execPath, [
    "node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", "0",
  ], {
    env: {
      PATH: process.env.PATH,
      NEXT_DIST_DIR: distDir,
      NEXT_TELEMETRY_DISABLED: "1",
      PUBMAX_E2E_KEYLESS: "1",
      PLAN_IDEMPOTENCY_SECRET: randomUUID(),
      RATE_LIMIT_SALT: randomUUID(),
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
}

function serverOrigin(server) {
  const lines = createInterface({ input: server.stdout });
  let timer;
  return new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error("Next did not start within 30 seconds")), 30_000);
    server.once("error", reject);
    server.once("exit", (code) => reject(new Error(`Next stopped before startup (exit ${code})`)));
    lines.on("line", (line) => {
      const origin = /Local:\s+(http:\/\/127\.0\.0\.1:\d+)/.exec(line)?.[1];
      if (origin) resolve(origin);
    });
  }).finally(() => clearTimeout(timer));
}

function postJson(origin, body) {
  return {
    method: "POST",
    headers: { origin, "content-type": "application/json", "idempotency-key": randomUUID() },
    body: JSON.stringify(body),
  };
}

async function createInvite(origin) {
  const url = origin + "/api/plans";
  const response = await fetch(url, {
    ...postJson(origin, {
      title: inviteTitle,
      creatorName: "Benchmark host",
      startTime: new Date(Date.now() + 3 * 3600_000).toISOString(),
      stops: [
        { venueId: "venue-xjf3n0", venueName: "Arnos Arms" },
        { venueId: "venue-1f5ygjb", venueName: "The Bohemia" },
        { venueId: "venue-3h52h", venueName: "The Elephant Inn" },
      ],
    }),
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
  assert.equal(response.status, 201, "Could not create the local Plan fixture");
  const { plan } = await response.json();
  const cookie = response.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
  const member = await fetch(url + "/" + plan.plan.id, {
    headers: { cookie },
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
  assert.equal(member.status, 200, "Could not read the local Plan fixture");
  const { inviteToken } = await member.json();
  assert.match(inviteToken, /^[a-f0-9]{32,64}$/);
  return "/invite/" + inviteToken;
}

async function measure(url, options, verify) {
  const times = [];
  let result;
  for (let run = 0; run <= sampleCount; run += 1) {
    const start = performance.now();
    const response = await fetch(url, {
      ...options(),
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    assert.equal(response.status, 200, `${new URL(url).pathname} did not return HTTP 200`);
    const reader = response.body.getReader();
    let chunk = await reader.read();
    assert.ok(!chunk.done, "The response was empty");
    if (run > 0) times.push(performance.now() - start);
    const decoder = new TextDecoder();
    let body = "";
    while (!chunk.done) {
      body += decoder.decode(chunk.value, { stream: true });
      chunk = await reader.read();
    }
    result = verify(body + decoder.decode());
  }
  times.sort((a, b) => a - b);
  return { result, medianMs: times[Math.floor(times.length / 2)] };
}

function initialScripts(html, { path, mainClass }, origin) {
  const scripts = new Set();
  let foundMain = false;
  let foundInvite = false;
  function visit(node) {
    const attrs = Object.fromEntries((node.attrs ?? []).map(({ name, value }) => [name, value]));
    const classes = attrs.class?.split(/\s+/) ?? [];
    if (node.tagName === "main" && classes.includes(mainClass) && !classes.includes(`${mainClass}--empty`)) {
      foundMain = true;
    }
    if (classes.includes("invite__mat--plan")) foundInvite = true;
    let src;
    if (node.tagName === "script" && !Object.hasOwn(attrs, "nomodule")) src = attrs.src;
    if (node.tagName === "link" &&
      (attrs.rel === "modulepreload" || (attrs.rel === "preload" && attrs.as === "script"))) src = attrs.href;
    if (src) {
      const url = new URL(src, origin);
      if (url.origin === origin && /^\/_next\/static\/[\w./~-]+\.js$/.test(url.pathname)) {
        scripts.add(url.pathname.slice("/_next/".length));
      }
    }
    for (const child of node.childNodes ?? []) visit(child);
  }
  visit(parse(html));
  assert.ok(foundMain && scripts.size > 0, `${path} did not return the expected page and scripts`);
  if (path === "/invite/[token]") {
    assert.ok(foundInvite && html.includes(inviteTitle), "The invite fixture did not render");
  }
  return scripts;
}

const sizes = new Map();
async function gzipBytes(scripts) {
  let total = 0;
  for (const path of scripts) {
    if (!sizes.has(path)) sizes.set(path, gzipSync(await readFile(join(distDir, path))).length);
    total += sizes.get(path);
  }
  return total;
}

const server = startServer();
const failures = [];
function check(route, label, actual, limit) {
  assert.ok(Number.isFinite(limit) && limit > 0, `${route} requires a positive ${label} limit`);
  console.log(`${route} ${label} ${actual.toFixed(1)} (limit ${limit})`);
  if (actual > limit) failures.push(`${route} ${label} exceeded ${limit} (measured ${actual.toFixed(1)})`);
}

try {
  const origin = await serverOrigin(server);
  const invite = await createInvite(origin);
  for (const page of budgets.pages) {
    const path = page.path === "/invite/[token]" ? invite : page.path;
    const { medianMs, result } = await measure(
      origin + path,
      () => ({}),
      (html) => ({
        scripts: initialScripts(html, page, origin),
        htmlDecodedBytes: Buffer.byteLength(html),
      }),
    );
    check(page.path, "gzip JavaScript bytes", await gzipBytes(result.scripts), page.gzipBytes);
    if (page.htmlDecodedBytes !== undefined) {
      check(page.path, "decoded HTML bytes", result.htmlDecodedBytes, page.htmlDecodedBytes);
    }
    check(page.path, "median local TTFB (ms)", medianMs, page.localTtfbMs);
  }
  const { medianMs } = await measure(
    origin + "/api/plans/generate",
    () => postJson(origin, {
      query: "Quiet in Camden for 4",
      context: { nightArea: "camden", stopCount: 3 },
      operationKey: randomUUID(),
    }),
    (body) => {
      assert.equal(JSON.parse(body).stops?.length, 3, "Plan generation did not return three stops");
    },
  );
  check("/api/plans/generate", "median local TTFB (ms)", medianMs, budgets.planGeneration.localTtfbMs);
  assert.deepEqual(failures, [], failures.join("\n"));
} finally {
  server.kill();
}
