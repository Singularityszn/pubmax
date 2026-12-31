import { normalizeHandle as normalizeHandleCore } from "@/lib/handleNormalize";

// Keep the narrower public profile signature. The storage boundary accepts unknown.
export const normalizeHandle: (raw: string | null | undefined) => string = normalizeHandleCore;

export function avatarInitialFromHandle(handle: string, displayName?: string): string {
  // A name can stand in for a printed handle, whose @ is nobody's initial.
  const source = displayName?.trim().replace(/^@+/, "") || normalizeHandle(handle).trim();
  return (Array.from(source)[0] ?? "?").toUpperCase();
}
