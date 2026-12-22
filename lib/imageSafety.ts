// Media hardening (Issue #33 / PRD §7.2, §7.7 follow-up): pure, dependency-free
// image safety checks for the Pint Drop upload path. Three responsibilities:
//
//   1. Magic-byte validation — verify the ACTUAL bytes match the declared MIME,
//      not just the extension/Content-Type a client can freely lie about.
//   2. Metadata stripping — remove EXIF (incl. GPS) and other ancillary
//      metadata by walking the container format's own segment/chunk structure,
//      entirely in TypeScript. No image-processing dependency: this is a
//      byte-level rewrite, not a decode/re-encode.
//   3. Orientation preservation. Read the original EXIF orientation so callers
//      can turn and mirror the stripped pixels before storage.
//
// Every function here is pure, so it is unit-testable against hand-crafted byte
// arrays with no real image files, no filesystem, and no native deps.
//
// Allow-list: JPEG, PNG, WebP — exactly what the Pint Drop composer accepts
// today (components/map/PintDropComposer.tsx uses accept="image/*", but the
// server-side allow-list in lib/pintDropsStore.ts's ALLOWED_TYPES has only
// ever been these three). HEIC is deliberately NOT included: it isn't in the
// server allow-list, so accepting its magic bytes here would silently widen
// the upload surface beyond what the rest of the stack validates for.
export type ImageKind = "jpeg" | "png" | "webp";

const at = (bytes: Uint8Array, i: number): number | undefined => bytes[i];

/**
 * Magic-byte signatures, checked against the FULL allow-list (independent of
 * any client-declared MIME) — used by detectImageKind. Kept in sync with the
 * per-MIME check below.
 */
function isJpegSignature(bytes: Uint8Array): boolean {
  return at(bytes, 0) === 0xff && at(bytes, 1) === 0xd8 && at(bytes, 2) === 0xff;
}

function isPngSignature(bytes: Uint8Array): boolean {
  return (
    at(bytes, 0) === 0x89 &&
    at(bytes, 1) === 0x50 &&
    at(bytes, 2) === 0x4e &&
    at(bytes, 3) === 0x47 &&
    at(bytes, 4) === 0x0d &&
    at(bytes, 5) === 0x0a &&
    at(bytes, 6) === 0x1a &&
    at(bytes, 7) === 0x0a
  );
}

function isWebpSignature(bytes: Uint8Array): boolean {
  // "RIFF" at 0..3, 4 bytes of little-endian size, "WEBP" at 8..11.
  return (
    at(bytes, 0) === 0x52 &&
    at(bytes, 1) === 0x49 &&
    at(bytes, 2) === 0x46 &&
    at(bytes, 3) === 0x46 &&
    at(bytes, 8) === 0x57 &&
    at(bytes, 9) === 0x45 &&
    at(bytes, 10) === 0x42 &&
    at(bytes, 11) === 0x50
  );
}

/**
 * Sniff the real container format from the leading bytes, independent of any
 * client-declared MIME. Returns null when the bytes don't match any allowed
 * signature (truncated file, HTML mislabelled as an image, garbage, etc).
 */
export function detectImageKind(bytes: Uint8Array): ImageKind | null {
  if (isJpegSignature(bytes)) return "jpeg";
  if (isPngSignature(bytes)) return "png";
  if (isWebpSignature(bytes)) return "webp";
  return null;
}

const MIME_TO_KIND: Record<string, ImageKind> = {
  "image/jpeg": "jpeg",
  "image/png": "png",
  "image/webp": "webp",
};

/**
 * Content-sniff the leading bytes against the declared MIME so a client can't
 * pass the type/size check with a mislabelled or crafted file (e.g. a script
 * renamed .jpg). Pure over Uint8Array — no File needed. Unknown MIME is
 * rejected outright: this is defence-in-depth on top of the same allow-list a
 * caller has already gated (e.g. lib/pintDropsStore.ts's validatePhoto).
 */
export function magicBytesOk(bytes: Uint8Array, mime: string): boolean {
  const expected = MIME_TO_KIND[mime];
  if (!expected) return false;
  return detectImageKind(bytes) === expected;
}

