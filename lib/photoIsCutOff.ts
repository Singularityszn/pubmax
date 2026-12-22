// A browser opens a photo that stops half way, and can draw the missing part
// black. Only the bytes say that the end is not there.

import { detectImageKind } from "@/lib/imageSafety";

/** True when a JPEG, PNG or WebP stops before its own end. Other files answer false. */
export function photoIsCutOff(bytes: Uint8Array): boolean {
  const kind = detectImageKind(bytes);
  if (kind === "jpeg") return !jpegHasEnd(bytes);
  if (kind === "png") return !pngHasEnd(bytes);
  if (kind === "webp") return new DataView(bytes.buffer, bytes.byteOffset).getUint32(4, true) + 8 > bytes.length;
  return false;
}

/** Walks the segments, because a preview inside the header has an end marker of its own. */
function jpegHasEnd(bytes: Uint8Array): boolean {
  let at = 2;
  while (at + 1 < bytes.length) {
    if (bytes[at] !== 0xff) {
      // Picture data. The next marker is an 0xFF that is not a stuffed byte or a restart.
      at = bytes.indexOf(0xff, at);
      if (at < 0) return false;
      continue;
    }
    const marker = bytes[at + 1]!;
    if (marker === 0xd9) return true;
    if (marker === 0xff) at += 1;
    else if (marker === 0 || marker === 1 || (marker >= 0xd0 && marker <= 0xd7)) at += 2;
    else at += 2 + ((bytes[at + 2]! << 8) | bytes[at + 3]!);
  }
  return false;
}

function pngHasEnd(bytes: Uint8Array): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let at = 8; at + 12 <= bytes.length; at += 12 + view.getUint32(at)) {
    if (view.getUint32(at + 4) === 0x49454e44) return true;
  }
  return false;
}
