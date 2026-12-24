import { beforeEach, expect, it, vi } from "vitest";

const post = vi.hoisted(() => vi.fn());
vi.mock("@/lib/postMessage", () => ({ postMessage: post }));

import { newPubSendAttempt, sendPubToMate } from "@/lib/sendPubMessage";

beforeEach(() => post.mockReset());

it("repeats a lost send with the same message id and never opens a second chat", async () => {
  post
    .mockResolvedValueOnce(Response.json({ conversationId: "c1" }))
    .mockRejectedValueOnce(new TypeError("network"))
    .mockResolvedValueOnce(Response.json({ ok: true }));
  const attempt = newPubSendAttempt();
  const { signal } = new AbortController();

  expect(await sendPubToMate("karan", "tom", "venue-1", attempt, signal)).toMatchObject({ ok: false });
  expect(await sendPubToMate("karan", "tom", "venue-1", attempt, signal)).toEqual({ ok: true, conversationId: "c1" });

  expect(post.mock.calls.map(([address]) => address)).toEqual(["/api/messages", "/api/messages/c1", "/api/messages/c1"]);
  expect(post.mock.calls[2]![1]).toEqual(post.mock.calls[1]![1]);
});
