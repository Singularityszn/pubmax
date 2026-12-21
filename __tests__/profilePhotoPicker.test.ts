// @vitest-environment jsdom

// Choosing a profile photo, from the button a person taps to the upload.
//
// `capture` on a file input tells iOS to open the camera and to leave the photo
// library out of the sheet. The sheet belongs to the operating system, so no
// test can see it. What a test can see is the input the button opens.

import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const wire = vi.hoisted(() => ({
  writes: [] as Array<{ url: string; init: RequestInit; options: unknown }>,
}));

vi.mock("next/image", () => ({
  default: ({ src, alt }: { src: string; alt: string }) => createElement("img", { src, alt }),
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/map" }));
vi.mock("@/lib/nativePlatform", () => ({ isNativeApp: () => false }));
vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => ({ user: { id: "user-1" }, handle: "alice", configured: true }),
}));
vi.mock("@/lib/authedFetch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/authedFetch")>()),
  authedActionFetch: async (url: string, init: RequestInit = {}, options?: unknown) => {
    if ((init.method ?? "GET") !== "GET") wire.writes.push({ url, init, options });
    return Response.json({ status: "ready", covers: [], profile: null });
  },
}));
// The real cropper needs a canvas. Its own output is measured in a browser by
// e2e/profile-photo-crop.spec.ts.
vi.mock("@/components/profile/ProfileImageCropper", () => ({
  default: ({ onCropped }: { onCropped: (file: File) => void }) =>
    createElement("button", { type: "button", onClick: () => onCropped(CROPPED) }, "Use photo"),
}));

import GroupChatDetailsDialog from "@/components/messages/GroupChatDetailsDialog";
import MessageAttachmentPicker from "@/components/messages/MessageAttachmentPicker";
import ProfileEditor from "@/components/profile/ProfileEditor";
import VenuePhotoComposer from "@/components/venue/VenuePhotoComposer";
import { profileImageCropTarget } from "@/lib/profileImagePicker";
import { profileImageSlotSpec, PROFILE_IMAGE_SLOTS } from "@/lib/profileImageSlots";
import { PROFILE_COVER_ADD_LABEL } from "@/lib/profileCovers";
import { clearSurfaceCache } from "@/lib/surfaceDataCache";

const { default: ProfileImageCropper } = await vi.importActual<
  typeof import("@/components/profile/ProfileImageCropper")
>("@/components/profile/ProfileImageCropper");

const CHOSEN = new File(["raw"], "IMG_0001.HEIC", { type: "image/heic" });
const CROPPED = new File(["jpeg"], "crop.jpg", { type: "image/jpeg" });
const noop = () => {};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  wire.writes.length = 0;
  clearSurfaceCache();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

async function mount(element: ReactElement): Promise<void> {
  await act(async () => root.render(element));
}

function button(label: string): HTMLButtonElement {
  const match = [...document.querySelectorAll("button")].find(
    (candidate) => candidate.textContent?.trim() === label,
  );
  if (!match) throw new Error(`no button labelled "${label}"`);
  return match;
}

/** Tap the visible button and answer with the file input that it opened. */
function inputOpenedBy(label: string): HTMLInputElement {
  const opened = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(noop);
  button(label).click();
  expect(opened).toHaveBeenCalledTimes(1);
  return opened.mock.contexts[0] as HTMLInputElement;
}

