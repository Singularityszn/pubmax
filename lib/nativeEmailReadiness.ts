import { AUTH_SESSION_BOOTSTRAP_TIMEOUT_MS } from "@/lib/authSessionBootstrap";
import { readProviderAuthState, subscribeProviderIdentityRevision } from "@/lib/authProviderRevision";

export async function waitForNativeEmailReadiness(): Promise<boolean> {
  const state = () => readProviderAuthState("supabase");
  if (state() !== "unresolved") return state() === "signed-out";
  return new Promise((resolve) => {
    let stop = () => {};
    const finish = (ready: boolean) => { window.clearTimeout(timer); stop(); resolve(ready); };
    const timer = window.setTimeout(() => finish(false), AUTH_SESSION_BOOTSTRAP_TIMEOUT_MS);
    stop = subscribeProviderIdentityRevision(() => {
      if (state() !== "unresolved") finish(state() === "signed-out");
    });
    if (state() !== "unresolved") finish(state() === "signed-out");
  });
}
