import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  canOpenAdminDocument,
} from "@/lib/adminAuth";

const incoming = vi.hoisted(() => ({ headers: new Headers() }));
const navigation = vi.hoisted(() => ({
  unauthorized: vi.fn(() => {
    throw new Error("NEXT_HTTP_ERROR_FALLBACK;401");
  }),
}));

vi.mock("next/headers", () => ({
  headers: async () => incoming.headers,
}));

vi.mock("next/navigation", () => ({
  unauthorized: navigation.unauthorized,
  usePathname: () => "/admin",
}));

vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) =>
    createElement("a", { href }, children),
}));

vi.mock("@/app/admin/AdminClient", () => ({
  default: () => createElement("div", null, "moderator console"),
}));

vi.mock("@/components/nav/SiteNav", () => ({
  default: () => createElement("nav", null, "site nav"),
}));

const ORIGINAL_ADMIN_TOKEN = process.env.ADMIN_TOKEN;

beforeEach(() => {
  navigation.unauthorized.mockClear();
  incoming.headers = new Headers();
});

afterEach(() => {
  if (ORIGINAL_ADMIN_TOKEN === undefined) delete process.env.ADMIN_TOKEN;
  else process.env.ADMIN_TOKEN = ORIGINAL_ADMIN_TOKEN;
  vi.restoreAllMocks();
});

describe("canOpenAdminDocument", () => {
  it("refuses a header list with no cookie when ADMIN_TOKEN is set", () => {
    process.env.ADMIN_TOKEN = "test-admin-secret";
    expect(canOpenAdminDocument(new Headers())).toBe(false);
  });
});

describe("the admin document", () => {
  it("refuses an anonymous request before the console mounts", async () => {
    process.env.ADMIN_TOKEN = "test-admin-secret";
    const { default: AdminPage } = await import("@/app/admin/page");
    await expect(AdminPage()).rejects.toThrow(/401/);
    expect(navigation.unauthorized).toHaveBeenCalledTimes(1);
  });
});
