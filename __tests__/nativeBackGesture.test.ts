import { afterEach, describe, expect, it, vi } from "vitest";

// Android Back is the first tap that tells a person whether they are holding an
// app or a browser. The contract is the ORDER in lib/nativeBackGesture.ts: a
// dismissible panel, then the surface trail, then leaving. Every case below
// drives the pure decision or the injected deps, so nothing here needs a real
// Capacitor plugin; the live listener is the same three lines over the same
// decision.
import {
  activateNativeBackGesture,
  decideBackAction,
  dispatchDismissKey,
  performBackAction,
  type BackGestureDeps,
} from "@/lib/nativeBackGesture";

type AnyGlobal = { window?: unknown };
const g = globalThis as AnyGlobal;

afterEach(() => {
  delete g.window;
  vi.restoreAllMocks();
});

function deps(overrides: Partial<BackGestureDeps> = {}) {
  return {
    dismiss: vi.fn(() => false),
    goBack: vi.fn(),
    exit: vi.fn(),
    ...overrides,
  };
}

describe("decideBackAction", () => {
  it("spends Back on the open panel before anything else", () => {
    // Even with history behind it: closing what is in front of the reader is
    // what Back means, and navigating instead would take the page away too.
    expect(decideBackAction({ panelDismissed: true, canGoBack: true })).toEqual({
      kind: "dismissed",
      reason: "panel",
    });
  });
});

describe("performBackAction", () => {
  it("runs exactly one lane per Back", () => {
    const withPanel = deps({ dismiss: vi.fn(() => true) });
    performBackAction(true, withPanel);
    expect(withPanel.goBack).not.toHaveBeenCalled();
    expect(withPanel.exit).not.toHaveBeenCalled();

    const withHistory = deps();
    performBackAction(true, withHistory);
    expect(withHistory.goBack).toHaveBeenCalledTimes(1);
    expect(withHistory.exit).not.toHaveBeenCalled();

    const atRoot = deps();
    performBackAction(false, atRoot);
    expect(atRoot.goBack).not.toHaveBeenCalled();
    expect(atRoot.exit).toHaveBeenCalledTimes(1);
  });
});

describe("dispatchDismissKey", () => {
  it("reports a panel that claimed the key with preventDefault", () => {
    // This is exactly what lib/useDismissOnEscape.ts does, which is why
    // claiming the key is the house rule rather than an implementation detail.
    const target = new EventTarget() as unknown as Window;
    target.addEventListener("keydown", (event) => event.preventDefault());
    expect(dispatchDismissKey(target)).toBe(true);
  });

  it("reports no panel when nothing claims the key", () => {
    const target = new EventTarget() as unknown as Window;
    expect(dispatchDismissKey(target)).toBe(false);
  });
});

const capacitorApp = {
  exitApp: vi.fn(async () => {}),
  minimizeApp: vi.fn(async () => {}),
  addListener: vi.fn(async (_event: string, handler: (payload: { canGoBack?: boolean }) => void) => {
    capacitorApp.handler = handler;
    return { remove: async () => {} };
  }),
  handler: null as null | ((payload: { canGoBack?: boolean }) => void),
};

vi.mock("@capacitor/app", () => ({ App: capacitorApp }));

describe("activateNativeBackGesture", () => {
  it("uses the iOS edge gesture to dismiss a panel or pop history, and stays at the root", async () => {
    const target = Object.assign(new EventTarget(), {
      Capacitor: { isNativePlatform: () => true },
      history: { back: vi.fn() },
    });
    g.window = target;
    const dismiss = vi.fn(() => false);
    const cleanup = await activateNativeBackGesture({ dismiss });
    const swipe = (canGoBack: boolean) => target.dispatchEvent(new CustomEvent("pubmax:ios-back", { detail: { canGoBack } }));
    swipe(true);
    expect(target.history.back).toHaveBeenCalledTimes(1);
    dismiss.mockReturnValueOnce(true);
    swipe(true);
    expect(target.history.back).toHaveBeenCalledTimes(1);
    swipe(false);
    expect(capacitorApp.minimizeApp).not.toHaveBeenCalled();
    cleanup();
    cleanup();
    swipe(true);
    expect(target.history.back).toHaveBeenCalledTimes(1);
  });
});
