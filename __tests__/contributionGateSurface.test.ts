import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  ContributionGateDialog,
  type ContributionGateDialogMode,
} from "@/components/identity/ContributionGateDialog";

function render(mode: ContributionGateDialogMode): string {
  return renderToStaticMarkup(
    createElement(ContributionGateDialog, {
      mode,
      error: null,
      onClose: () => {},
    }),
  );
}

describe("contribution identity gate", () => {
  it("offers sign-in when no account is available", () => {
    expect(render("sign_in_required")).toContain("Sign in to contribute");
  });

  it("explains the table request and offers only a known pub booking route", () => {
    const html = renderToStaticMarkup(
      createElement(ContributionGateDialog, {
        mode: "sign_in_required",
        purpose: "table_request",
        tableRequest: {
          venueName: "The Crown",
          contacts: {
            bookingHref: "https://thecrown.example/book",
            emailHref: null,
            phoneHref: null,
            phoneNumber: null,
            websiteHref: null,
          },
        },
        error: null,
        onClose: () => {},
      }),
    );

    expect(html).toContain('href="https://thecrown.example/book"');
  });

  it("routes a handle-less account back to handle setup", () => {
    const html = render("onboarding_required");
    expect(html).toContain("Choose your handle");
    expect(html).toContain("Choose a handle");
    expect(html).toContain('href="/u/you"');
    expect(html).toContain(
      "Pick a handle before you log a price.",
    );
  });

  it("collects no birth date in any mode", () => {
    const html = (["sign_in_required", "onboarding_required"] as const)
      .map(render)
      .join("");
    expect(html).not.toContain('type="date"');
    expect(html).not.toMatch(/date of birth/i);
  });

  it("asks no age question in any mode", () => {
    const html = `${render("sign_in_required")}${render("onboarding_required")}`;
    expect(html).not.toMatch(/18 or over|under 18|age confirmation/i);
  });
});