async function choose(input: HTMLInputElement): Promise<void> {
  Object.defineProperty(input, "files", { configurable: true, value: [CHOSEN] });
  await act(async () => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

const editor = () =>
  createElement(ProfileEditor, {
    handle: "alice",
    initial: {},
    onSaved: noop,
    onProfileChanged: noop,
    onClose: noop,
  });
const venue = () =>
  createElement(VenuePhotoComposer, {
    venueId: "venue-1",
    venueName: "The Lamb",
    onCancel: noop,
    onPosted: noop,
  });
const group = () =>
  createElement(GroupChatDetailsDialog, {
    conversationId: "c1",
    handle: "alice",
    title: "Friday",
    hasPhoto: false,
    onClose: noop,
    onSaved: noop,
  });
const message = () =>
  createElement(MessageAttachmentPicker, {
    open: true,
    disabled: false,
    onOpenChange: noop,
    onFileChange: noop,
    onKindSelected: noop,
  });

describe("a photo button opens the photo library", () => {
  it.each([
    ["profile photo", editor, "Choose photo"],
    ["profile cover", editor, PROFILE_COVER_ADD_LABEL],
    ["pub photo", venue, "Choose a photo"],
    ["group photo", group, "Add group photo"],
    ["message photo", message, "Photos"],
    ["message document", message, "Document"],
  ])("%s: no camera, and an iPhone's HEIC can be chosen", async (_name, element, label) => {
    await mount(element());
    const input = inputOpenedBy(label);
    expect(input.type).toBe("file");
    expect(input.hasAttribute("capture")).toBe(false);
    expect(input.accept.split(",")).toEqual(expect.arrayContaining(["image/jpeg", "image/heic"]));
  });

  it("opens the camera from the message Camera button only", async () => {
    await mount(message());
    expect(inputOpenedBy("Camera").getAttribute("capture")).toBe("environment");
  });
});

describe("a chosen profile photo is cropped before it is sent", () => {
  it.each([
    ["photo", "Choose photo", "/api/profiles/alice/avatar"],
    ["cover", PROFILE_COVER_ADD_LABEL, "/api/profiles/alice/covers"],
  ])("%s: sends nothing until Use photo, then posts the crop once", async (_name, label, url) => {
    await mount(editor());
    await choose(inputOpenedBy(label));
    expect(wire.writes).toEqual([]);

    await act(async () => button("Use photo").click());

    expect(wire.writes).toHaveLength(1);
    const [write] = wire.writes;
    expect(write).toMatchObject({
      url,
      init: { method: "POST" },
      options: { requiresIdentity: true },
    });
    expect((write!.init.body as FormData).get("photo")).toBe(CROPPED);
  });
});

describe("the crop step a person sees", () => {
  function cropper(slot: (typeof PROFILE_IMAGE_SLOTS)[number]): string {
    return renderToStaticMarkup(
      createElement(ProfileImageCropper, {
        target: profileImageCropTarget(slot),
        file: new File([new Uint8Array([0xff, 0xd8, 0xff])], "IMG_0001.HEIC", {
          type: "image/heic",
        }),
        onCancel: () => {},
        onCropped: () => {},
      }),
    );
  }

  it("frames each slot in that slot's own shape", () => {
    expect(cropper("avatar")).toContain(
      `aspect-ratio:${profileImageSlotSpec("avatar").aspectRatio}`,
    );
    expect(cropper("cover")).toContain(
      `aspect-ratio:${profileImageSlotSpec("cover").aspectRatio}`,
    );
  });

  it("gives the frame a name and a keyboard, and the zoom a label", () => {
    const markup = cropper("avatar");
    expect(markup).toContain('tabindex="0"');
    expect(markup).toContain("arrow keys");
    expect(markup).toContain('for="pe-avatar-zoom"');
    expect(markup).toContain(">Zoom</label>");
    expect(markup).toContain('type="range"');
  });

  it("adds no visible title over the slot's own label", () => {
    // "Cover photo" followed by "Position your cover photo" is a subtitle
    // repeating its label, and it read as two headings stacked at 390px.
    expect(cropper("cover")).not.toContain("Position your");
    expect(cropper("cover")).not.toContain("profileCropTitle");
  });

  it("offers a way out as well as a way on", () => {
    const markup = cropper("cover");
    expect(markup).toContain("Use photo");
    expect(markup).toContain("profileCropCancel");
    expect(markup).toContain(">Cancel</button>");
  });

  it("will not confirm a photo it has not measured yet", () => {
    // Server render has no image and no frame, so the confirm cannot fire on a
    // transform that means nothing.
    expect(cropper("avatar")).toMatch(/class="profileCropConfirm"[^>]*disabled/);
  });
});
