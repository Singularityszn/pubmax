// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const server = vi.hoisted(() => ({ workspace: {} as unknown, refuse: "", choices: [] as string[] }));
vi.mock("@/lib/authedFetch", () => ({
  authedActionJson: async (url: string, init: { body?: string }) => {
    if (!url.endsWith("/consents")) return { response: new Response(null, { status: 200 }), body: server.workspace };
    server.choices.push(JSON.parse(init.body ?? "{}").momentId);
    return server.refuse
      ? { response: new Response(null, { status: 503 }), body: { error: server.refuse } }
      : { response: new Response(null, { status: 200 }), body: {} };
  },
}));

import NightAlbum from "@/components/memories/NightAlbum";
import type { StoryWorkspace } from "@/lib/nightAlbum";

type Moment = StoryWorkspace["moments"][number];

const moment = (id: string, patch: Partial<Moment> = {}): Moment => ({
  id, kind: "photo", caption: "", venueId: null, venueName: null, occurredAt: null, ownedByCaller: true,
  ownerHandle: "hostx", consent: "pending", hasPhoto: true, mediaUrl: `https://photos.test/${id}.webp`,
  altText: "", altTextConfirmed: true, ...patch,
});

let container: HTMLDivElement;
let root: Root;

async function open(moments: Moment[], story: Partial<StoryWorkspace["story"]> = {}) {
  server.workspace = {
    story: { id: "story", title: "Friday orbit", summary: "", status: "draft", visibility: "private", publishedMomentIds: [], ...story },
    moments,
    contributors: [{ handle: "hostx", role: "host", status: "accepted", joinedAt: null, isCaller: true }],
    caller: { role: "host", canEdit: true },
  } satisfies StoryWorkspace;
  await act(async () => root.render(<NightAlbum storyId="story" title="Friday orbit" onClose={() => {}} />));
}

async function press(name: string) {
  const button = [...container.querySelectorAll("button")].find((item) => item.textContent?.includes(name));
  if (!button) throw new Error(`No button named ${name}`);
  await act(async () => button.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 })));
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  HTMLDialogElement.prototype.showModal = vi.fn();
  HTMLDialogElement.prototype.close = vi.fn();
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it("calls a photo private only while nobody else can see it", async () => {
  await open([moment("published"), moment("approved-unpublished", { consent: "approved" }), moment("kept")], {
    status: "published", visibility: "public", publishedMomentIds: ["published"],
  });
  await press("Hold to gather");
  await press("See all 3 photos");
  const labels = [...container.querySelectorAll("li button")].map((item) => item.textContent);
  expect(labels).toEqual(["", "Only you", "Only you"]);
});

it("offers the night's pubs to a photo added without one, and a search when there are none", async () => {
  await open([
    moment("new-photo"),
    moment("stop", { kind: "venue", hasPhoto: false, mediaUrl: null, venueId: "harp", venueName: "The Harp" }),
  ]);
  await press("Share a night");
  expect([...container.querySelectorAll(".shareNight__pub option")].map((item) => item.textContent)).toEqual(["The Harp", "No pub"]);
  expect(container.querySelector<HTMLSelectElement>(".shareNight__pub select")?.value).toBe("");

  await act(async () => root.render(null));
  await open([moment("new-photo")]);
  await press("Share a night");
  await press("Choose a pub");
  expect(container.querySelector('input[type="search"]')).not.toBeNull();
});

it("keeps a way to finish hiding a photo when the Story was published meanwhile", async () => {
  await open([moment("a", { consent: "approved" })]);
  server.refuse = "This Moment is not out of the Story yet. Try again.";
  server.workspace = { ...(server.workspace as StoryWorkspace), story: { ...(server.workspace as StoryWorkspace).story, status: "published" } };
  await press("Mates can see my 1 photo");
  expect(container.querySelector("[role=status]")?.textContent).toBe(server.refuse);
  expect(container.querySelector("[role=switch]")).toBeNull();

  server.refuse = "";
  await press("Try hiding that photo again");
  expect(server.choices).toEqual(["a", "a"]);
  expect(container.querySelector("[role=status]")?.textContent).toBe("Only you can see your photos now.");
  expect(container.textContent).not.toContain("Try hiding");
});
