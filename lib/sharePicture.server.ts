import "server-only";

import { ImageResponse } from "next/og";

const PNG_DEFLATE_LEVEL = 8;

/** The same pixels in fewer bytes. A picture that cannot be packed again, or that would grow, stays as drawn. */
async function packPng(drawn: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  try {
    const { default: sharp } = await import("sharp");
    const packed = await sharp(drawn).png({ compressionLevel: PNG_DEFLATE_LEVEL }).toBuffer();
    return packed.byteLength < drawn.byteLength ? new Uint8Array(packed) : drawn;
  } catch {
    return drawn;
  }
}

/**
 * Draws a share picture as `ImageResponse` does, with the same headers, and sends it packed.
 * The renderer packs its PNG lightly, and a chat app drops a link preview that arrives late.
 */
export async function sharePicture(...drawing: ConstructorParameters<typeof ImageResponse>): Promise<Response> {
  const drawn = new ImageResponse(...drawing);
  const png = await packPng(new Uint8Array(await drawn.arrayBuffer()));
  return new Response(png, { status: drawn.status, statusText: drawn.statusText, headers: drawn.headers });
}
