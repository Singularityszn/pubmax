// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const authState = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
const updateUser = vi.hoisted(() => vi.fn<(input: { email: string }) => Promise<{ error: unknown }>>());
const supabaseState = vi.hoisted(() => ({ client: null as unknown }));

vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => authState.current,
}));
vi.mock("@/lib/authClient", () => ({
  ensureSupabaseBrowser: async () => supabaseState.client,
}));

import ChangeEmailCard from "@/components/profile/ChangeEmailCard";

let container: HTMLDivElement;
let root: Root | null = null;

async function settle(): Promise<void> {
  for (let turn = 0; turn < 4; turn += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function render(): Promise<void> {
  await act(async () => {
    root?.render(createElement(ChangeEmailCard));
  });
  await settle();
}

async function submit(value: string): Promise<void> {
  const input = container.querySelector<HTMLInputElement>('input[type="email"]');
  if (!input) throw new Error(`no email input in ${container.innerHTML}`);
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    container.querySelector("form")?.requestSubmit();
  });
  await settle();
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  authState.current = { configured: true, user: { id: "user-a", email: "old@example.com" } };
  updateUser.mockReset();
  supabaseState.client = { auth: { updateUser } };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  container.remove();
});

describe("ChangeEmailCard", () => {
  it("hands the new address to Supabase auth for the current session and says what happens next", async () => {
    updateUser.mockResolvedValue({ error: null });
    await render();
    await submit("  New@Example.com ");
    expect(updateUser).toHaveBeenCalledWith({ email: "new@example.com" });
    expect(container.querySelector("[role=status]")?.textContent).toBe(
      "Check your inbox to confirm the change. The old address gets a note too.",
    );
  });
});
