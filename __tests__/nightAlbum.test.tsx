// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const server = vi.hoisted(() => ({ workspace: {} as unknown, refuse: "", offline: false, choices: [] as { momentId: string; status: string }[] }));
vi.mock("@/lib/authedFetch", () => ({
  authedActionJson: async (url: string, init: { body?: string }) => {
    if (server.offline) throw new TypeError("Failed to fetch");
    if (!url.endsWith("/consents")) return { response: new Response(null, { status: 200 }), body: server.workspace };
    server.choices.push(JSON.parse(init.body ?? "{}"));
    return server.refuse
      ? { response: new Response(null, { status: 503 }), body: { error: server.refuse } }
      : { response: new Response(null, { status: 200 }), body: {} };
  },
}));

import NightAlbum from "@/components/memories/NightAlbum";
import { NightSheet } from "@/components/plan/nightScreen";
import { dispatchDismissKey } from "@/lib/nativeBackGesture";
import type { StoryWorkspace } from "@/lib/nightAlbum";

type Moment = StoryWorkspace["moments"][number];

const moment = (id: string, patch: Partial<Moment> = {}): Moment => ({
  id, kind: "photo", caption: "", venueId: null, venueName: null, occurredAt: null, ownedByCaller: true,
  ownerHandle: "hostx", consent: "pending", hasPhoto: true, mediaUrl: `https://photos.test/${id}.webp`,
  altText: "", altTextConfirmed: true, ...patch,
});

let container: HTMLDivElement;
let root: Root;

async function open(moments: Moment[], story: Partial<StoryWorkspace["story"]> = {}, guests: StoryWorkspace["contributors"] = []) {
  server.workspace = {
    story: { id: "story", title: "Friday orbit", summary: "", status: "draft", visibility: "private", publishedMomentIds: [], ...story },
    moments,
    contributors: [{ handle: "hostx", role: "host", status: "accepted", joinedAt: null, isCaller: true }, ...guests],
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
  server.choices = [];
  server.refuse = "";
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
  HTMLDialogElement.prototype.close = function close() { this.open = false; };
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it("uses one native Back to close the album picker and leaves the next Back to the recap", async () => {
  await act(async () => root.render(
    <NightSheet title="Pick an album" onClose={() => root.render(null)}>
      <button type="button">Shared with you</button>
    </NightSheet>,
  ));
  expect(container.querySelector("dialog[open]")).not.toBeNull();
  await act(async () => { expect(dispatchDismissKey()).toBe(true); });
  expect(container.querySelector("dialog")).toBeNull();
  expect(dispatchDismissKey()).toBe(false);
});

it("calls a photo private only while nobody else can see it", async () => {
  await open([moment("published"), moment("approved-unpublished", { consent: "approved" }), moment("kept")], {
    status: "published", visibility: "public", publishedMomentIds: ["published"],
  });
  await press("Hold to see all 3 photos");
  await press("See all 3 photos");
  const labels = [...container.querySelectorAll("li button")].map((item) => item.textContent);
  expect(labels).toEqual(["", "Only you", "Only you"]);
});

it("drops a friend's photos when the album is no longer available on return", async () => {
  await open([moment("shared", { ownerHandle: "alex", ownedByCaller: false, consent: "approved" })], {}, [
    { handle: "alex", role: "contributor", status: "accepted", joinedAt: null, isCaller: false },
  ]);
  expect(container.textContent).toContain("alex");
  server.workspace = {};
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  expect(container.textContent).not.toContain("alex");
  expect(container.textContent).toContain("Try again");
});

it("keeps the album on screen when the signal drops on return", async () => {
  await open([moment("shared", { ownerHandle: "alex", ownedByCaller: false, consent: "approved" })], {}, [
    { handle: "alex", role: "contributor", status: "accepted", joinedAt: null, isCaller: false },
  ]);
  server.offline = true;
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  server.offline = false;
  expect(container.textContent).toContain("alex");
});

it("lets the owner take a published photo out of the recap and keeps the private photo", async () => {
  await open([moment("mine"), moment("private")], {
    status: "published", visibility: "unlisted", publishedMomentIds: ["mine"],
  });
  await press("Hold to see all 2 photos");
  await press("See all 2 photos");
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Open photo 1 from You"]')!.click());
  const workspace = server.workspace as StoryWorkspace;
  server.workspace = { ...workspace, story: { ...workspace.story, publishedMomentIds: [] } };
  await press("Remove from recap");
  expect(server.choices).toEqual([{ momentId: "mine", status: "withdrawn" }]);
  expect(container.textContent).not.toContain("Remove from recap");
  expect(container.textContent).toContain("Share photo");
  expect(container.textContent).not.toContain("Show everyone here");
});

it("offers the night's pubs to a photo added without one, and a search when there are none", async () => {
  await open([
    moment("new-photo"),
    moment("stop", { kind: "venue", hasPhoto: false, mediaUrl: null, venueId: "harp", venueName: "The Harp" }),
  ]);
  await press("Share photos");
  expect([...container.querySelectorAll(".shareNight__pub option")].map((item) => item.textContent)).toEqual(["The Harp", "No pub"]);
  expect(container.querySelector<HTMLSelectElement>(".shareNight__pub select")?.value).toBe("");

  await act(async () => root.render(null));
  await open([moment("new-photo")]);
  await press("Share photos");
  await press("Choose a pub");
  expect(container.querySelector('input[type="search"]')).not.toBeNull();
});

it("keeps a way to finish hiding a photo when the Story was published meanwhile", async () => {
  await open([moment("a", { consent: "approved" })]);
  server.refuse = "This Moment is not out of the Story yet. Try again.";
  server.workspace = { ...(server.workspace as StoryWorkspace), story: { ...(server.workspace as StoryWorkspace).story, status: "published" } };
  await press("Everyone here can see my 1 photo");
  expect(container.querySelector("[role=status]")?.textContent).toBe(server.refuse);
  expect(container.querySelector("[role=switch]")).toBeNull();

  server.refuse = "";
  await press("Try hiding that photo again");
  expect(server.choices).toEqual(Array(2).fill({ momentId: "a", status: "withdrawn" }));
  expect(container.querySelector("[role=status]")?.textContent).toBe("Only you can see your photos now.");
  expect(container.textContent).not.toContain("Try hiding");
});
