// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => ({ user: { id: "owner" }, session: { user: { id: "owner" }, access_token: "token" }, identityResolved: true }),
}));

import PrivateIdentityEditor, { PrivateIdentityEditorForm } from "@/components/identity/PrivateIdentityEditor";
import { genderFromLegacySex } from "@/lib/privateIdentity";
import { loadPrivateIdentity } from "@/lib/privateIdentityClient";

const formProps = {
  email: "",
  fullName: "",
  fullNameError: "",
  gender: "" as const,
  genderSelfDescribed: "",
  dateOfBirth: "",
  saving: false,
  saveEnabled: true,
  message: "",
  onRetryLoad: null,
  onFullNameChange: () => {},
  onGenderChange: () => {},
  onGenderSelfDescribedChange: () => {},
  onDateOfBirthChange: () => {},
  onSubmit: () => {},
};

describe("private identity editor", () => {
  it("waits for identity resolution before loading private account details", () => {
    const editorSource = readFileSync(
      join(process.cwd(), "components/identity/PrivateIdentityEditor.tsx"),
      "utf8",
    );
    expect(editorSource).toContain("identityResolved");
    expect(editorSource).toMatch(/if \(!auth \|\| !identityResolved\)/);
  });

  it("exposes the personal fields and states the privacy boundary", () => {
    const html = renderToStaticMarkup(
      createElement(PrivateIdentityEditorForm, formProps),
    );

    expect(html).toContain("Name");
    expect(html).toContain("Date of birth");
    expect(html).toContain('type="date"');
    expect(html).not.toContain("required");
    expect(html).toContain("Gender");
    expect(html).toContain("Self-described");
    expect(html).toContain("Prefer not to say");
    // Defect 4: one Gender field. The legacy sex question never renders.
    expect(html).not.toContain("<label>Sex");
    expect(html).toContain("Only you can see these details");
    expect(html).toContain("never show on your profile");
  });

  it("shows a sensible Gender for an account with only a legacy sex answer", () => {
    expect(genderFromLegacySex("female")).toBe("woman");
    expect(genderFromLegacySex("male")).toBe("man");
    expect(genderFromLegacySex("prefer_not_to_say")).toBe("prefer_not_to_say");
    // "intersex" names no gender; the field stays visibly unset.
    expect(genderFromLegacySex("intersex")).toBe("");
    expect(genderFromLegacySex("")).toBe("");

    // The editor applies the mapping only when no gender is stored, and the
    // save path never writes sex back.
    const editorSource = readFileSync(
      join(process.cwd(), "components/identity/PrivateIdentityEditor.tsx"),
      "utf8",
    );
    expect(editorSource).toContain(
      "setGender(result.gender || genderFromLegacySex(result.sex))",
    );
    expect(editorSource).not.toContain("sex,");
    expect(editorSource).not.toContain("onSexChange");
  });

  it("shows the sign-in email read-only with its explanation", () => {
    const withEmail = renderToStaticMarkup(
      createElement(PrivateIdentityEditorForm, {
        ...formProps,
        email: "person@example.com",
      }),
    );
    expect(withEmail).toContain("person@example.com");
    expect(withEmail).toContain('readOnly=""');
    expect(withEmail).toContain("Your sign-in address");

    const withoutEmail = renderToStaticMarkup(
      createElement(PrivateIdentityEditorForm, formProps),
    );
    expect(withoutEmail).not.toContain("Your sign-in address");
  });

  it("offers the self-describe line only for a self-described gender", () => {
    const closed = renderToStaticMarkup(
      createElement(PrivateIdentityEditorForm, {
        ...formProps,
        gender: "woman" as const,
      }),
    );
    expect(closed).not.toContain("Your words");

    const open = renderToStaticMarkup(
      createElement(PrivateIdentityEditorForm, {
        ...formProps,
        gender: "self_described" as const,
        genderSelfDescribed: "genderfluid",
      }),
    );
    expect(open).toContain("Your words");
    expect(open).toContain("genderfluid");
  });

  it("puts the required Name field first and surfaces its inline error", () => {
    // Defect 3: names are not optional on this form and must be findable -
    // the first field of the private details editor, labelled plainly.
    const html = renderToStaticMarkup(
      createElement(PrivateIdentityEditorForm, formProps),
    );
    const firstLabel = html.indexOf("<label>Name");
    expect(firstLabel).toBeGreaterThan(-1);
    expect(firstLabel).toBe(html.indexOf("<label>"));
    expect(html).not.toContain("Name <small>Optional</small>");

    const withError = renderToStaticMarkup(
      createElement(PrivateIdentityEditorForm, {
        ...formProps,
        fullNameError: "Add your name.",
      }),
    );
    expect(withError).toContain("Add your name.");
    expect(withError).toContain('role="alert"');
    expect(withError).toContain('aria-invalid="true"');
  });

  it("saves optional details without a name and rejects clearing a changed name", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    let details: Record<string, string> = { dateOfBirth: "1990-01-01" };
    const request = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "PATCH") details = { ...details, ...JSON.parse(init.body as string) };
      return Response.json(details);
    });
    vi.stubGlobal("fetch", request);
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    const change = async (input: HTMLInputElement, value: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
    };
    const submit = async () => act(async () => {
      host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    try {
      await act(async () => root.render(createElement(PrivateIdentityEditor)));
      const date = host.querySelector('input[type="date"]') as HTMLInputElement;
      await change(date, "2015-02-03");
      await submit();
      expect(JSON.parse(request.mock.calls.at(-1)![1]!.body as string)).toEqual({ dateOfBirth: "2015-02-03" });
      await change(date, "");
      await submit();
      expect(JSON.parse(request.mock.calls.at(-1)![1]!.body as string)).toEqual({ dateOfBirth: "" });
      const gender = host.querySelector("select")!;
      await act(async () => {
        gender.value = "woman";
        gender.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await submit();
      expect(JSON.parse(request.mock.calls.at(-1)![1]!.body as string)).toEqual({ gender: "woman", genderSelfDescribed: "" });
      const name = host.querySelector('input[autocomplete="name"]') as HTMLInputElement;
      await change(name, "A name");
      await submit();
      await change(name, "");
      const count = request.mock.calls.length;
      await submit();
      expect(request).toHaveBeenCalledTimes(count);
      expect(host.textContent).toContain("Add your name.");
    } finally {
      await act(async () => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  });

  it.each([
    ["female", "", "woman"],
    ["male", "", "man"],
    ["prefer_not_to_say", "", "prefer_not_to_say"],
    ["intersex", "", ""],
    ["female", "man", "man"],
  ])("does not save unchanged displayed gender for legacy sex %s", async (sex, storedGender, displayedGender) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const request = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) =>
      Response.json(init?.method === "PATCH" ? {} : { sex, gender: storedGender, dateOfBirth: "1990-01-01" }),
    );
    vi.stubGlobal("fetch", request);
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    try {
      await act(async () => root.render(createElement(PrivateIdentityEditor)));
      expect(host.querySelector("select")!.value).toBe(displayedGender);
      const date = host.querySelector('input[type="date"]') as HTMLInputElement;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(date, "2000-01-01");
        date.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => {
        host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      });
      expect(JSON.parse(request.mock.calls.at(-1)![1]!.body as string)).toEqual({ dateOfBirth: "2000-01-01" });
    } finally {
      await act(async () => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  });

  it("preserves a name edited while a save is pending", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    let finishSave!: (response: Response) => void;
    const request = vi.fn((_input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === "PATCH"
        ? new Promise<Response>((resolve) => { finishSave = resolve; })
        : Promise.resolve(Response.json({ fullName: "Original" })),
    );
    vi.stubGlobal("fetch", request);
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    const change = async (input: HTMLInputElement, value: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    try {
      await act(async () => root.render(createElement(PrivateIdentityEditor)));
      const name = host.querySelector('input[autocomplete="name"]') as HTMLInputElement;
      await change(name, "Submitted");
      await act(async () => {
        host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      });
      await change(name, "New edit");
      await act(async () => finishSave(Response.json({})));
      expect(name.value).toBe("New edit");
      await act(async () => {
        host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      });
      expect(JSON.parse(request.mock.calls.at(-1)![1]!.body as string)).toEqual({ fullName: "New edit" });
      await act(async () => finishSave(Response.json({})));
    } finally {
      await act(async () => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  });

  it("uses saved values and preserves edits made during the request", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    let finishSave!: (response: Response) => void;
    const request = vi.fn((_input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === "PATCH"
        ? new Promise<Response>((resolve) => { finishSave = resolve; })
        : Promise.resolve(Response.json({ fullName: "Original", gender: "self_described", genderSelfDescribed: "Original words", dateOfBirth: "1990-01-01" })),
    );
    vi.stubGlobal("fetch", request);
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    const change = async (input: HTMLInputElement, value: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    try {
      await act(async () => root.render(createElement(PrivateIdentityEditor)));
      const name = host.querySelector('input[autocomplete="name"]') as HTMLInputElement;
      const words = host.querySelector('input[maxlength="60"]') as HTMLInputElement;
      const date = host.querySelector('input[type="date"]') as HTMLInputElement;
      await change(name, "Anne  Smith");
      await change(words, "New  words");
      await change(date, "2000-01-01");
      await act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
      await change(date, "2001-01-01");
      await act(async () => finishSave(Response.json({ fullName: "Anne Smith", gender: "self_described", genderSelfDescribed: "New words", dateOfBirth: "2000-01-01" })));
      expect(name.value).toBe("Anne Smith");
      expect(words.value).toBe("New words");
      expect(date.value).toBe("2001-01-01");
      await act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
      expect(JSON.parse(request.mock.calls.at(-1)![1]!.body as string)).toEqual({ dateOfBirth: "2001-01-01" });
      await act(async () => finishSave(Response.json({ fullName: "Anne Smith", gender: "self_described", genderSelfDescribed: "New words", dateOfBirth: "2001-01-01" })));
    } finally {
      await act(async () => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  });

  it("keeps save disabled and offers retry after a failed load", async () => {
    const auth = { userId: "user-a", accessToken: "token-a" };
    const result = await loadPrivateIdentity(
      auth,
      async () =>
        new Response(
          JSON.stringify({ error: "Private details are unavailable." }),
          { status: 503 },
        ),
    );
    expect(result).toEqual({
      status: "unavailable",
      error: "Private details are unavailable.",
    });
    if (result.status !== "unavailable") {
      throw new Error("Expected unavailable private identity state.");
    }

    const html = renderToStaticMarkup(
      createElement(PrivateIdentityEditorForm, {
        ...formProps,
        saveEnabled: false,
        message: result.error,
        onRetryLoad: () => {},
      }),
    );
    expect(html).toContain('type="submit" disabled=""');
    expect(html).toContain("Try again");
  });

  it("loads every private field for the owner", async () => {
    const auth = { userId: "user-a", accessToken: "token-a" };
    const result = await loadPrivateIdentity(
      auth,
      async () =>
        new Response(
          JSON.stringify({
            complete: true,
            handle: "night_person",
            fullName: "Full Name",
            sex: "female",
            gender: "self_described",
            genderSelfDescribed: "genderfluid",
            dateOfBirth: "1990-01-01",
          }),
          { status: 200 },
        ),
    );
    expect(result).toEqual({
      status: "ready",
      dateOfBirth: "1990-01-01",
      fullName: "Full Name",
      sex: "female",
      gender: "self_described",
      genderSelfDescribed: "genderfluid",
    });
  });
});
