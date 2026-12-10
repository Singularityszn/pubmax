import { act } from "react";
import { expect, it, vi } from "vitest";

export function registerPlanComposerAreaMismatchTest(mountComposer: () => Promise<void>): void {
  it("opens a city-scoped area picker beside a foreign-area message", async () => {
    const message = "We only know Vauxhall in Birmingham, not London. Pick a London area below.";
    vi.stubGlobal("fetch", vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      return url.includes("/api/plans/generate")
        ? Response.json({ error: message, code: "NIGHT_AREA_CITY_MISMATCH", retryable: false }, { status: 422 })
        : Response.json([]);
    }));
    window.history.replaceState({}, "", "/plan?ask=3%20pubs%20near%20Vauxhall");
    await mountComposer();
    await vi.waitFor(() => expect(document.querySelector("#plan-context-area-error")?.textContent).toBe(message));
    const area = document.querySelector<HTMLSelectElement>("#plan-context-area")!;
    expect(area.value).toBe("");
    expect([...area.options].map((option) => option.value)).toContain("clapham");
    expect([...area.options].map((option) => option.value)).not.toContain("birmingham-vauxhall");
    expect(area.getAttribute("aria-describedby")).toContain("plan-context-area-error");
    expect(area.parentElement?.nextElementSibling?.id).toBe("plan-context-area-error");
    expect(document.querySelector("#plan-composer-error")).toBeNull();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(area, "clapham");
      area.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(area.value).toBe("clapham");
    expect(document.querySelector("#plan-context-area-error")).toBeNull();
  });
}
