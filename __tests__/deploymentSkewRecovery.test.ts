import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  DEPLOYMENT_SKEW_CHECK_EVENT,
  hasUnsavedUserInput,
  recoverDeploymentSkew,
  recoverHeldDeploymentSkew,
  requestDeploymentSkewCheckOnce,
  returnDeploymentSkewAsk,
  watchForFirstAct,
  watchForTypedText,
} from "@/lib/deploymentSkewRecovery";
import { subscribeToReconnectRecovery } from "@/lib/useReconnectRecovery";

type StorageTarget = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
};

type VisibilityTarget = EventTarget & {
  visibilityState: DocumentVisibilityState;
};

type WindowTarget = EventTarget & {
  setTimeout: typeof setTimeout;
  clearTimeout: typeof clearTimeout;
};

function makeWindow(): WindowTarget {
  return Object.assign(new EventTarget() as WindowTarget, {
    setTimeout,
    clearTimeout,
  });
}

function makeDocument(): VisibilityTarget {
  const target = new EventTarget() as VisibilityTarget;
  target.visibilityState = "hidden";
  return target;
}

function makeStorage(initial: Record<string, string> = {}): StorageTarget {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
}

describe("deployment skew recovery", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("reloads a page nobody has touched, and leaves it alone after the first tap", () => {
    const windowTarget = makeWindow();
    const person = watchForFirstAct(windowTarget);
    const reload = vi.fn();
    const recover = () => recoverDeploymentSkew({
      clientDeploymentId: "build-a",
      currentDeploymentId: "build-b",
      storage: makeStorage(),
      isDirty: person.acted,
      reload,
    });

    expect(recover()).toBe("reloaded");
    windowTarget.dispatchEvent(new Event("pointerdown"));
    expect(recover()).toBe("deferred");
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("reloads exactly once when a visible wake finds a newer deployment", async () => {
    const windowTarget = makeWindow();
    const documentTarget = makeDocument();
    const reload = vi.fn();
    const storage = makeStorage();
    const check = () => recoverDeploymentSkew({
      clientDeploymentId: "build-a",
      currentDeploymentId: "build-b",
      storage,
      isDirty: () => false,
      reload,
    });
    const stop = subscribeToReconnectRecovery(check, {
      windowTarget,
      documentTarget,
      events: ["visible"],
      debounceMs: 0,
    });

    documentTarget.visibilityState = "visible";
    documentTarget.dispatchEvent(new Event("visibilitychange"));
    vi.advanceTimersByTime(0);
    await Promise.resolve();
    documentTarget.dispatchEvent(new Event("visibilitychange"));
    vi.advanceTimersByTime(0);
    await Promise.resolve();

    expect(reload).toHaveBeenCalledTimes(1);
    stop();
  });

  it("does not reload when the deployment marker is unchanged", () => {
    const reload = vi.fn();

    const result = recoverDeploymentSkew({
      clientDeploymentId: "build-a",
      currentDeploymentId: "build-a",
      storage: makeStorage(),
      isDirty: () => false,
      reload,
    });

    expect(result).toBe("same");
    expect(reload).not.toHaveBeenCalled();
  });

  it("does not reload again after the deployment guard is set", () => {
    const reload = vi.fn();
    const storage = makeStorage();
    const first = recoverDeploymentSkew({
      clientDeploymentId: "build-a",
      currentDeploymentId: "build-b",
      storage,
      isDirty: () => false,
      reload,
    });
    const second = recoverDeploymentSkew({
      clientDeploymentId: "build-a",
      currentDeploymentId: "build-b",
      storage,
      isDirty: () => false,
      reload,
    });

    expect(first).toBe("reloaded");
    expect(second).toBe("guarded");
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("keeps text that the person types while the service worker expires its held copy", async () => {
    const reload = vi.fn();
    const storage = makeStorage();
    let typed = false;
    const expire = vi.fn(async () => { typed = true; });
    const input = { clientDeploymentId: "build-a", currentDeploymentId: "build-b", storage, isDirty: () => typed, reload };

    await expect(recoverHeldDeploymentSkew(input, expire)).resolves.toBe("deferred");
    expect(reload).not.toHaveBeenCalled();
    expect(storage.getItem("pubmax:deployment-skew-reloaded:v1:build-b")).toBeNull();

    typed = false;
    expire.mockImplementation(async () => {});
    await expect(recoverHeldDeploymentSkew(input, expire)).resolves.toBe("reloaded");
    expect(expire).toHaveBeenCalledTimes(2);
    await expect(recoverHeldDeploymentSkew(input, expire)).resolves.toBe("guarded");
    await expect(recoverHeldDeploymentSkew({ ...input, currentDeploymentId: "build-a" }, expire)).resolves.toBe("same");
    expect(expire).toHaveBeenCalledTimes(2);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("defers a reload while user input is dirty", () => {
    const reload = vi.fn();
    const storage = makeStorage();

    const result = recoverDeploymentSkew({
      clientDeploymentId: "build-a",
      currentDeploymentId: "build-b",
      storage,
      isDirty: () => true,
      reload,
    });

    expect(result).toBe("deferred");
    expect(reload).not.toHaveBeenCalled();
    expect(
      storage.getItem("pubmax:deployment-skew-reloaded:v1:build-b"),
    ).toBeNull();
  });

  it("treats changed form controls as dirty", () => {
    const input = {
      tagName: "INPUT",
      type: "text",
      value: "typed pint note",
      defaultValue: "",
    };
    const documentTarget = {
      querySelectorAll: () => [input] as unknown as NodeListOf<Element>,
    };

    expect(hasUnsavedUserInput(documentTarget)).toBe(true);
  });

  // React copies a controlled field's value to its default, so the field the
  // person typed in looks unchanged. A reload over it would lose the text.
  it("treats a field the person typed in as dirty though its default now matches, until it is empty", () => {
    const windowTarget = makeWindow();
    const price = { tagName: "INPUT", type: "text", value: "", defaultValue: "" };
    // The map's search stays in its field, and the address keeps it.
    const search = { tagName: "INPUT", type: "search", value: "", defaultValue: "" };
    const prefilled = { tagName: "TEXTAREA", value: "Friday crawl", defaultValue: "Friday crawl" };
    const slider = { tagName: "INPUT", type: "range", value: "550", defaultValue: "550" };
    const documentTarget = {
      querySelectorAll: () => [price, search, prefilled, slider] as unknown as NodeListOf<Element>,
    };
    const typeInto = (control: { value: string; defaultValue: string }, text: string) => {
      control.value = control.defaultValue = text;
      const event = new Event("input");
      Object.defineProperty(event, "target", { value: control });
      windowTarget.dispatchEvent(event);
    };
    const stop = watchForTypedText(windowTarget);

    expect(hasUnsavedUserInput(documentTarget)).toBe(false);
    typeInto(slider, "600");
    typeInto(search, "guinness");
    expect(hasUnsavedUserInput(documentTarget)).toBe(false);
    typeInto(price, "5.50");
    expect(hasUnsavedUserInput(documentTarget)).toBe(true);
    typeInto(price, "");
    expect(hasUnsavedUserInput(documentTarget)).toBe(false);
    stop();
  });

  // A pan refuses one map cell after another. Each must not start a version
  // request, and a check that could not decide must not end the asking.
  it("asks once for a page view, and again ten seconds after a check that could not decide", () => {
    const asked = vi.fn();
    vi.stubGlobal("window", Object.assign(new EventTarget(), {}));
    window.addEventListener(DEPLOYMENT_SKEW_CHECK_EVENT, asked);

    returnDeploymentSkewAsk();
    requestDeploymentSkewCheckOnce();
    requestDeploymentSkewCheckOnce();
    expect(asked).toHaveBeenCalledTimes(1);

    returnDeploymentSkewAsk();
    vi.advanceTimersByTime(9_999);
    requestDeploymentSkewCheckOnce();
    expect(asked).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    requestDeploymentSkewCheckOnce();
    requestDeploymentSkewCheckOnce();
    expect(asked).toHaveBeenCalledTimes(2);
    vi.unstubAllGlobals();
  });
});
