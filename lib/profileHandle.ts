import { normalizeHandle as normalizeHandleCore } from "@/lib/handleNormalize";

// Keep the narrower public profile signature. The storage boundary accepts unknown.
export const normalizeHandle: (raw: string | null | undefined) => string = normalizeHandleCore;

export function avatarInitialFromHandle(handle: string, displayName?: string): string {
  const source = (displayName?.trim() || normalizeHandle(handle)).trim();
  return (source.charAt(0) || "?").toUpperCase();
}
