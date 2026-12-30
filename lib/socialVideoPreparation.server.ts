import "server-only";

import {
  parseSocialVideoDuration, SOCIAL_VIDEO_FORMAT_ERROR, SOCIAL_VIDEO_LENGTH_ERROR,
  SOCIAL_VIDEO_MAX_BYTES, SOCIAL_VIDEO_SIZE_ERROR,
} from "@/lib/socialPostVideos";

export type PreparedSocialVideo = {
  bytes: ArrayBuffer;
  durationSeconds: number;
};

const AVC_CODEC = /^avc1\.(?:42|4d|64)[0-9a-f]{4}$/i;

export class InvalidSocialVideo extends Error {}

export async function prepareSocialVideo(source: Blob): Promise<PreparedSocialVideo> {
  if (source.size < 1 || source.size > SOCIAL_VIDEO_MAX_BYTES) {
    throw new InvalidSocialVideo(SOCIAL_VIDEO_SIZE_ERROR);
  }
  const { BlobSource, BufferTarget, Conversion, Input, MP4, Mp4OutputFormat, Output, QTFF } =
    await import("mediabunny");
  const input = new Input({ source: new BlobSource(source), formats: [MP4, QTFF] });
  try {
    const [videoTracks, audioTracks] = await Promise.all([input.getVideoTracks(), input.getAudioTracks()]);
    const [picture] = videoTracks;
    const [sound] = audioTracks;
    if (!picture || videoTracks.length !== 1 || audioTracks.length > 1 ||
        !AVC_CODEC.test(await picture.getCodecParameterString() ?? "") ||
        (sound && await sound.getCodecParameterString() !== "mp4a.40.2")) {
      throw new InvalidSocialVideo(SOCIAL_VIDEO_FORMAT_ERROR);
    }
    const durationSeconds = parseSocialVideoDuration(await input.computeDuration());
    if (durationSeconds === null) throw new InvalidSocialVideo(SOCIAL_VIDEO_LENGTH_ERROR);

    const target = new BufferTarget();
    const output = new Output({ target, format: new Mp4OutputFormat({ fastStart: "in-memory" }) });
    const conversion = await Conversion.init({
      input,
      output,
      tracks: "primary",
      copy: { mode: "forced" },
      tags: {},
    });
    if (!conversion.isValid || conversion.utilizedTracks.length !== 1 + audioTracks.length) {
      throw new InvalidSocialVideo(SOCIAL_VIDEO_FORMAT_ERROR);
    }
    await conversion.execute();
    if (!target.buffer || target.buffer.byteLength > SOCIAL_VIDEO_MAX_BYTES) {
      throw new InvalidSocialVideo(SOCIAL_VIDEO_SIZE_ERROR);
    }
    return { bytes: target.buffer, durationSeconds };
  } catch (error) {
    if (error instanceof InvalidSocialVideo) throw error;
    throw new InvalidSocialVideo(SOCIAL_VIDEO_FORMAT_ERROR);
  } finally {
    input.dispose();
  }
}
