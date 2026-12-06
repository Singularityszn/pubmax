const TAIL_BYTES = 16 * 1024;
const TAIL_LINES = 40;

const SECRETS = [
  [/eyJ[\w-]+\.[\w-]+\.[\w-]*/g, "[redacted]"],
  [/\bsb_(?:secret|publishable)_[\w-]+/g, "[redacted]"],
  [/(\/\/[^\s:/@]+:)[^\s@/]+@/g, "$1[redacted]@"],
  [/((?:key|secret|token|password)\w*["']?\s*[:=│]\s*["']?)[^\s"',}│]+/gi, "$1[redacted]"],
];

// Keeps the end of a command's output so a failure can show its cause without its secrets.
export function outputTail() {
  let tail = "";
  let truncated = false;
  return {
    append(chunk) {
      tail += chunk.toString("utf8");
      if (tail.length > TAIL_BYTES) {
        tail = tail.slice(-TAIL_BYTES);
        truncated = true;
      }
    },
    toString() {
      // A cut line could start halfway through a secret, so it is dropped.
      const lines = tail.trimEnd().split("\n").slice(truncated ? 1 : 0).slice(-TAIL_LINES).join("\n");
      return SECRETS.reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), lines);
    },
  };
}
