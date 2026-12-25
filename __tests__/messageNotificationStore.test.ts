import { afterEach, describe, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { memoryMessageNotificationStore as store } from "@/lib/messageNotificationStore";
import { encodeWebPushSubscription } from "@/lib/webPushSubscription";

import { exerciseBindingOrdering, FAST_CLOCK_BASE, type BindingVectorStore } from "./helpers/messageBindingVectors";

function token(id: string, auth = "secret_auth_key") {
  return encodeWebPushSubscription({ endpoint: `https://web.push.apple.com/${id}`, keys: { p256dh: "public_key_material", auth } })!;
}
afterEach(() => vi.restoreAllMocks());

describe("message device ownership and foreground presence", () => {
  it("lets the device's last-issued binding write win over a delayed one", async () => {
    const device = token("binding-order");
    const sessions = { A: "session-a", B: "session-b" } as const;
    const adapter: BindingVectorStore = {
      bind: (owner, sequence) => store.saveToken(owner, device, sessions[owner], sequence).then(() => true, () => false),
      release: (owner, sequence) => store.release(device, sequence, sessions[owner]),
      unbind: sequence => store.release(device, sequence),
      owner: async () => (await store.tokens("A")).includes(device) ? "A" : (await store.tokens("B")).includes(device) ? "B" : null,
    };
    await exerciseBindingOrdering(adapter);
    await exerciseBindingOrdering(adapter, FAST_CLOCK_BASE());
  });
});
