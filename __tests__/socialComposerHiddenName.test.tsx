// @vitest-environment jsdom

// The hidden-name switch is on a new post only. Turning it on makes the post
// public and puts away the pub picker, its score and photo tags, because each
// would name the author. An edit shows the choice and cannot move it.

import { createElement } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HIDDEN_NAME_OWN_LINE, HIDDEN_NAME_TOGGLE_LABEL } from "@/lib/socialHiddenName";
import type { SocialPostDTO } from "@/lib/socialPosts";

const transport = vi.hoisted(() => ({
  authedActionJson: vi.fn(),
}));

vi.mock("@/lib/authedFetch", () => transport);

vi.mock("@/lib/socialComposerDrafts", () => ({
  readSocialDraftPhoto: vi.fn(async () => null),
  saveSocialDraftPhoto: vi.fn(async () => undefined),
}));

import SocialComposer from "@/app/social/SocialComposer";

const POST: SocialPostDTO = {
  id: "11111111-1111-4111-8111-111111111111",
  kind: "standard",
  visibility: "friends",
  body: "Keep the policy",
  area: null,
  venueId: null,
  venueProjected: false,
  hashtags: [],
  commentPolicy: "locked",
  nameHidden: false,
  photo: null,
  moderationState: "approved",
  featureRequest: null,
  revision: 1,
  mutationVersion: 1,
  editedAt: null,
  createdAt: "2026-08-30T12:00:00.000Z",
  updatedAt: "2026-08-30T12:00:00.000Z",
  author: { handle: "alice" },
  ownedByViewer: true,
  venueName: null,
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function button(host: HTMLElement, label: string): HTMLButtonElement {
  const match = [...host.ownerDocument.body.querySelectorAll("button")].find(
    (candidate) => candidate.textContent === label,
  );
  if (!(match instanceof HTMLButtonElement)) {
    throw new Error(`Button not found: ${label}`);
  }
  return match;
}

function setBody(host: HTMLElement, value: string): void {
  const field = host.ownerDocument.body.querySelector("textarea");
  if (!(field instanceof HTMLTextAreaElement)) throw new Error("Post body not found");
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
  setter?.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

let host: HTMLDivElement;
let root: Root | null;

async function mount(props: { post?: SocialPostDTO; scope?: string }): Promise<void> {
  await act(async () => {
    root?.render(
      createElement(SocialComposer, {
        post: props.post,
        draftScope: props.scope ?? "account-a",
        onSaved: vi.fn(),
      }),
    );
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  });
  transport.authedActionJson.mockReset();
  localStorage.clear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  host?.remove();
  delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  vi.restoreAllMocks();
});

function hiddenNameSwitch(): HTMLInputElement {
  const label = [...host.ownerDocument.body.querySelectorAll("label")].find((candidate) =>
    (candidate.textContent ?? "").includes(HIDDEN_NAME_TOGGLE_LABEL));
  const input = label?.querySelector("input");
  if (!(input instanceof HTMLInputElement)) throw new Error("Hidden-name switch not found");
  return input;
}

function labels(): string[] {
  return [...host.ownerDocument.body.querySelectorAll("label")].map((label) => label.textContent ?? "");
}

describe("Social composer hidden-name switch", () => {
  it("shows the pub and person tag fields with the name hidden", async () => {
    transport.authedActionJson.mockResolvedValueOnce({
      response: json({ post: { ...POST, nameHidden: true, visibility: "public" } }, 201),
      body: { post: { ...POST, nameHidden: true, visibility: "public" } },
    });
    await mount({});
    await act(async () => {
      button(host, "New post").click();
    });
    expect(labels().some((text) => text.startsWith("Venue"))).toBe(true);
    await act(async () => {
      hiddenNameSwitch().click();
    });
    expect(hiddenNameSwitch().checked).toBe(true);
    expect(labels().some((text) => text.startsWith("Venue"))).toBe(true);
    expect(labels().some((text) => text.startsWith("Person tags"))).toBe(true);
    const visibility = [...host.ownerDocument.body.querySelectorAll("select")].find((select) =>
      select.closest("label")?.textContent?.startsWith("Visibility"));
    expect(visibility?.value).toBe("public");
    expect(visibility?.disabled).toBe(true);

    await act(async () => {
      setBody(host, "Who keeps nicking the good stools");
    });
    await act(async () => {
      button(host, "Post").click();
      await Promise.resolve();
      await Promise.resolve();
    });
    const [, init] = transport.authedActionJson.mock.calls[0] as [string, { body: string }];
    expect(JSON.parse(init.body)).toMatchObject({ nameHidden: true, visibility: "public", venueId: null });
  });

  it("sends no flag at all for an ordinary post", async () => {
    transport.authedActionJson.mockResolvedValueOnce({
      response: json({ post: POST }, 201),
      body: { post: POST },
    });
    await mount({});
    await act(async () => {
      button(host, "New post").click();
    });
    await act(async () => {
      setBody(host, "A quid under the usual");
    });
    await act(async () => {
      button(host, "Post").click();
      await Promise.resolve();
      await Promise.resolve();
    });
    const [, init] = transport.authedActionJson.mock.calls[0] as [string, { body: string }];
    expect(JSON.parse(init.body)).not.toHaveProperty("nameHidden");
  });

  it("saves an audience change for an existing captionless Outbox video", async () => {
    const post: SocialPostDTO = { ...POST, body: "", video: {
      url: `/api/social/videos/${POST.id}`, contentType: "video/mp4", durationSeconds: 1, reviewState: "held",
    } };
    transport.authedActionJson.mockResolvedValueOnce({ response: json({ post }), body: { post } });
    await mount({ post });
    await act(async () => button(host, "Edit post").click());
    const visibility = [...document.querySelectorAll("select")].find((select) =>
      select.closest("label")?.textContent?.startsWith("Visibility"));
    if (!visibility) throw new Error("Visibility field missing");
    await act(async () => {
      visibility.value = "private";
      visibility.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(button(host, "Save").disabled).toBe(false);
    await act(async () => button(host, "Save").click());
    const [, init] = transport.authedActionJson.mock.calls[0] as [string, { body: string }];
    expect(JSON.parse(init.body)).toMatchObject({ body: "", visibility: "private" });
  });

  it("sends person tags on an edit only when the author changes them", async () => {
    const post: SocialPostDTO = { ...POST, tags: [{ handle: "bob" }] };
    transport.authedActionJson.mockResolvedValue({ response: json({ post }), body: { post } });
    await mount({ post });
    const sent = () => JSON.parse((transport.authedActionJson.mock.lastCall as [string, { body: string }])[1].body);
    await act(async () => button(host, "Edit post").click());
    await act(async () => setBody(host, "New words"));
    await act(async () => button(host, "Save").click());
    expect(sent()).not.toHaveProperty("tagHandles");

    await act(async () => button(host, "Edit post").click());
    const tags = [...document.querySelectorAll("label")].find((label) => label.textContent?.startsWith("Person tags"))?.querySelector("input");
    if (!tags) throw new Error("Person tags field missing");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(tags, "");
      tags.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => button(host, "Save").click());
    expect(sent()).toMatchObject({ tagHandles: [] });
  });

  it.each([
    ["leaves out tags an older draft holds when one came back", { tagHandles: "bob" }, "bob carol", undefined],
    ["leaves out tags an older draft holds when one was taken off", { tagHandles: "bob carol" }, "bob", undefined],
    ["leaves out tags the author did not edit", { tagHandles: "bob carol", baseTagHandles: "bob carol" }, "bob", undefined],
    ["applies the author's own change to the tags the post has now", { tagHandles: "bob carol erin", baseTagHandles: "bob carol dan" }, "bob dan fay", ["bob", "fay", "erin"]],
  ])("a restored draft %s", async (_case, saved, current, expected) => {
    const post: SocialPostDTO = { ...POST, tags: current.split(" ").map((handle) => ({ handle })) };
    localStorage.setItem(`pubmaxx:social-composer:v1:account-a:${POST.id}`, JSON.stringify({ body: "Saved words", ...saved, baseMutationVersion: 1 }));
    transport.authedActionJson.mockResolvedValue({ response: json({ post }), body: { post } });
    await mount({ post });
    await act(async () => button(host, "Edit post").click());
    await act(async () => button(host, "Save").click());
    const sent = JSON.parse((transport.authedActionJson.mock.lastCall as [string, { body: string }])[1].body);
    expect(sent.body).toBe("Saved words");
    expect(sent.tagHandles).toEqual(expected);
  });

  it("shows the choice on an edit and offers no way to change it", async () => {
    await mount({ post: { ...POST, nameHidden: true, visibility: "public" } });
    await act(async () => {
      button(host, "Edit post").click();
    });
    expect(host.ownerDocument.body.textContent).toContain(HIDDEN_NAME_OWN_LINE);
    expect(labels().some((text) => text.includes(HIDDEN_NAME_TOGGLE_LABEL))).toBe(false);
    expect(labels().some((text) => text.startsWith("Venue"))).toBe(true);
  });
});
