import "server-only";

import { createHash, createHmac, randomUUID } from "node:crypto";

import { trustedSigningKey } from "@/lib/trustedSigningKey.server";

/** A request key the client minted once and resends on every retry. */
export function validClientRequestKey(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9._:-]{16,128}$/.test(value);
}

/** A UUID-shaped HMAC of `material`, under the server's signing key. */
export function signedUuid(material: string): string {
  const hex = createHmac("sha256", trustedSigningKey()).update(material).digest("hex").slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20)}`;
}

type ClientRequestKind = "pint-drop" | "round" | "wanted" | "night-memory" | "night-moment";

export function clientRequestRowId(kind: ClientRequestKind, actor: string, key: unknown): string | null {
  if (!validClientRequestKey(key)) return null;
  return signedUuid(`client-request:${kind}:${actor.toLowerCase()}:${key}`);
}

/** The same key with the same words names the same row. Changed words, or no key, name a new one. */
export function savedOnceRowId(kind: ClientRequestKind, actor: string, key: unknown, sent: unknown): string {
  if (!validClientRequestKey(key)) return randomUUID();
  const digest = createHash("sha256").update(JSON.stringify(sent)).digest("hex");
  return signedUuid(`client-request:${kind}:${actor.toLowerCase()}:${key}:${digest}`);
}
