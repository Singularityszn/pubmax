// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { captureSocialVideoFrames } from "@/lib/captureSocialVideoPoster";

afterEach(() => vi.restoreAllMocks());

it("captures the poster and four evenly spaced frames, then releases the video", async () => {
  const video = document.createElement("video");
  const canvas = document.createElement("canvas");
  let position = 0;
  const captured: number[] = [];
  Object.defineProperties(video, {
    videoWidth: { value: 1280 }, videoHeight: { value: 720 }, duration: { value: 10 },
    src: { set: () => queueMicrotask(() => video.dispatchEvent(new Event("loadeddata"))) },
    currentTime: { get: () => position, set: (value: number) => { position = value; queueMicrotask(() => video.dispatchEvent(new Event("seeked"))); } },
  });
  vi.spyOn(video, "load").mockImplementation(() => {});
  vi.spyOn(canvas, "getContext").mockReturnValue({ drawImage: () => captured.push(position) } as unknown as CanvasRenderingContext2D);
  vi.spyOn(canvas, "toBlob").mockImplementation((callback) => callback(new Blob(["jpeg"], { type: "image/jpeg" })));
  const create = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation(((name: string) => name === "video" ? video : name === "canvas" ? canvas : create(name)) as typeof document.createElement);
  vi.stubGlobal("URL", { createObjectURL: () => "blob:video", revokeObjectURL: vi.fn() });

  const frames = await captureSocialVideoFrames(new File(["video"], "clip.mp4", { type: "video/mp4" }));
  expect(frames).toHaveLength(5);
  expect(captured).toEqual([0, 2, 4, 6, 8]);
  expect([canvas.width, canvas.height]).toEqual([640, 360]);
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:video");
  vi.unstubAllGlobals();
});
