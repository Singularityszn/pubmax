// The process boundaries of an in-process pub website amenities run. Each
// runner suite mocks node:child_process and node:fs with these factories. They
// pass every call through until a run arms them, so the scratch setup and the
// spawned smoke run are untouched. This module imports neither module itself:
// a mock factory that imported it back would load before its own mock.

export type Call = { kind: string; url?: string; page?: string; boundary?: string };
type Failure = { operation: "write" | "rename"; path: string; occurrence?: number };

export const boundary = {
  armed: false,
  failure: null as Failure | null,
  fileHits: 0,
  calls: [] as Call[],
};

export function denyBoundary(kind: string): never {
  boundary.calls.push({ kind: "unexpected", boundary: kind });
  throw new Error(`Unexpected external boundary denied: ${kind}`);
}

export function childProcessMock(actual: typeof import("node:child_process")): typeof import("node:child_process") {
  const deny = <T extends (...args: never[]) => unknown>(name: string, real: T): T =>
    ((...args: Parameters<T>) => (boundary.armed ? denyBoundary(`subprocess ${name}`) : real(...args))) as T;
  const execFileSync = ((command: string, args?: readonly string[], ...rest: unknown[]) => {
    if (!boundary.armed) return (actual.execFileSync as (...input: unknown[]) => unknown)(command, args, ...rest);
    if (command !== "gcloud" || JSON.stringify(args) !== JSON.stringify(["auth", "print-access-token"])) {
      return denyBoundary("subprocess execFileSync");
    }
    boundary.calls.push({ kind: "synthetic-token" });
    return "offline-synthetic-token";
  }) as typeof actual.execFileSync;
  const mocked = {
    exec: deny("exec", actual.exec),
    execSync: deny("execSync", actual.execSync),
    execFile: deny("execFile", actual.execFile),
    fork: deny("fork", actual.fork),
    spawn: deny("spawn", actual.spawn),
    spawnSync: deny("spawnSync", actual.spawnSync),
    execFileSync,
  };
  return { ...actual, ...mocked, default: { ...actual, ...mocked } } as typeof actual;
}

export function fsMock(actual: typeof import("node:fs")): typeof import("node:fs") {
  const failAt = (file: unknown, operation: Failure["operation"]) => {
    const failure = boundary.failure;
    if (!boundary.armed || failure?.operation !== operation || !String(file).endsWith(failure.path)) return;
    boundary.fileHits += 1;
    if (boundary.fileHits === (failure.occurrence ?? 1)) {
      boundary.calls.push({ kind: "injected-file-error" });
      throw new Error("Synthetic publication interruption");
    }
  };
  const writeFileSync = ((file: Parameters<typeof actual.writeFileSync>[0], ...args: unknown[]) => {
    failAt(file, "write");
    return (actual.writeFileSync as (...input: unknown[]) => void)(file, ...args);
  }) as typeof actual.writeFileSync;
  const renameSync = ((from: Parameters<typeof actual.renameSync>[0], to: Parameters<typeof actual.renameSync>[1]) => {
    failAt(to, "rename");
    return actual.renameSync(from, to);
  }) as typeof actual.renameSync;
  return { ...actual, writeFileSync, renameSync, default: { ...actual, writeFileSync, renameSync } } as typeof actual;
}
