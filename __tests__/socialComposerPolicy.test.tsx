// @vitest-environment jsdom

// Posts take no comments yet, so the composer offers no Comments setting. The
// stored policy still travels: a new post opens as the default, and an edit
// keeps whatever the post already holds, so the day comments ship nothing has
// been silently rewritten.

import { createElement } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

function button(host: HTMLElement, label: string): HTMLButtonElement {
  const match = [...host.ownerDocument.body.querySelectorAll("button")].find(
    (candidate) => candidate.textContent === label,
  );
  if (!(match instanceof HTMLButtonElement)) {
    throw new Error(`Button not found: ${label}`);
  }
  return match;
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

describe("Social composer comment policy", () => {
  it("keeps an unsent caption private when another editor narrows the audience", async () => {
    localStorage.setItem(`pubmaxx:social-composer:v1:account-a:${POST.id}`, JSON.stringify({
      body: "Unsent caption", visibility: "public", baseMutationVersion: 1,
    }));
    await mount({ post: { ...POST, visibility: "private", mutationVersion: 2 } });
    await act(async () => button(host, "Edit post").click());
    expect(document.body.querySelector("textarea")?.value).toBe("Unsent caption");
    const audience = [...document.body.querySelectorAll("label")]
      .find(label => label.textContent?.startsWith("Visibility"))?.querySelector("select");
    expect(audience?.value).toBe("private");
  });
});
