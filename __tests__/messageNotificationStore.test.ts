import { afterEach, describe, it, vi } from "vitest";
import { memoryMessageNotificationStore as store } from "@/lib/messageNotificationStore";
import { encodeWebPushSubscription } from "@/lib/webPushSubscription";

import { exerciseBindingOrdering, FAST_CLOCK_BASE, type BindingVectorStore } from "./helpers/messageBindingVectors";
import { exercisePresenceOrdering, PRESENCE_OWNER, PRESENCE_SESSION, type PresenceVectorStore } from "./helpers/messagePresenceVectors";

function token(id: string, auth = "secret_auth_key") {
  return encodeWebPushSubscription({ endpoint: `https://web.push.apple.com/${id}`, keys: { p256dh: "public_key_material", auth } })!;
}
let sequence = 0;
const order = () => ++sequence;
afterEach(() => vi.restoreAllMocks());

describe("message device ownership and foreground presence", () => {
  it("obeys the shared ordering and exact binding vectors", async () => {
    const device = token("shared-vectors");
    await store.saveToken(PRESENCE_OWNER, device, PRESENCE_SESSION, order());
    const scopeArgs = (scope?: string) => [scope === "other-user" ? "outsider" : PRESENCE_OWNER,
      scope === "other-device" ? token("different-device") : scope === "wrong-secret" ? token("shared-vectors", "wrong_secret_key") : device,
      scope === "other-session" ? "other-session" : PRESENCE_SESSION] as const;
    const adapter: PresenceVectorStore = {
      start: scope => store.startPresence(...scopeArgs(scope)),
      write: (thread, activity, revision, scope) => {
        const [owner, token, session] = scopeArgs(scope);
        return store.presence(owner, token, thread, session, activity, revision);
      },
      suppressed: async () => !(await store.targets(PRESENCE_OWNER, "b0000000-0000-4000-8000-000000000001")).includes(device),
    };
    await exercisePresenceOrdering(adapter);
    await store.release(device, order());
  });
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