// ── JPEG segment walking ─────────────────────────────────────────────────────
//
// JPEG is a stream of marker segments: 0xFF followed by a marker byte, then
// (for most markers) a big-endian 2-byte length INCLUDING the length field
// itself, then that many bytes of payload. SOS (Start of Scan, 0xDA) has raw
// scan data after its header, which is copied through as it is.
//
// The lists below name what STAYS: the segments that a decoder needs, and three
// application blocks. Every other block goes, whoever wrote it: Exif and XMP
// (APP1), a second picture (APP2 MPF), Content Credentials (APP11), IPTC (APP13),
// maker blocks and comments. All of these can hold the place.
const JPEG_SOI = 0xd8;
const JPEG_EOI = 0xd9;
const JPEG_SOS = 0xda;
const JPEG_APP1 = 0xe1;
// Markers with no length/payload (standalone) — RST0-7 and a couple of others.
// These are only ever seen inside/around scan data in practice; listed for
// completeness/robustness of the walker, not because we expect to hit them
// before SOS.
const JPEG_STANDALONE_MARKERS = new Set<number>([
  0x01, // TEM
  ...Array.from({ length: 8 }, (_, i) => 0xd0 + i), // RST0-7
]);

/** The application blocks that change how the pixels look, by marker and opening bytes. */
const KEPT_JPEG_APP_BLOCKS: Readonly<Record<number, string>> = {
  0xe0: "JFIF\0",
  0xe2: "ICC_PROFILE\0", // the colours, for example Display P3
  0xee: "Adobe", // how the colours are stored
};

function keepsJpegSegment(bytes: Uint8Array, marker: number, payload: number, end: number): boolean {
  // SOF0-15 with DHT and DAC, then DQT, DNL, DRI, DHP and EXP.
  if ((marker >= 0xc0 && marker <= 0xcf) || (marker >= 0xdb && marker <= 0xdf)) return true;
  const opening = KEPT_JPEG_APP_BLOCKS[marker];
  return opening !== undefined && payload + opening.length <= end
    && Array.from(opening).every((char, k) => bytes[payload + k] === char.charCodeAt(0));
}

