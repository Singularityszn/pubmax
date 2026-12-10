import { act } from "react";
import { expect, it, vi } from "vitest";

export function registerPlanComposerAreaMismatchTest(
  mountComposer: () => Promise<void>,
  sortIt: (query: string) => Promise<void>,
  openTune: () => Promise<void>,
): void {
  it("opens a city-scoped area picker beside a foreign-area message", async () => {
    const message = "We only know Vauxhall in Birmingham, not London. Pick a London area.";
    vi.stubGlobal("fetch", vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      return url.includes("/api/plans/generate")
        ? Response.json({ error: message, code: "NIGHT_AREA_CITY_MISMATCH", retryable: false }, { status: 422 })
        : Response.json([]);
    }));
    window.history.replaceState({}, "", "/plan?query=3%20pubs%20near%20Vauxhall");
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

  it("shows the next step without an empty area picker in a city with no areas", async () => {
    const message = "We only know Soho in London, not Liverpool. Add pubs by name.";
    vi.stubGlobal("fetch", vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      return url.includes("/api/plans/generate")
        ? Response.json({ error: message, code: "NIGHT_AREA_CITY_MISMATCH", retryable: false }, { status: 422 })
        : Response.json([]);
    }));
    window.history.replaceState({}, "", "/plan?city=liverpool&query=pints%20near%20Soho");
    await mountComposer();
    await vi.waitFor(() => expect(document.querySelector("#plan-composer [role='alert']")?.textContent).toBe(message));
    expect(document.querySelector("#plan-context-area")).toBeNull();
  });

  it("keeps a newer area choice when an older mismatch response arrives", async () => {
    await mountComposer();
    await sortIt("Pints in Clapham");
    await openTune();
    let releaseResponse!: (response: Response) => void;
    let markRequestStarted!: () => void;
    const requestStarted = new Promise<void>((resolve) => { markRequestStarted = resolve; });
    const pendingResponse = new Promise<Response>((resolve) => { releaseResponse = resolve; });
    vi.stubGlobal("fetch", vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/api/plans/generate")) {
        markRequestStarted();
        return pendingResponse;
      }
      return Response.json([]);
    }));
    const query = document.querySelector<HTMLInputElement>("[role='dialog'] #plan-concierge-query")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(query, "3 pubs near Vauxhall");
      query.dispatchEvent(new Event("input", { bubbles: true }));
      [...document.querySelectorAll<HTMLButtonElement>("[role='dialog'] button")].find((button) => button.textContent === "Plan it again")!.click();
    });
    await requestStarted;
    const area = document.querySelector<HTMLSelectElement>("[role='dialog'] #plan-context-area")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(area, "manchester-city-centre");
      area.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => {
      releaseResponse(Response.json({ error: "We only know Vauxhall in Birmingham, not London. Pick a London area.", code: "NIGHT_AREA_CITY_MISMATCH" }, { status: 422 }));
      await pendingResponse;
    });
    expect(area.value).toBe("manchester-city-centre");
    expect(document.querySelector("#plan-context-area-error")).toBeNull();
  });
}
