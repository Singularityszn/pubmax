export const ADD_LINK_TOKEN_PARAM = "t";
export const ADD_LINK_MAX_ACCEPTS = 25;
export const ADD_LINK_LIFETIME_MS = 7 * 24 * 60 * 60_000;
export const ADD_LINK_DOOR_PREFIX = "pubmax:add-link-door:v1:";

export function parseAddLinkToken(raw: unknown): string | null {
  return typeof raw === "string" && /^[a-f0-9]{64}$/.test(raw) ? raw : null;
}

export function canAcceptAddLink(invite: {
  expiresAt: number;
  revoked: boolean;
  accepts: number;
}, now: number): boolean {
  return !invite.revoked && now < invite.expiresAt && invite.accepts < ADD_LINK_MAX_ACCEPTS;
}
