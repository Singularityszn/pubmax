// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

const fetch = vi.hoisted(() => vi.fn<() => Promise<Response>>());
vi.mock("@/lib/authedFetch", async (importOriginal) => ({ ...await importOriginal<typeof import("@/lib/authedFetch")>(), authedActionFetch: fetch }));

import MessageArrivalNotice from "@/components/messages/MessageArrivalNotice";
import { selectMessageArrival } from "@/lib/messageArrival";
import type { ConversationDTO } from "@/lib/messages";

const candidate: ConversationDTO = { id: "thread", otherHandle: "sam", lastBody: "Hello", lastAt: "2026-11-17T12:00:00Z", lastFromMe: false, unread: 1 };

async function renderAllowed(root: ReturnType<typeof createRoot>, onDismiss: () => void) {
  const conversation = await selectMessageArrival([candidate], new AbortController().signal, () => false);
  root.render(conversation ? createElement(MessageArrivalNotice, { conversation, onDismiss, inbox: true }) : null);
}

it.each([true, false])("reads the permission body and respects quiet=%s", async (quiet) => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const response = Response.json({ quiet });
  fetch.mockResolvedValueOnce(response);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const onDismiss = vi.fn();
  try {
    await act(async () => renderAllowed(root, onDismiss));
    expect(response.bodyUsed).toBe(true);
    expect(document.querySelector(".messageArrival") !== null).toBe(!quiet);
    if (!quiet) {
      await act(async () => document.querySelector<HTMLButtonElement>(".messageArrival button")!.click());
      expect(onDismiss).toHaveBeenCalledOnce();
    }
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});
