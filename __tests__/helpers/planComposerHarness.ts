import { act } from "react";
import { expect, vi } from "vitest";

export function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

export function prerequisite<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`Prerequisite failure: ${what} is missing.`);
  return value;
}

export async function openPlanSuggestions(root: ParentNode = document): Promise<void> {
  const button = root.querySelector<HTMLButtonElement>("details.planMore > button");
  if (button) await act(async () => button.click());
}

/** The wizard is its own chunk, so its button can arrive after the composer. */
export async function openPlanWizard(): Promise<void> {
  const button = () => document.querySelector<HTMLButtonElement>(".planIntake__tune");
  await vi.waitFor(() => expect(button()).not.toBeNull());
  await act(async () => button()!.click());
}

export async function settlePlanComposer(): Promise<void> {
  await act(async () => {
    for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
  });
}

export function composerAuthMocks(
  actual: typeof import("@/lib/authedFetch"),
  identity: () => { signedIn: boolean; identityResolved: boolean },
): typeof import("@/lib/authedFetch") {
  return {
    ...actual,
    authedActionFetch: (...args) => {
      const state = identity();
      actual.publishAuthActionState({ status: state.signedIn ? "signed-in" : "signed-out", identityResolved: state.identityResolved });
      return actual.authedActionFetch(...args);
    },
  };
}

export function composerAuthClientMock(actual: typeof import("@/lib/authClient"), signedIn: () => boolean): typeof import("@/lib/authClient") {
  return { ...actual, getAccessToken: async () => signedIn() ? "fixture-token" : null };
}

export function composerDelayMock(actual: typeof import("@/lib/abortableDelay")): typeof import("@/lib/abortableDelay") {
  return { ...actual, waitUnlessAborted: async (_delay, signal) => !signal?.aborted };
}
