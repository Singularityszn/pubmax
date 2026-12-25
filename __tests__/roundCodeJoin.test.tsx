// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

import RoundCodeJoin from "@/components/round/RoundCodeJoin";

/**
 * /rounds used to answer "Got a code?" with "Add it to that link", so a mate
 * who was read the code out had to type it onto the end of a URL. The field
 * opens the Round from the code alone, read the way the store reads it.
 */

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  push.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(createElement(RoundCodeJoin)));
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function submit(value: string) {
  const input = container.querySelector<HTMLInputElement>("input")!;
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  act(() => {
    container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

describe("RoundCodeJoin", () => {
  it("opens the Round from a code typed loosely", () => {
    submit(" tq38-rq ");
    expect(push).toHaveBeenCalledWith("/rounds/TQ38RQ");
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });
});
