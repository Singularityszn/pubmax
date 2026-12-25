// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import { requestMobileSheetDismiss } from "@/lib/mobileShell";

describe("mobile sheet dismissal", () => {
  it("dispatches sheet dismissal synchronously to window listeners", () => {
    const dismiss = vi.fn();
    window.addEventListener("pubmax:mobile-sheet-dismiss", dismiss);
    try {
      requestMobileSheetDismiss(() => {});
      expect(dismiss).toHaveBeenCalledOnce();
      expect(dismiss.mock.calls[0]?.[0]).toBeInstanceOf(CustomEvent);
    } finally {
      window.removeEventListener("pubmax:mobile-sheet-dismiss", dismiss);
    }
  });
});
