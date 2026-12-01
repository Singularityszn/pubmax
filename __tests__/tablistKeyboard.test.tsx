// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import SocialTabs from "@/components/feed/SocialTabs";
import { moveTablistFocus } from "@/components/ui/tabs";

describe("moveTablistFocus", () => {
  let host: HTMLDivElement | null = null;

  afterEach(() => {
    host?.remove();
    host = null;
  });

  function mount(node: React.ReactNode): HTMLDivElement {
    host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    act(() => root.render(node));
    return host;
  }

  function press(target: Element, key: string) {
    act(() => {
      target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    });
  }

  it("puts one tab in the Tab order and moves along the row with the arrows", () => {
    const onChange = vi.fn();
    const el = mount(<SocialTabs active="lot" onChange={onChange} />);
    const tabs = [...el.querySelectorAll<HTMLButtonElement>('[role="tab"]')];

    expect(tabs.map((tab) => tab.tabIndex)).toEqual([0, -1]);

    tabs[0]!.focus();
    press(tabs[0]!, "ArrowRight");
    expect(document.activeElement).toBe(tabs[1]);
    expect(onChange).toHaveBeenLastCalledWith("london");

    press(tabs[1]!, "ArrowRight");
    expect(document.activeElement, "the row wraps").toBe(tabs[0]);

    press(tabs[0]!, "End");
    expect(document.activeElement).toBe(tabs[1]);
    press(tabs[1]!, "Home");
    expect(document.activeElement).toBe(tabs[0]);
  });

  it("moves focus alone when the row chooses on Enter", () => {
    const chosen = vi.fn();
    const el = mount(
      <div role="tablist">
        {["Cola", "Water"].map((label, index) => (
          <button
            key={label}
            type="button"
            role="tab"
            aria-selected={index === 0}
            tabIndex={index === 0 ? 0 : -1}
            onClick={() => chosen(label)}
            onKeyDown={(event) => moveTablistFocus(event, { activate: false })}
          >
            {label}
          </button>
        ))}
      </div>,
    );
    const tabs = [...el.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    tabs[0]!.focus();
    press(tabs[0]!, "ArrowLeft");
    expect(document.activeElement).toBe(tabs[1]);
    expect(chosen).not.toHaveBeenCalled();
  });

  it("leaves every other key to the browser", () => {
    const el = mount(<SocialTabs active="lot" onChange={() => undefined} />);
    const tab = el.querySelector<HTMLButtonElement>('[role="tab"]')!;
    const event = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    act(() => {
      tab.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(false);
  });
});
