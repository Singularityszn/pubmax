import { SOCIAL_VIDEO_FORMAT_ERROR, SOCIAL_VIDEO_LENGTH_ERROR, SOCIAL_VIDEO_MAX_SECONDS } from "@/lib/socialPostVideos";

export async function captureSocialVideoFrames(file: File): Promise<File[]> {
  const source = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.preload = "auto";
  video.muted = true;
  video.playsInline = true;
  const waitFor = (event: "loadeddata" | "seeked", action: () => void) => new Promise<void>((resolve, reject) => {
    const finish = (error?: Error) => {
      window.clearTimeout(timeout);
      video.removeEventListener(event, loaded);
      video.removeEventListener("error", failed);
      if (error) reject(error);
      else resolve();
    };
    const loaded = () => finish();
    const failed = () => finish(new Error(SOCIAL_VIDEO_FORMAT_ERROR));
    const timeout = window.setTimeout(failed, 10_000);
    video.addEventListener(event, loaded, { once: true });
    video.addEventListener("error", failed, { once: true });
    action();
  });
  try {
    await waitFor("loadeddata", () => { video.src = source; });
    if (video.videoWidth < 1 || video.videoHeight < 1 || !Number.isFinite(video.duration) || video.duration <= 0) {
      throw new Error(SOCIAL_VIDEO_FORMAT_ERROR);
    }
    if (video.duration > SOCIAL_VIDEO_MAX_SECONDS) throw new Error(SOCIAL_VIDEO_LENGTH_ERROR);
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("The video cover could not be made.");
    const frames: File[] = [];
    for (let index = 0; index < 5; index += 1) {
      if (index > 0) await waitFor("seeked", () => { video.currentTime = video.duration * index / 5; });
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const image = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.72));
      if (!image || image.size > 600_000) throw new Error("The video cover could not be made.");
      frames.push(new File([image], `frame-${index}.jpg`, { type: "image/jpeg" }));
    }
    return frames;
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(source);
  }
}
