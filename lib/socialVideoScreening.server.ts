import "server-only";

import { prepareSocialPhoto } from "@/lib/socialPostMedia.server";
import { checkSocialImage, SocialImageScreeningError } from "@/lib/socialPostModeration";

export async function checkSocialVideo(frames: readonly File[]): Promise<void> {
  if (frames.length !== 5) throw new SocialImageScreeningError("IMAGE_CHECK_UNAVAILABLE");
  await Promise.all(frames.map(async (frame) => {
    const image = await prepareSocialPhoto(frame);
    await checkSocialImage(image.bytes);
  }));
}
