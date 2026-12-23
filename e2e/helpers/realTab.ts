import { spawn } from "node:child_process";
import { rm } from "node:fs/promises";

import { chromium, test, type BrowserContext, type ConnectOverCDPTransport, type Page } from "@playwright/test";

/**
 * Playwright 1.66 turns on focus emulation in every page it attaches to, `noDefaults` or not, and Chrome then
 * reports a hidden or frozen tab as visible. This connection answers that one command itself, so a tab really hides.
 */
async function connectWithRealFocus(endpoint: string) {
  const socket = new WebSocket(endpoint);
  await new Promise<void>((resolve, reject) => {
    socket.addEventListener("open", () => resolve(), { once: true });
    socket.addEventListener("error", () => reject(new Error("The disposable Chrome refused the connection.")), { once: true });
  });
  const transport: ConnectOverCDPTransport = {
    send(message) {
      const { id, method, sessionId } = message as { id: number; method: string; sessionId?: string };
      if (method === "Emulation.setFocusEmulationEnabled") queueMicrotask(() => transport.onmessage?.({ id, sessionId, result: {} }));
      else socket.send(JSON.stringify(message));
    },
    close: () => socket.close(),
  };
  socket.addEventListener("message", ({ data }) => transport.onmessage?.(JSON.parse(String(data))));
  socket.addEventListener("close", () => transport.onclose?.());
  return chromium.connectOverCDP(transport, { noDefaults: true });
}

/** Runs in the first tab of a disposable full Chrome, whose tabs really hide and freeze. */
export async function inRealTab(name: string, port: number, run: (page: Page, context: BrowserContext) => Promise<void>) {
  const launcher = await chromium.launchServer({ channel: "chromium", headless: true });
  const executable = launcher.process().spawnfile;
  await launcher.close();
  const profile = `${process.cwd()}/artifacts/pal-lifecycle-chrome-profile-${name}`;
  // On macOS, a Chrome without --use-mock-keychain waits on the login Keychain and never loads a page.
  // Playwright's own Linux launches pass --no-sandbox too: Ubuntu 24.04 blocks the sandbox's user namespaces.
  const child = spawn(executable, [...(process.platform === "linux" ? ["--no-sandbox"] : []), "--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--use-mock-keychain", "--use-fake-device-for-media-stream", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  const closed = new Promise<void>(resolve => child.once("close", () => resolve())); let stderr = "";
  let browser: Awaited<ReturnType<typeof chromium.connectOverCDP>> | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      child.stderr.on("data", data => { stderr = (stderr + String(data)).slice(-8_000); if (/DevTools listening on \S+\s/.test(stderr)) resolve(); });
      child.on("error", reject);
      child.on("exit", (code, signal) => reject(new Error(`Disposable Chrome exited (code ${code}, signal ${signal}) before DevTools listened. stderr:\n${stderr}`)));
    });
    browser = await connectWithRealFocus(/DevTools listening on (\S+)/.exec(stderr)![1]);
    const context = browser.contexts()[0];
    const page = context.pages()[0];
    await page.setViewportSize({ width: 390, height: 950 });
    await context.grantPermissions(["microphone"], { origin: String(test.info().project.use.baseURL) });
    await run(page, context);
  } finally {
    await browser?.close();
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
    await closed; // "exit" is too early: Chrome's helpers outlive it, share its stderr and still write to the profile.
    await rm(profile, { recursive: true, force: true });
  }
}
