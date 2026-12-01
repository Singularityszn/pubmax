export const CREW_CHAT_LINK_MAX = 2048;
const MAX_REVISION = 2_147_483_647;

export type CrewChat = { url: string | null; revision: number };

export function cleanCrewChatLink(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const link = value.trim();
  if (!/^https:\/\//i.test(link) || link.length > CREW_CHAT_LINK_MAX || /[\\\s]/u.test(link)) return null;
  try {
    const url = new URL(link);
    return !url.username && !url.password && url.href.length <= CREW_CHAT_LINK_MAX ? url.href : null;
  } catch {
    return null;
  }
}

export function isCrewChatRevision(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= MAX_REVISION;
}

export function parseCrewChat(value: unknown): CrewChat | undefined {
  if (!value || typeof value !== "object" || !("url" in value) || !("revision" in value)) return undefined;
  if (!isCrewChatRevision(value.revision)) return undefined;
  const url = cleanCrewChatLink(value.url);
  if (value.url !== null && !url) return undefined;
  return { url, revision: value.revision };
}