function joinBytes(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** Where the scan data that starts at `from` ends: the next real marker, or the end of the buffer. */
function endOfJpegScan(bytes: Uint8Array, from: number): number {
  for (let p = bytes.indexOf(0xff, from); p !== -1; p = bytes.indexOf(0xff, p + 1)) {
    const next = bytes[p + 1];
    // FF 00 is a data byte, FF FF is padding, and RST0-7 stand inside the scan.
    if (next !== undefined && next !== 0 && next !== 0xff && !(next >= 0xd0 && next <= 0xd7)) return p;
  }
  return bytes.length;
}

/**
 * Rewrite a JPEG byte stream with only its picture: the segments that a decoder
 * needs, the scans, and the blocks in `KEPT_JPEG_APP_BLOCKS`. The stream ends at
 * the first EOI, so a second picture, a depth map or a video that a phone adds
 * after it goes too.
 *
 * Fails closed: throws on a malformed/truncated stream (no valid SOI, a
 * segment whose declared length runs past the buffer, no SOS ever found)
 * rather than returning a partially-parsed or guessed result — callers MUST
 * treat a throw as "reject the upload", never "upload the original bytes".
 */
export function stripJpegMetadata(bytes: Uint8Array): Uint8Array {
  if (!isJpegSignature(bytes)) {
    throw new Error("Not a JPEG byte stream.");
  }
  const kept: Uint8Array[] = [bytes.subarray(0, 2)];
  let i = 2;
  let sawScan = false;

  for (;;) {
    if (i >= bytes.length) {
      // Some producers leave out the EOI after the last scan.
      if (sawScan) return joinBytes(kept);
      throw new Error("Truncated JPEG: no SOS/EOI found.");
    }
    if (bytes[i] !== 0xff) {
      throw new Error(`Malformed JPEG: expected marker at offset ${i}.`);
    }
    // Marker padding: a run of extra 0xFF bytes before the real marker byte is
    // legal: skip them.
    let markerPos = i + 1;
    while (bytes[markerPos] === 0xff) markerPos++;
    const marker = bytes[markerPos];
    if (marker === undefined) {
      if (sawScan) return joinBytes(kept);
      throw new Error("Truncated JPEG: marker byte missing.");
    }

    if (marker === JPEG_EOI) {
      kept.push(Uint8Array.of(0xff, JPEG_EOI));
      return joinBytes(kept);
    }
    // A second start before the end is another picture inside this one.
    if (marker === JPEG_SOI) throw new Error("Malformed JPEG: a second start before the end.");

    if (JPEG_STANDALONE_MARKERS.has(marker)) {
      kept.push(Uint8Array.of(0xff, marker));
      i = markerPos + 1;
      continue;
    }

    const lenPos = markerPos + 1;
    if (lenPos + 1 >= bytes.length) {
      throw new Error("Truncated JPEG: segment length cut off.");
    }
    const segLen = (bytes[lenPos]! << 8) | bytes[lenPos + 1]!;
    if (segLen < 2 || lenPos + segLen > bytes.length) {
      throw new Error("Malformed JPEG: segment length out of range.");
    }
    let end = lenPos + segLen;
    if (marker === JPEG_SOS) {
      // A progressive file has more segments and scans after this one, so the walk goes on.
      sawScan = true;
      end = endOfJpegScan(bytes, end);
    }
    if (marker === JPEG_SOS || keepsJpegSegment(bytes, marker, lenPos + 2, end)) {
      kept.push(Uint8Array.of(0xff), bytes.subarray(markerPos, end));
    }
    i = end;
  }
}

// ── PNG chunk walking ────────────────────────────────────────────────────────
//
// PNG is the 8-byte signature followed by a stream of chunks: 4-byte
// big-endian length (payload only), 4-byte ASCII type, `length` bytes of
// payload, 4-byte CRC. We keep the chunks that make the picture and its colours.
// Every other chunk goes: text and XMP, eXIf, the time, Content Credentials and
// the private chunks of a camera or an editor.
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const KEPT_PNG_CHUNK_TYPES = new Set([
  "IHDR", "PLTE", "IDAT", "IEND", "acTL", "fcTL", "fdAT",
  "tRNS", "bKGD", "hIST", "sBIT", "pHYs",
  "gAMA", "cHRM", "sRGB", "iCCP", "cICP", "mDCV", "cLLI",
]);

function chunkTypeString(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(bytes[offset]!, bytes[offset + 1]!, bytes[offset + 2]!, bytes[offset + 3]!);
}

/**
 * Rewrite a PNG byte stream with only the chunks in `KEPT_PNG_CHUNK_TYPES`, up
 * to its IEND. Fails closed on a malformed/
 * truncated stream (bad signature, a chunk whose length runs past the
 * buffer, no IEND found) — callers must treat a throw as "reject the upload".
 */
export function stripPngMetadata(bytes: Uint8Array): Uint8Array {
  if (!isPngSignature(bytes)) {
    throw new Error("Not a PNG byte stream.");
  }
  const kept: Uint8Array[] = [bytes.subarray(0, PNG_SIGNATURE.length)];
  let i = 8;
  let sawIend = false;

  while (i < bytes.length) {
    if (i + 8 > bytes.length) {
      throw new Error("Truncated PNG: chunk header cut off.");
    }
    const length = (bytes[i]! << 24) | (bytes[i + 1]! << 16) | (bytes[i + 2]! << 8) | bytes[i + 3]!;
    if (length < 0) {
      throw new Error("Malformed PNG: negative chunk length.");
    }
    const type = chunkTypeString(bytes, i + 4);
    const chunkTotal = 4 + 4 + length + 4; // length + type + payload + CRC
    if (i + chunkTotal > bytes.length) {
      throw new Error(`Truncated PNG: ${type} chunk runs past end of buffer.`);
    }

    if (KEPT_PNG_CHUNK_TYPES.has(type)) kept.push(bytes.subarray(i, i + chunkTotal));
    if (type === "IEND") sawIend = true;

    i += chunkTotal;
    if (sawIend) break;
  }

  if (!sawIend) {
    throw new Error("Malformed PNG: no IEND chunk found.");
  }
  return joinBytes(kept);
}

// ── WebP chunk walking ───────────────────────────────────────────────────────
//
// WebP is a RIFF container. We keep the chunks that make the picture and its
// colours. EXIF, XMP and every chunk we do not know go. The VP8X header says
// whether EXIF and XMP are present, so those two flags are cleared.
const KEPT_WEBP_CHUNK_TYPES = new Set(["VP8 ", "VP8L", "VP8X", "ALPH", "ANIM", "ANMF", "ICCP"]);
const WEBP_VP8X_EXIF_FLAG = 0x08;
const WEBP_VP8X_XMP_FLAG = 0x04;

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset]! | (bytes[offset + 1]! << 8) | (bytes[offset + 2]! << 16) | (bytes[offset + 3]! << 24)) >>> 0;
}

function writeUint32LE(value: number): number[] {
  return [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff];
}

