// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Web push needs the Home Screen install on an iPhone or iPad and nowhere else.
// Step Out asked "is this a standalone install?" instead, which is false in
// every browser tab, so it could not be turned on in Chrome, Edge, Firefox or
// Android and answered a laptop with an iPhone instruction.

const CHROME_DESKTOP =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Safari/537.36";

const registerWebPush = vi.hoisted(() => vi.fn());
const unregisterWebPush = vi.hoisted(() => vi.fn());
const webPushSupport = vi.hoisted(() => vi.fn());
const authedActionFetch = vi.hoisted(() => vi.fn());

// One user object for every render: the component refetches when `user` changes
// identity, so a fresh object per call would refetch for ever.
const signedInAuth = vi.hoisted(() => ({ user: { id: "user-1" } }));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => signedInAuth }));
vi.mock("@/components/auth/useViewerSession", () => ({
  useViewerSession: () => ({ signedIn: true, signedOut: false, unresolved: false }),
}));
vi.mock("@/components/auth/SignInButton", () => ({ default: () => null }));
vi.mock("@/lib/authedFetch", () => ({ authedActionFetch }));
vi.mock("@/lib/webPush", () => ({
  registerWebPush,
  unregisterWebPush,
  webPushSupport,
}));

import StepOutNudgePref from "@/components/profile/StepOutNudgePref";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

function setUserAgent(userAgent: string, maxTouchPoints = 0): void {
  Object.defineProperty(window.navigator, "userAgent", { configurable: true, value: userAgent });
  Object.defineProperty(window.navigator, "maxTouchPoints", {
    configurable: true,
    value: maxTouchPoints,
  });
}

beforeEach(() => {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  });
  registerWebPush.mockReset();
  unregisterWebPush.mockReset().mockResolvedValue(true);
  webPushSupport.mockReset().mockReturnValue("supported");
  authedActionFetch.mockReset().mockImplementation(async (_input: string, init?: { method?: string }) =>
    init?.method === "POST"
      ? new Response(
          JSON.stringify({
            enabled: true,
            lastSentAt: null,
            canSend: true,
            subscriptionRetained: true,
          }),
          { status: 200 },
        )
      : new Response(
          JSON.stringify({
            enabled: false,
            lastSentAt: null,
            canSend: false,
            maxPerWeek: 1,
            subscriptionRetained: false,
          }),
          { status: 200 },
        ),
  );
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

async function render(): Promise<void> {
  await act(async () => {
    root.render(createElement(StepOutNudgePref));
  });
  await act(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
}

function turnOn(): HTMLButtonElement {
  return [...container.querySelectorAll("button")].find(
    (candidate) => candidate.textContent?.trim() === "Turn weekly nudge on",
  )!;
}

describe("StepOutNudgePref in a browser tab", () => {
  it("offers web push in a desktop browser and shows no iPhone note", async () => {
    setUserAgent(CHROME_DESKTOP);
    registerWebPush.mockResolvedValue("encoded-token");
    await render();

    expect(container.querySelector("[data-testid=step-out-ios-install-note]")).toBeNull();

    await act(async () => {
      turnOn().click();
    });
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });

    expect(registerWebPush).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain("Weekly nudge is on. At most one push a week.");
    expect(container.textContent).not.toContain("On iPhone");
  });
});

describe("StepOutNudgePref turning the weekly nudge off", () => {
  async function withdrawWith(answer: Record<string, unknown>): Promise<void> {
    setUserAgent(CHROME_DESKTOP);
    authedActionFetch.mockReset().mockImplementation(async (_input: string, init?: { method?: string }) =>
      new Response(
        JSON.stringify(
          init?.method === "DELETE"
            ? { enabled: false, lastSentAt: null, canSend: false, maxPerWeek: 1, ...answer }
            : { enabled: true, lastSentAt: null, canSend: true, maxPerWeek: 1, subscriptionRetained: true },
        ),
        { status: 200 },
      ),
    );
    await render();
    const turnOff = [...container.querySelectorAll("button")].find(
      (candidate) => candidate.textContent?.trim() === "Turn weekly nudge off",
    )!;
    await act(async () => {
      turnOff.click();
    });
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    expect(container.textContent).toContain("Weekly nudge is off.");
  }

  it("keeps the browser subscription when the cheap-pint ping still uses it", async () => {
    await withdrawWith({ subscriptionRetained: true });
    expect(unregisterWebPush).not.toHaveBeenCalled();
  });
});

describe("StepOutNudgePref across an account change", () => {
  it("does not turn Step Out on for the next account when a registration finishes after the switch", async () => {
    setUserAgent(CHROME_DESKTOP);
    signedInAuth.user = { id: "user-1" };
    let finishRegistration: (token: string) => void = () => undefined;
    registerWebPush.mockReset().mockImplementation(
      () => new Promise<string>((resolve) => { finishRegistration = resolve; }),
    );
    authedActionFetch.mockReset().mockImplementation(async () =>
      new Response(
        JSON.stringify({
          enabled: false,
          lastSentAt: null,
          canSend: false,
          maxPerWeek: 1,
          subscriptionRetained: false,
        }),
        { status: 200 },
      ),
    );
    await render();
    await act(async () => {
      turnOn().click();
    });

    signedInAuth.user = { id: "user-2" };
    await act(async () => {
      root.render(createElement(StepOutNudgePref));
    });
    await act(async () => {
      finishRegistration("encoded-token");
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });

    const posts = authedActionFetch.mock.calls.filter(([, init]) => init?.method === "POST");
    expect(posts).toHaveLength(0);
    expect(container.textContent).not.toContain("Weekly nudge is on.");
    signedInAuth.user = { id: "user-1" };
  });
});
