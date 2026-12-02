import { act } from "react";

export async function openPlanSuggestions(root: ParentNode = document): Promise<void> {
  const button = root.querySelector<HTMLButtonElement>(".planOwnCrawl__entry .screenSecondary button");
  if (button) await act(async () => button.click());
}

export async function settlePlanComposer(): Promise<void> {
  await act(async () => {
    for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
  });
}
