// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import PlanCoverSlot from "@/components/plan/PlanCoverSlot";

let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = null;
  host?.remove();
  host = null;
  vi.unstubAllGlobals();
});

it("reports the default preset when the create flow asks it to save one", async () => {
  const onPendingCover = vi.fn();

  await act(async () => {
    root?.render(createElement(PlanCoverSlot, {
      initialPendingCover: { kind: "preset", index: 0 },
      onPendingCover,
    }));
  });

  expect(onPendingCover).toHaveBeenCalledExactlyOnceWith({ kind: "preset", index: 0 });
});

it("does not report a default preset when the edit flow leaves it unchanged", async () => {
  const onPendingCover = vi.fn();

  await act(async () => {
    root?.render(createElement(PlanCoverSlot, { onPendingCover }));
  });

  expect(onPendingCover).not.toHaveBeenCalled();
});
