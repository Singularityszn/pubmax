import { SOCIAL_VIDEO_FORMAT_ERROR } from "@/lib/socialPostVideos";

export async function captureSocialVideoPoster(file: File): Promise<File> {
  const source = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.preload = "auto";
  video.muted = true;
  video.playsInline = true;
  try {
    await new Promise<void>((resolve, reject) => {
      const finish = (error?: Error) => {
        window.clearTimeout(timeout);
        video.onloadeddata = null;
        video.onerror = null;
        if (error) reject(error);
        else resolve();
      };
      const timeout = window.setTimeout(() => finish(new Error(SOCIAL_VIDEO_FORMAT_ERROR)), 10_000);
      video.onloadeddata = () => finish();
      video.onerror = () => finish(new Error(SOCIAL_VIDEO_FORMAT_ERROR));
      video.src = source;
    });
    if (video.videoWidth < 1 || video.videoHeight < 1) throw new Error(SOCIAL_VIDEO_FORMAT_ERROR);
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 960 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("The video cover could not be made.");
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const image = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
    if (!image) throw new Error("The video cover could not be made.");
    return new File([image], "poster.jpg", { type: "image/jpeg" });
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(source);
  }
}
