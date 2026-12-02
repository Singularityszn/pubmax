import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  AccountOnboardingForm,
  AccountOnboardingLoadError,
  canSubmitCheckedHandle,
} from "@/components/identity/AccountOnboarding";
import {
  checkAccountHandleAvailability,
  loadAccountOnboardingStatus,
} from "@/lib/accountOnboardingClient";

const noop = () => {};

function render(
  availability: "idle" | "checking" | "available" | "taken" | "reserved",
): string {
  return renderToStaticMarkup(
    createElement(AccountOnboardingForm, {
      handle: "night_owl",
      availability,
      busy: false,
      error: null,
      onHandleChange: noop,
      onSubmit: noop,
    }),
  );
}

describe("account onboarding surface", () => {
  it("offers one action, never a second button that skips what was not demanded", () => {
    const html = render("available");
    expect(html).not.toContain("Skip optional details");
    expect(html.match(/<button/gu)).toHaveLength(1);
  });

  it("keeps private details that profile editing owns off the first arrival", () => {
    const html = render("idle");
    expect(html).not.toContain("<select");
    expect(html).not.toContain("Optional private details");
  });

  it("keeps submit disabled until the exact handle was checked as available", () => {
    expect(canSubmitCheckedHandle("night_owl", "night_owl", "available")).toBe(
      true,
    );
    expect(canSubmitCheckedHandle("night_owl_2", "night_owl", "available")).toBe(
      false,
    );
    expect(canSubmitCheckedHandle("night_owl", "night_owl", "checking")).toBe(
      false,
    );
    expect(render("checking")).toContain("Checking");
    expect(render("checking")).toContain("disabled");
  });

  it("keeps the handle the one thing a claim waits for", () => {
    // A handle that has not been checked available still holds the action,
    // whatever else the card is carrying.
    expect(render("checking")).toContain("disabled");
    expect(render("taken")).toContain("disabled");
  });

  it("uses different copy for a taken handle and a reserved handle", () => {
    expect(render("taken")).toContain("That handle is already taken.");
    expect(render("reserved")).toContain("That handle is not available.");
    expect(render("available")).toContain("Handle available.");
  });

  it("keeps failed availability checks distinct from taken handles", async () => {
    for (const status of [429, 503]) {
      const request = async () =>
        new Response(
          JSON.stringify({ error: "Handle availability is unavailable." }),
          { status },
        );
      await expect(
        checkAccountHandleAvailability("night_owl", request),
      ).resolves.toEqual({
        status: "unavailable",
        error: "Handle availability is unavailable.",
      });
    }
  });

  it("offers a retry when account status cannot be loaded", async () => {
    const request = async () =>
      new Response(
        JSON.stringify({ error: "Account details are unavailable right now." }),
        { status: 503 },
      );
    await expect(loadAccountOnboardingStatus(request)).resolves.toEqual({
      status: "unavailable",
      error: "Account details are unavailable right now.",
    });

    const html = renderToStaticMarkup(
      createElement(AccountOnboardingLoadError, {
        error: "Account details are unavailable right now.",
        onRetry: noop,
      }),
    );
    expect(html).toContain("Account details are unavailable right now.");
    expect(html).toContain("Try again");
  });

  it("uses honest offline copy without changing online fault copy", () => {
    const online = renderToStaticMarkup(
      createElement(AccountOnboardingLoadError, {
        error: "Account setup is unavailable right now.",
        onRetry: noop,
        offline: false,
      }),
    );
    expect(online).toContain("Account setup is unavailable right now.");
    expect(online).not.toContain("You look offline.");

    const offline = renderToStaticMarkup(
      createElement(AccountOnboardingLoadError, {
        error: "Account setup is unavailable right now.",
        onRetry: noop,
        offline: true,
      }),
    );
    expect(offline).toContain("You look offline. We will retry when you are back.");
    expect(offline).not.toContain("Account setup is unavailable right now.");
  });

  it("treats offline status load as unavailable, never as claimable", async () => {
    const offline = async () => {
      throw new TypeError("Failed to fetch");
    };
    await expect(loadAccountOnboardingStatus(offline)).resolves.toEqual({
      status: "unavailable",
      error: "Account setup is unavailable right now.",
    });
  });

  it("keeps an aborted obsolete status read out of unavailable UI state", async () => {
    const interrupted = async () => {
      throw new DOMException("The operation was aborted.", "AbortError");
    };
    await expect(loadAccountOnboardingStatus(interrupted)).resolves.toEqual({
      status: "interrupted",
    });
  });

  it("returns a server handle on complete and incomplete status reads", async () => {
    const complete = async () =>
      Response.json({ complete: true, handle: "night_owl" });
    await expect(loadAccountOnboardingStatus(complete)).resolves.toEqual({
      status: "complete",
      handle: "night_owl",
    });

    const incompleteOwned = async () =>
      Response.json({ complete: false, handle: "night_owl" });
    await expect(loadAccountOnboardingStatus(incompleteOwned)).resolves.toEqual({
      status: "incomplete",
      handle: "night_owl",
    });

    const fresh = async () => Response.json({ complete: false });
    await expect(loadAccountOnboardingStatus(fresh)).resolves.toEqual({
      status: "incomplete",
    });
  });
});
