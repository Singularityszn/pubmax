import { act } from "react";
import { expect } from "vitest";

import { settlePlanComposer } from "./planComposerHarness";

export const planRequestQuestion = () => document.querySelector('[aria-label="Choose a planning request"]');

export async function pressStartNewRequest(): Promise<void> {
  await act(async () => {
    [...document.querySelectorAll("button")].find((button) => button.textContent === "Start the new request")!.click();
  });
  await settlePlanComposer();
}

/** A link never replaces a saved route by itself, so a test that wants the new request has to choose it. */
export async function startNewRequest(): Promise<void> {
  expect(planRequestQuestion(), "the saved route asks before a link replaces it").not.toBeNull();
  await pressStartNewRequest();
}
