import { expect } from "vitest";

export const CREW_CHAT_LINK = "https://chat.example.test/invite/fake-crew";

export async function assertCrewChatEdits(
  write: (bearer: string, chatLink: string | null, expectedChatRevision: number) => Promise<Response>,
  owner: string,
  nonOwners: string[],
): Promise<void> {
  for (const bearer of nonOwners) {
    expect((await write(bearer, null, 1)).status).toBe(404);
  }
  expect((await write(owner, "https://chat.example.test/stale", 0)).status).toBe(409);
  const retried = await write(owner, CREW_CHAT_LINK, 0);
  expect(retried.status).toBe(200);
  expect(await retried.json()).toEqual({ url: CREW_CHAT_LINK, revision: 1 });
}
