// A send loads this module when it needs it. Loaded here, it adds no wait to a test.
import "@/lib/imageSafety";

/** A file whose bytes read as a JPEG of the given size: a start, a scan header and picture data. No codec can draw it. */
export function jpegFile(name: string, size = 16): File {
  const bytes = new Uint8Array(size);
  bytes.set([0xff, 0xd8, 0xff, 0xda, 0, 2]);
  return new File([bytes], name, { type: "image/jpeg", lastModified: 1_700_000_000_000 });
}
