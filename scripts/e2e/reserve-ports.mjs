import { randomInt } from "node:crypto";
import { createServer } from "node:net";

// Below the Linux (32768+) and macOS (49152+) ephemeral ranges, so outgoing connections never take one.
const LOW = 20000;
const HIGH = 32000;

function hold(port) {
  return new Promise((resolve) => {
    const server = createServer();
    server.once("error", () => resolve(null));
    // Docker publishes on 0.0.0.0, so a wildcard bind proves the port is free for every service.
    server.listen({ port, host: "0.0.0.0", exclusive: true }, () => resolve(server));
  });
}

function closeAll(servers) {
  return Promise.all([...servers.values()].map((server) => new Promise((resolve) => server.close(resolve))));
}

/** Holds `count` distinct free low ports. Call `release()` just before the services bind them. */
export async function reservePorts(count) {
  const servers = new Map();
  for (let tries = 0; servers.size < count; tries += 1) {
    if (tries >= count * 50) {
      await closeAll(servers);
      throw new Error(`Could not reserve ${count} free ports between ${LOW} and ${HIGH}.`);
    }
    const port = randomInt(LOW, HIGH);
    if (servers.has(port)) continue;
    const server = await hold(port);
    if (server) servers.set(port, server);
  }
  let released;
  return { ports: [...servers.keys()], release: () => (released ??= closeAll(servers)) };
}
