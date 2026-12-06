// Hand-written types for scripts/e2e/command-output.mjs (allowJs is
// off). Keep in lockstep with the implementation.

export type OutputTail = { append(chunk: Buffer | string): void; toString(): string };

/** Keeps the last lines of a command's output, with secrets redacted when read. */
export function outputTail(): OutputTail;
