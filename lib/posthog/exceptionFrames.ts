/**
 * Stack frames PostHog error tracking may receive: first-party code locations
 * only. A frame keeps its file, function, line and column, never source
 * context, variables or a query string. The message never enters a frame.
 */

const MAX_FRAMES = 30;
const MAX_POSITION = 10_000_000;
const SAFE_FUNCTION = /^[\w$.<>[\] ]{1,80}$/;
const SAFE_BROWSER_CHUNK = /^\/_next\/static\/[\w.~\-/[\]()@+%]{1,300}\.m?js$/;
const SAFE_SERVER_PATH = /^[\w.~\-/[\]()@+]{1,300}\.(?:m?js|tsx?)$/;
const V8_FRAME = /^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?$/;

type FramePlatform = "web:javascript" | "node:javascript";

type ExceptionFrame = {
  platform: FramePlatform;
  filename: string;
  function: string;
  lineno?: number;
  colno?: number;
  in_app: true;
};

export type ExceptionStacktrace = { type: "raw"; frames: ExceptionFrame[] };

function position(value: unknown): number | undefined {
  const number = typeof value === "string" ? Number(value) : value;
  return typeof number === "number" && Number.isInteger(number) && number >= 0 && number <= MAX_POSITION
    ? number
    : undefined;
}

function frame(platform: FramePlatform, filename: string, fn: unknown, line: unknown, column: unknown): ExceptionFrame {
  const lineno = position(line);
  const colno = position(column);
  return {
    platform,
    filename,
    function: typeof fn === "string" && SAFE_FUNCTION.test(fn) ? fn : "?",
    ...(lineno === undefined ? {} : { lineno }),
    ...(colno === undefined ? {} : { colno }),
    in_app: true,
  };
}

function stacktrace(frames: ExceptionFrame[]): ExceptionStacktrace | undefined {
  return frames.length ? { type: "raw", frames } : undefined;
}

/** A browser chunk on the page's own origin, without its query or hash. */
function browserChunk(filename: unknown, origin: string): string | null {
  if (typeof filename !== "string") return null;
  let url: URL;
  try {
    url = new URL(filename);
  } catch {
    return null;
  }
  if (url.origin !== origin || !SAFE_BROWSER_CHUNK.test(url.pathname)) return null;
  return `${url.origin}${url.pathname}`;
}

/**
 * Rebuilds SDK-parsed browser frames. PostHog orders frames oldest first, so
 * the frames nearest the crash are the last ones and the cap keeps those.
 */
export function firstPartyBrowserStacktrace(raw: unknown, origin: string | null): ExceptionStacktrace | undefined {
  if (!origin || !raw || typeof raw !== "object") return undefined;
  const rawFrames = (raw as Record<string, unknown>).frames;
  if (!Array.isArray(rawFrames)) return undefined;
  const frames = rawFrames.flatMap((candidate) => {
    if (!candidate || typeof candidate !== "object") return [];
    const entry = candidate as Record<string, unknown>;
    const filename = browserChunk(entry.filename, origin);
    return filename ? [frame("web:javascript", filename, entry.function, entry.lineno, entry.colno)] : [];
  });
  return stacktrace(frames.slice(-MAX_FRAMES));
}

/**
 * Parses a V8 stack into frames under `root`, as paths relative to it. The
 * header line carries the message, so a stack that does not start with it is
 * refused rather than guessed at: a message line could imitate a frame.
 */
export function firstPartyServerStacktrace(error: unknown, root: string): ExceptionStacktrace | undefined {
  if (!(error instanceof Error) || typeof error.stack !== "string" || !root) return undefined;
  const header = String(error);
  if (!error.stack.startsWith(`${header}\n`)) return undefined;
  const prefix = root.endsWith("/") ? root : `${root}/`;
  const frames: ExceptionFrame[] = [];
  for (const line of error.stack.slice(header.length + 1).split("\n")) {
    if (frames.length === MAX_FRAMES) break;
    const match = V8_FRAME.exec(line);
    if (!match?.[2]) continue;
    const [, fn, location = "", lineno, colno] = match;
    const path = location.startsWith("file://") ? location.slice("file://".length) : location;
    if (!path.startsWith(prefix)) continue;
    const relative = path.slice(prefix.length);
    if (relative.split("/").includes("node_modules") || !SAFE_SERVER_PATH.test(relative)) continue;
    frames.push(frame("node:javascript", relative, fn, lineno, colno));
  }
  return stacktrace(frames.reverse());
}
