const DEPLOYMENT_SKEW_RELOAD_KEY = "pubmax:deployment-skew-reloaded:v1";

/**
 * Ask the recovery component to check the deployment now, rather than at the
 * next tab wake. A browser that cannot load a lazily imported chunk is the
 * strongest evidence of a stale document there is, and a drinker who is
 * actively browsing through a deploy never fires a wake event at all.
 */
export const DEPLOYMENT_SKEW_CHECK_EVENT = "pubmax:deployment-skew-check";

/** Fire that ask. Safe on the server and in a browser with no listener. */
export function requestDeploymentSkewCheck(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(DEPLOYMENT_SKEW_CHECK_EVENT));
}

// A pan can refuse many cells. Only a check that could not decide may retry.
type MapCheck = { phase: "ready"; after: number } | { phase: "checking" } | { phase: "done" };
let mapCheck: MapCheck = { phase: "ready", after: 0 };

function nextMapCheck(state: MapCheck, event: "ask" | DeploymentSkewRecoveryResult, now: number): MapCheck {
  if (event === "ask") {
    return state.phase === "ready" && now >= state.after ? { phase: "checking" } : state;
  }
  if (state.phase !== "checking") return state;
  return event === "unavailable" || event === "deferred"
    ? { phase: "ready", after: now + 10_000 }
    : { phase: "done" };
}

export function requestDeploymentSkewCheckOnce(): void {
  const next = nextMapCheck(mapCheck, "ask", Date.now());
  if (next === mapCheck) return;
  mapCheck = next;
  requestDeploymentSkewCheck();
}

export function finishMapDeploymentCheck(result: DeploymentSkewRecoveryResult): void {
  mapCheck = nextMapCheck(mapCheck, result, Date.now());
}

const HELD_PAGE_REPLACED_ASK = "pubmax:held-page-replaced";
const HELD_PAGE_STALE_SAY = "pubmax:held-page-stale";
const STALE_ANSWER_WAIT_MS = 1000;

/**
 * Before a reload onto another deployment: tell the service worker that its
 * held copy of this page must not answer that reload (public/sw-shelf.js).
 * Without this the reload opens the build it leaves, and the one reload for
 * the deployment is used up. Resolves on the worker's answer, or after a short
 * wait, so a worker that does not answer cannot block the reload.
 */
function expireHeldPage(waitMs = STALE_ANSWER_WAIT_MS): Promise<void> {
  const worker = typeof navigator === "undefined" ? null : navigator.serviceWorker?.controller;
  if (!worker || typeof MessageChannel === "undefined") return Promise.resolve();
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    const timer = setTimeout(done, waitMs);
    function done() {
      clearTimeout(timer);
      port1.close();
      resolve();
    }
    port1.onmessage = done;
    try {
      worker.postMessage({ type: HELD_PAGE_STALE_SAY }, [port2]);
    } catch {
      done();
    }
  });
}

/**
 * Ask the service worker whether this document, which it may have answered
 * from its held copy, has since been replaced by another build's
 * (public/sw-shelf.js). The worker answers when this page load's own network
 * answer is saved, so an answer that lands before this ask is not missed.
 * Returns the function that stops listening.
 */
export function askHeldPageReplaced(onReplaced: () => void): () => void {
  const worker = typeof navigator === "undefined" ? null : navigator.serviceWorker?.controller;
  if (!worker || typeof MessageChannel === "undefined") return () => undefined;
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = (event) => {
    port1.close();
    if (event.data === true) onReplaced();
  };
  worker.postMessage({ type: HELD_PAGE_REPLACED_ASK }, [port2]);
  return () => port1.close();
}

const FIRST_ACT_EVENTS = ["pointerdown", "touchstart", "keydown", "wheel"] as const;

type FirstActTarget = Pick<Window, "addEventListener" | "removeEventListener">;

/**
 * Watch for the person's first tap, click, key or wheel turn in this document.
 * Before it a reload cannot close a sheet, move the map or drop a plan, because
 * none of them exists yet. `navigator.userActivation` cannot say: Chrome
 * reported a page as active that nobody had touched.
 */
export function watchForFirstAct(target: FirstActTarget): { acted: () => boolean; stop: () => void } {
  let acted = false;
  const stop = () => {
    for (const type of FIRST_ACT_EVENTS) target.removeEventListener(type, mark, true);
  };
  const mark = () => {
    acted = true;
    stop();
  };
  for (const type of FIRST_ACT_EVENTS) target.addEventListener(type, mark, { capture: true, passive: true });
  return { acted: () => acted, stop };
}

// React copies a controlled field's value to its `defaultValue`, so the
// comparison in `hasUnsavedUserInput` cannot see text typed into one. The
// fields the person has typed in are remembered here.
const typedFields = new WeakSet<object>();

/** Remember each field the person types in. Returns the function that stops. */
export function watchForTypedText(target: FirstActTarget): () => void {
  const mark = (event: Event) => {
    if (event.target) typedFields.add(event.target);
  };
  target.addEventListener("input", mark, true);
  return () => target.removeEventListener("input", mark, true);
}

function holdsTypedText(control: DirtyControl): boolean {
  return typedFields.has(control) && Boolean(control.value);
}

export type DeploymentSkewRecoveryResult =
  | "same"
  | "reloaded"
  | "guarded"
  | "deferred"
  | "unavailable";

export type DeploymentSkewStorage = Pick<Storage, "getItem" | "setItem">;

