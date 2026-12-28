import type { AuthFragmentStorage } from "@/lib/authFragmentStorage";
import { linkOf } from "@/lib/guestPlanProof";
import { safeLocalStorage, safeSessionStorage, safeStorageGet, safeStorageRemove } from "@/lib/safeStorage";

const pending = "pubmax:outing-sign-in";
const opened = pending + ":opened";
const marker = "#outing-return";
const lifetime = 600_000;
const fragment = /^#(?:invitation|registration)=[a-f0-9-]{36}$/;
type Return = { path: string; expires: number; attempt?: string; fragment?: string };
let stopSharing: (() => void) | undefined;

function read(storage: AuthFragmentStorage | null, key: string, path: string): Return | null {
  try {
    const value: Return | null = JSON.parse(safeStorageGet(storage, key) ?? "null");
    return value?.path === path && value.expires > Date.now() ? value : null;
  } catch { return null; }
}

function remember(storage: AuthFragmentStorage | null, key: string, item: Return) {
  try { storage?.setItem(key, JSON.stringify(item)); } catch { /* The original link still works. */ }
}

function outingPath(destination: URL) {
  const target = destination.pathname === "/u/you" ? destination.searchParams.get("returnTo") : destination.pathname + destination.search;
  return target?.startsWith("/tonight?gather=") && !target.includes("#") ? target : null;
}

export function holdInvitation(path: string) {
  stopSharing?.();
  const tab = safeSessionStorage();
  safeStorageRemove(tab, pending);
  safeStorageRemove(tab, opened);
  if (fragment.test(location.hash)) remember(tab, pending, { path, fragment: location.hash, expires: Date.now() + lifetime });
}

// The invitation stays in the original tab. Only the matching sign-in can ask for it.
export function bindOutingInvitation(tab: AuthFragmentStorage, local: AuthFragmentStorage, destination: URL, attempt: string) {
  const path = outingPath(destination);
  if (!path) return;
  const saved = read(tab, pending, path);
  if (!saved?.fragment || !fragment.test(saved.fragment)) return;
  stopSharing?.();
  remember(tab, pending, { ...saved, attempt });
  try {
    const channel = new BroadcastChannel(pending + ":" + attempt);
    const stop = () => {
      clearTimeout(timer);
      channel.close();
      window.removeEventListener("pagehide", stop);
      stopSharing = undefined;
    };
    const timer = setTimeout(stop, saved.expires - Date.now());
    stopSharing = stop;
    window.addEventListener("pagehide", stop);
    channel.onmessage = ({ data }) => {
      if (data?.path !== path || typeof data.user !== "string" || saved.expires <= Date.now() || linkOf(local, data.user) !== attempt) return;
      channel.postMessage(saved.fragment);
      safeStorageRemove(tab, pending);
      stop();
    };
    return marker;
  } catch { /* An unsupported browser can still finish in this tab. */ }
}

export function noteOutingCallback(tab: AuthFragmentStorage | null, cleanUrl: string, attempt: string) {
  if (!cleanUrl.endsWith(marker)) return cleanUrl;
  const url = new URL(cleanUrl, "https://pubmax.invalid");
  const path = outingPath(url);
  if (!path || url.hash !== marker) return cleanUrl;
  remember(tab, opened, { path, attempt, expires: Date.now() + lifetime });
  return url.pathname + url.search;
}

export async function resumeInvitation(user: string, signal: AbortSignal) {
  const tab = safeSessionStorage();
  const path = location.pathname + location.search;
  const own = read(tab, pending, path);
  const claim = read(tab, opened, path);
  safeStorageRemove(tab, pending);
  if (location.hash) return;
  const attempt = linkOf(safeLocalStorage(), user);
  if (own?.fragment && fragment.test(own.fragment) && (!own.attempt || own.attempt === attempt)) {
    safeStorageRemove(tab, opened);
    history.replaceState(history.state, "", path + own.fragment);
    return;
  }
  if (!attempt || claim?.attempt !== attempt) return;
  await Promise.resolve();
  if (signal.aborted) return;
  try {
    const channel = new BroadcastChannel(pending + ":" + attempt);
    const received = await new Promise<unknown>((resolve) => {
      const cancel = () => finish(null);
      const finish = (answer: unknown) => {
        clearTimeout(timer);
        signal.removeEventListener("abort", cancel);
        channel.close();
        resolve(answer);
      };
      const timer = setTimeout(cancel, 2000);
      signal.addEventListener("abort", cancel, { once: true });
      channel.onmessage = ({ data }) => finish(data);
      channel.postMessage({ path, user });
    });
    if (signal.aborted) return;
    safeStorageRemove(tab, opened);
    if (typeof received === "string" && fragment.test(received) && location.pathname + location.search === path
        && !location.hash && linkOf(safeLocalStorage(), user) === attempt) {
      history.replaceState(history.state, "", path + received);
    }
  } catch { /* The original invitation can be reopened. */ }
}
