import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const authState = vi.hoisted(() => ({
  user: null as { id: string } | null,
  clerkIntegrationConfigured: false,
}));

vi.mock("@clerk/nextjs", () => ({
  Show: ({ children }: { children: ReactNode }) => children,
  SignInButton: ({ children }: { children: ReactNode }) => children,
  SignUpButton: ({ children }: { children: ReactNode }) => children,
  UserButton: () => null,
}));

vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => authState,
}));

import ClerkAccountControls from "@/components/auth/ClerkAccountControls";

afterEach(() => {
  authState.user = null;
  authState.clerkIntegrationConfigured = false;
});

describe("Clerk account controls", () => {
  it("stays hidden without a product Supabase session", () => {
    const html = renderToStaticMarkup(createElement(ClerkAccountControls));

    expect(html).toBe("");
  });
});