export type DeploymentSkewRecoveryInput = {
  clientDeploymentId: string | null;
  currentDeploymentId: string | null;
  storage: DeploymentSkewStorage | null;
  isDirty: () => boolean;
  reload: () => void;
};

type DirtyControl = {
  id?: string;
  tagName?: string;
  type?: string;
  value?: string;
  defaultValue?: string;
  checked?: boolean;
  defaultChecked?: boolean;
  files?: { length: number } | null;
  options?: ArrayLike<{ selected: boolean; defaultSelected: boolean }>;
  isContentEditable?: boolean;
  contentEditable?: string;
  textContent?: string | null;
};

type DirtyDocument = Pick<Document, "querySelectorAll"> & { location?: Pick<Location, "search"> };

/**
 * Return true when a user-editable browser control no longer matches its
 * initial value. This is a conservative boundary for automatic recovery:
 * navigation still loads the current deployment, but a wake never destroys
 * input that the user has started to enter.
 */
export function hasUnsavedUserInput(documentTarget: DirtyDocument): boolean {
  const controls = Array.from(
    documentTarget.querySelectorAll(
      "input, textarea, select, [contenteditable='true']",
    ),
  ) as unknown as DirtyControl[];

  return controls.some((control) => {
    const tagName = control.tagName?.toLowerCase();
    if (tagName === "input") {
      const type = control.type?.toLowerCase();
      if (["button", "hidden", "reset", "submit"].includes(type ?? "")) {
        return false;
      }
      if (type === "checkbox" || type === "radio") {
        return control.checked !== control.defaultChecked;
      }
      if (type === "file") return Boolean(control.files?.length);
      // A slider or a colour always holds a value, so only its change counts.
      if (type === "range" || type === "color") return control.value !== control.defaultValue;
      // The map writes q after a debounce. Other searches only live in memory.
      if (type === "search" && (control.id === "mapSearchInput" || control.id === "mobileMapSearchInput") &&
          typedFields.has(control)) {
        const saved = new URLSearchParams(documentTarget.location?.search).get("q")?.trim().slice(0, 80) ?? "";
        // Only the URL decoder truncates. The field can contain a longer pasted search.
        return (control.value ?? "").trim() !== saved;
      }
      return control.value !== control.defaultValue || holdsTypedText(control);
    }
    if (tagName === "textarea") {
      return control.value !== control.defaultValue || holdsTypedText(control);
    }
    if (tagName === "select") {
      const options = control.options ? Array.from(control.options) : [];
      return options.some((option) => option.selected !== option.defaultSelected);
    }
    if (control.isContentEditable || control.contentEditable === "true") {
      return Boolean(control.textContent?.trim());
    }
    return false;
  });
}

function reloadDecision({ clientDeploymentId, currentDeploymentId, storage, isDirty }: DeploymentSkewRecoveryInput):
  | Exclude<DeploymentSkewRecoveryResult, "reloaded">
  | { storage: DeploymentSkewStorage; guardKey: string } {
  if (!clientDeploymentId || !currentDeploymentId) return "unavailable";
  if (clientDeploymentId === currentDeploymentId) return "same";
  if (!storage) return "unavailable";

  const guardKey = `${DEPLOYMENT_SKEW_RELOAD_KEY}:${currentDeploymentId}`;
  try {
    if (storage.getItem(guardKey) === "1") return "guarded";
    if (isDirty()) return "deferred";
    return { storage, guardKey };
  } catch {
    return "unavailable";
  }
}

export function recoverDeploymentSkew(input: DeploymentSkewRecoveryInput): DeploymentSkewRecoveryResult {
  const decision = reloadDecision(input);
  if (typeof decision === "string") return decision;
  try {
    decision.storage.setItem(decision.guardKey, "1");
  } catch {
    // A storage failure makes a one-shot guard impossible. Keep the stale tab
    // interactive instead of risking an automatic reload loop.
    return "unavailable";
  }

  input.reload();
  return "reloaded";
}

/**
 * The recovery for a page that a service worker may hold. The wait for the
 * worker comes before the typed-text check, so the check and the reload are
 * one step and text typed during the wait is kept. The worker is told only
 * when the recovery would reload.
 */
export async function recoverHeldDeploymentSkew(
  input: DeploymentSkewRecoveryInput,
  expire: () => Promise<void> = expireHeldPage,
): Promise<DeploymentSkewRecoveryResult> {
  const decision = reloadDecision(input);
  if (typeof decision === "string") return decision;
  await expire();
  return recoverDeploymentSkew(input);
}

export function getClientDeploymentId(): string | null {
  const nextDeploymentId = (globalThis as typeof globalThis & {
    NEXT_DEPLOYMENT_ID?: unknown;
  }).NEXT_DEPLOYMENT_ID;
  if (typeof nextDeploymentId === "string" && nextDeploymentId) {
    return nextDeploymentId;
  }
  const publicBuildId = process.env.NEXT_PUBLIC_SW_VERSION;
  return typeof publicBuildId === "string" && publicBuildId ? publicBuildId : null;
}

export function getSessionStorage(): DeploymentSkewStorage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export async function fetchCurrentDeploymentId(
  fetcher: typeof fetch = fetch,
): Promise<string | null> {
  try {
    const response = await fetcher("/api/version", {
      cache: "no-store",
      headers: { "cache-control": "no-cache" },
    });
    if (!response.ok) return null;
    const body: unknown = await response.json();
    if (!body || typeof body !== "object") return null;
    const deploymentId = (body as { deploymentId?: unknown }).deploymentId;
    return typeof deploymentId === "string" && deploymentId ? deploymentId : null;
  } catch {
    return null;
  }
}