/**
 * Rewrite a WebP byte stream with only the chunks in `KEPT_WEBP_CHUNK_TYPES`.
 * Bytes after the container go too. Fails
 * closed on a malformed/truncated RIFF container.
 */
export function stripWebpMetadata(bytes: Uint8Array): Uint8Array {
  if (!isWebpSignature(bytes)) {
    throw new Error("Not a WebP byte stream.");
  }
  if (bytes.length < 12) {
    throw new Error("Truncated WebP: header cut off.");
  }
  const riffSize = readUint32LE(bytes, 4);
  const declaredEnd = 8 + riffSize;
  if (declaredEnd > bytes.length) {
    throw new Error("Malformed WebP: RIFF size runs past end of buffer.");
  }

  const kept: Uint8Array[] = [];
  let i = 12; // past "RIFF" + size + "WEBP"
  while (i < declaredEnd) {
    if (i + 8 > declaredEnd) {
      throw new Error("Truncated WebP: chunk header cut off.");
    }
    const type = chunkTypeString(bytes, i);
    const size = readUint32LE(bytes, i + 4);
    const padded = size + (size % 2); // chunks are padded to even length
    const total = 8 + padded;
    if (i + total > declaredEnd) {
      throw new Error(`Truncated WebP: ${type} chunk runs past end of buffer.`);
    }
    if (KEPT_WEBP_CHUNK_TYPES.has(type)) {
      const chunk = bytes.slice(i, i + total);
      if (type === "VP8X" && size > 0) chunk[8]! &= ~(WEBP_VP8X_EXIF_FLAG | WEBP_VP8X_XMP_FLAG);
      kept.push(chunk);
    }
    i += total;
  }

  const bodyLength = kept.reduce((sum, chunk) => sum + chunk.length, 0);
  const head = bytes.slice(0, 12);
  head.set(writeUint32LE(4 + bodyLength), 4); // "WEBP" + chunks
  return joinBytes([head, ...kept]);
}

// ── Orientation ──────────────────────────────────────────────────────────────
//
// The strip above drops the EXIF block, and the orientation tag lives in it. A
// phone stores a portrait photo as landscape pixels plus that tag, so the tag
// has to be read from the ORIGINAL bytes and applied after the strip.

/** How to stand decoded pixels upright: turn clockwise, then mirror left to right. */
export type UprightTransform = { readonly angle: 0 | 90 | 180 | 270; readonly flop: boolean };

const UPRIGHT: UprightTransform = { angle: 0, flop: false };

const UPRIGHT_BY_ORIENTATION: Readonly<Record<number, UprightTransform>> = {
  1: UPRIGHT,
  2: { angle: 0, flop: true },
  3: { angle: 180, flop: false },
  4: { angle: 180, flop: true },
  5: { angle: 270, flop: true },
  6: { angle: 90, flop: false },
  7: { angle: 90, flop: true },
  8: { angle: 270, flop: false },
};

const EXIF_HEADER = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00]; // "Exif\0\0"
const TIFF_ORIENTATION_TAG = 0x0112;
const TIFF_SHORT = 3;

function startsWithExifHeader(bytes: Uint8Array, offset: number): boolean {
  return EXIF_HEADER.every((byte, k) => bytes[offset + k] === byte);
}

function jpegExif(bytes: Uint8Array): Uint8Array | null {
  let i = 2;
  while (i + 4 <= bytes.length && bytes[i] === 0xff) {
    const marker = bytes[i + 1]!;
    if (marker === 0xff) {
      i++;
      continue;
    }
    if (marker === JPEG_SOS || marker === JPEG_EOI) return null;
    if (JPEG_STANDALONE_MARKERS.has(marker)) {
      i += 2;
      continue;
    }
    const end = i + 2 + ((bytes[i + 2]! << 8) | bytes[i + 3]!);
    if (marker === JPEG_APP1 && startsWithExifHeader(bytes, i + 4)) {
      return bytes.subarray(i + 4 + EXIF_HEADER.length, end);
    }
    i = end;
  }
  return null;
}

function pngExif(bytes: Uint8Array): Uint8Array | null {
  let i = 8;
  while (i + 8 <= bytes.length) {
    const length = ((bytes[i]! << 24) | (bytes[i + 1]! << 16) | (bytes[i + 2]! << 8) | bytes[i + 3]!) >>> 0;
    const type = chunkTypeString(bytes, i + 4);
    if (type === "eXIf") return bytes.subarray(i + 8, i + 8 + length);
    if (type === "IEND") return null;
    i += 12 + length;
  }
  return null;
}

