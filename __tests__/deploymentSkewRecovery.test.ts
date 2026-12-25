import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  hasUnsavedUserInput,
  recoverDeploymentSkew,
} from "@/lib/deploymentSkewRecovery";

type StorageTarget = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
};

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
});
