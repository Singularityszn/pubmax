import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";

import type { SocialInteractionActor } from "@/lib/socialInteractions";
import { trustedSigningKey } from "@/lib/trustedSigningKey.server";

export type PageInput = { cursor?: string | null; limit?: number };
export type Page<T> = { items: T[]; nextCursor: string | null };

export class SocialInteractionStoreError extends Error {
  constructor(
    public readonly code:
      | "NOT_FOUND"
      | "FORBIDDEN"
      | "COMMENTS_NOT_ALLOWED"
      | "INVALID_INTERACTION"
      | "INVALID_CURSOR"
      | "IDEMPOTENCY_CONFLICT"
      | "EDIT_CONFLICT"
      | "STAFF_REQUIRED",
    message: string,
  ) {
    super(message);
  }
}

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

export function limit(value: number | undefined): number {
  if (value === undefined) return DEFAULT_LIMIT;
  if (!Number.isInteger(value) || value < 1 || value > MAX_LIMIT) {
    throw new SocialInteractionStoreError("INVALID_CURSOR", "Page size must be between 1 and 50.");
  }
  return value;
}

function cursorSignature(encoded: string, viewerProfileId: string, scope: string): Buffer {
  return createHmac("sha256", trustedSigningKey())
    .update(`social-interaction-cursor:v1:${viewerProfileId}:${scope}:${encoded}`)
    .digest();
}

function encodeCursor(value: { createdAt: string; id: string }, viewerProfileId: string, scope: string): string {
  // Only the position travels. A page row also carries its post and, for a
  // hidden-name post, the author's real handle, and a cursor is not secret.
  const encoded = Buffer.from(JSON.stringify({ v: 1, createdAt: value.createdAt, id: value.id }), "utf8").toString("base64url");
  return `${encoded}.${cursorSignature(encoded, viewerProfileId, scope).toString("base64url")}`;
}

function decodeCursor(raw: string | null | undefined, viewerProfileId: string, scope: string): { createdAt: string; id: string } | null {
  if (!raw) return null;
  try {
    if (raw.length > 1_000) throw new Error("invalid");
    const [encoded, signatureText, extra] = raw.split(".");
    if (!encoded || !signatureText || extra) throw new Error("invalid");
    const signature = Buffer.from(signatureText, "base64url");
    const expected = cursorSignature(encoded, viewerProfileId, scope);
    if (signature.length !== expected.length || !timingSafeEqual(signature, expected)) throw new Error("invalid");
    const value = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as Record<string, unknown>;
    if (value.v !== 1 || typeof value.createdAt !== "string" || !Number.isFinite(Date.parse(value.createdAt)) || typeof value.id !== "string") {
      throw new Error("invalid");
    }
    return { createdAt: value.createdAt, id: value.id };
  } catch {
    throw new SocialInteractionStoreError("INVALID_CURSOR", "That page is not valid.");
  }
}

function newest<T extends { createdAt: string; id: string }>(left: T, right: T): number {
  return right.createdAt.localeCompare(left.createdAt) || right.id.localeCompare(left.id);
}

export function oldest<T extends { createdAt: string; id: string }>(left: T, right: T): number {
  return left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id);
}

function afterCursor<T extends { createdAt: string; id: string }>(row: T, cursor: { createdAt: string; id: string } | null): boolean {
  return !cursor || row.createdAt < cursor.createdAt || (row.createdAt === cursor.createdAt && row.id < cursor.id);
}

export function makePage<T extends { createdAt: string; id: string }>(
  rows: T[],
  viewer: SocialInteractionActor,
  scope: string,
  input: PageInput,
): Page<T> {
  const size = limit(input.limit);
  const cursor = decodeCursor(input.cursor, viewer.profileId, scope);
  const matches = rows.filter((row) => afterCursor(row, cursor)).sort(newest);
  const items = matches.slice(0, size);
  const last = items.at(-1);
  return {
    items,
    nextCursor: matches.length > size && last
      ? encodeCursor(last, viewer.profileId, scope)
      : null,
  };
}

export function durableCursor(
  raw: string | null | undefined,
  viewer: SocialInteractionActor,
  scope: string,
): { createdAt: string; id: string } | null {
  return decodeCursor(raw, viewer.profileId, scope);
}

export function durablePage<T extends { id: string; createdAt: string }>(
  rows: T[],
  viewer: SocialInteractionActor,
  scope: string,
  size: number,
): Page<T> {
  const items = rows.slice(0, size);
  const last = items.at(-1);
  return {
    items,
    nextCursor: rows.length > size && last ? encodeCursor(last, viewer.profileId, scope) : null,
  };
}
