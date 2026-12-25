import { createServer, type Server, type ServerResponse } from "node:http";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { loadWhatsOnTonight } from "@/components/map/useWhatsOnTonight";
import { clearSurfaceCache, SURFACE_CACHE_RETRY_BACKOFF_MS } from "@/lib/surfaceDataCache";

let server: Server;
let origin: string;
let responses: ServerResponse[];
let closedBodies: number;

beforeEach(async () => {
  vi.stubGlobal("window", new EventTarget());
  responses = [];
  closedBodies = 0;
  server = createServer((_request, response) => {
    responses.push(response);
    response.on("close", () => { closedBodies += 1; });
    response.writeHead(200, { "content-type": "application/json" });
    response.write('{"rows":');
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing test server address");
  origin = `http://127.0.0.1:${address.port}`;
});

afterEach(async () => {
  clearSurfaceCache();
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("reads a body that arrives after a slow link spent the timeout on its headers, with one request", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  server.removeAllListeners("request");
  const requested = Promise.withResolvers<void>();
  const body = `[],"servedAt":"${new Date().toISOString()}","sourceObservedAt":"2026-10-07T09:00:00.000Z"}`;
  server.on("request", (_request, response: ServerResponse) => {
    responses.push(response);
    response.on("close", () => { closedBodies += 1; });
    requested.resolve();
    if (responses.length > 1) response.writeHead(200, { "content-type": "application/json" }).end(`{"rows":${body}`);
  });
  const headers = Promise.withResolvers<void>();
  const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
    const response = await fetch(`${origin}${input}`, init);
    headers.resolve();
    return response;
  });
  const pending = loadWhatsOnTonight({ fetchImpl, timeoutMs: 200 });
  await requested.promise;
  await vi.advanceTimersByTimeAsync(199);
  const response = responses[0]!;
  response.writeHead(200, { "content-type": "application/json" });
  response.write('{"rows":');
  await headers.promise;
  await vi.advanceTimersByTimeAsync(1);
  response.end(body);
  await vi.advanceTimersByTimeAsync(SURFACE_CACHE_RETRY_BACKOFF_MS);

  const result = await pending;
  expect(result.status).toBe("empty");
  expect(result.sourceObservedAt).toBe("2026-10-07T09:00:00.000Z");
  expect(fetchImpl).toHaveBeenCalledTimes(1);
});