function webpExif(bytes: Uint8Array): Uint8Array | null {
  let i = 12;
  while (i + 8 <= bytes.length) {
    const size = readUint32LE(bytes, i + 4);
    if (chunkTypeString(bytes, i) === "EXIF") {
      const start = startsWithExifHeader(bytes, i + 8) ? i + 8 + EXIF_HEADER.length : i + 8;
      return bytes.subarray(start, i + 8 + size);
    }
    i += 8 + size + (size % 2);
  }
  return null;
}

function tiffOrientation(tiff: Uint8Array): number | null {
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  try {
    const order = view.getUint16(0);
    if (order !== 0x4949 && order !== 0x4d4d) return null;
    const little = order === 0x4949;
    if (view.getUint16(2, little) !== 42) return null;
    const ifd = view.getUint32(4, little);
    const entries = view.getUint16(ifd, little);
    for (let k = 0; k < entries; k++) {
      const entry = ifd + 2 + k * 12;
      if (view.getUint16(entry, little) !== TIFF_ORIENTATION_TAG) continue;
      return view.getUint16(entry + 2, little) === TIFF_SHORT ? view.getUint16(entry + 8, little) : null;
    }
    return null;
  } catch {
    // A truncated EXIF block reads out of range. Orientation is cosmetic, so
    // the photo is kept as decoded rather than refused.
    return null;
  }
}

/**
 * Read the EXIF orientation that `stripImageMetadata` would drop, as the turn
 * that stands the decoded pixels upright. A missing, invalid or unsupported
 * tag leaves the decoded pixels unchanged.
 */
export function readUprightTransform(bytes: Uint8Array, kind: ImageKind): UprightTransform {
  return UPRIGHT_BY_ORIENTATION[readOrientation(bytes, kind)] ?? UPRIGHT;
}

function readOrientation(bytes: Uint8Array, kind: ImageKind): number {
  const exif = kind === "jpeg" ? jpegExif(bytes) : kind === "png" ? pngExif(bytes) : webpExif(bytes);
  const orientation = exif ? tiffOrientation(exif) : null;
  return orientation !== null && UPRIGHT_BY_ORIENTATION[orientation] ? orientation : 1;
}

/** An EXIF segment that says one thing: how the photo is turned. */
function orientationSegment(orientation: number): number[] {
  const tiff = [
    0x4d, 0x4d, 0, 42, 0, 0, 0, 8, // big-endian, first directory at 8
    0, 1, // one entry
    TIFF_ORIENTATION_TAG >> 8, TIFF_ORIENTATION_TAG & 0xff, 0, TIFF_SHORT, 0, 0, 0, 1, 0, orientation, 0, 0,
    0, 0, 0, 0, // no next directory
  ];
  return [0xff, JPEG_APP1, 0, 2 + EXIF_HEADER.length + tiff.length, ...EXIF_HEADER, ...tiff];
}

/**
 * The strip for a photo that is still on the phone: the same metadata goes, and
 * a turned JPEG keeps its turn, because the server has yet to read it. A turned
 * PNG or WebP throws, so the caller redraws it.
 */
export function stripMetadataKeepingTurn(bytes: Uint8Array, kind: ImageKind): Uint8Array {
  const stripped = stripImageMetadata(bytes, kind);
  const orientation = readOrientation(bytes, kind);
  if (orientation === 1) return stripped;
  if (kind !== "jpeg") throw new Error(`A ${kind} cannot keep its turn without a redraw.`);
  const segment = orientationSegment(orientation);
  const out = new Uint8Array(stripped.length + segment.length);
  out.set(stripped.subarray(0, 2));
  out.set(segment, 2);
  out.set(stripped.subarray(2), 2 + segment.length);
  return out;
}

/**
 * The one orchestration point: strip privacy-sensitive metadata from an image
 * whose kind has ALREADY been confirmed by magicBytesOk/detectImageKind.
 * Fail-closed by construction — every per-format stripper throws rather than
 * returning a guessed/partial result, and this function does not swallow
 * those throws; callers must treat a throw as "reject the upload," never
 * "upload the original (unstripped) bytes."
 */
export function stripImageMetadata(bytes: Uint8Array, kind: ImageKind): Uint8Array {
  switch (kind) {
    case "jpeg":
      return stripJpegMetadata(bytes);
    case "png":
      return stripPngMetadata(bytes);
    case "webp":
      return stripWebpMetadata(bytes);
  }
}
