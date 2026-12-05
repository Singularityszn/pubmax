import { act } from "react";
import { vi } from "vitest";

export async function openPlanSuggestions(root: ParentNode = document): Promise<void> {
  const button = root.querySelector<HTMLButtonElement>(".planOwnCrawl__entry .screenSecondary button");
  if (button) await act(async () => button.click());
}

export async function settlePlanComposer(): Promise<void> {
  await act(async () => {
    for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
  });
}

/** A Plan control a lazy composer chunk or hydration may still be mounting: waits until it is present and enabled. */
export async function livePlanControl<T extends HTMLButtonElement | HTMLInputElement>(
  find: () => T | null,
  what: string,
): Promise<T> {
  return vi.waitFor(() => {
    const control = find();
    if (!control) throw new Error(`Prerequisite failure: ${what} is missing.`);
    if (control.disabled) throw new Error(`Prerequisite failure: ${what} is not live.`);
    return control;
  }, { timeout: 4000 });
}
