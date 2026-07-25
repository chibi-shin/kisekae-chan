/*
 * SPDX-FileCopyrightText: 2026 chibi-shin
 * SPDX-License-Identifier: MIT
 */
/**
 * Minimal RGBA → PNG encoder producing a base64 data URI.
 *
 * Pure-JS (pako for the IDAT zlib stream), so it works identically in the
 * browser (Expo Web preview) and on-device React Native. Used to render the
 * pixel-art canvas / layers as <Image> sources.
 */
import * as pako from "pako";

const CRC_TABLE: number[] = (() => {
  const t: number[] = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function u32(n: number): number[] {
  return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
}

function chunk(type: string, data: Uint8Array): number[] {
  const typeBytes = [type.charCodeAt(0), type.charCodeAt(1), type.charCodeAt(2), type.charCodeAt(3)];
  const body = Uint8Array.from([...typeBytes, ...data]);
  return [...u32(data.length), ...body, ...u32(crc32(body))];
}

function bytesToBase64(bytes: Uint8Array): string {
  // Build the binary string in chunks (per-char concat over ~100s of KB is slow).
  if (typeof btoa === "function") {
    let bin = "";
    const CHUNK = 0x8000;
    for (let i = 0; i < bytes.length; i += CHUNK) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK) as unknown as number[]);
    }
    return btoa(bin);
  }
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  return require("buffer").Buffer.from(bytes).toString("base64");
}

/**
 * Encode an RGBA buffer (w*h*4) to a PNG data URI.
 *
 * `level` is the zlib compression level. For on-screen previews use a low level
 * (1): pixel art has long flat runs, so it still shrinks a lot while staying
 * fast enough to regenerate every frame while drawing. The NFC payload uses its
 * own level-9 path in sct3_encoder.
 */
type ZlibLevel = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
export function rgbaToPngDataUri(rgba: Uint8Array, w: number, h: number, level: ZlibLevel = 1): string {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

  // IHDR: 8-bit, color type 6 (RGBA)
  const ihdr = Uint8Array.from([...u32(w), ...u32(h), 8, 6, 0, 0, 0]);

  // Raw image data: each scanline prefixed with filter byte 0.
  const raw = new Uint8Array(h * (w * 4 + 1));
  for (let y = 0; y < h; y++) {
    const src = y * w * 4;
    const dst = y * (w * 4 + 1);
    raw[dst] = 0; // filter: none
    raw.set(rgba.subarray(src, src + w * 4), dst + 1);
  }
  const idat = pako.deflate(raw, { level });

  const png = Uint8Array.from([
    ...sig,
    ...chunk("IHDR", ihdr),
    ...chunk("IDAT", idat),
    ...chunk("IEND", new Uint8Array(0)),
  ]);

  return "data:image/png;base64," + bytesToBase64(png);
}

/**
 * Render an indexed layer (0 = transparent, 1..N = palette color) to a PNG
 * data URI at 1 pixel per cell. Scale it up with nearest-neighbor at the
 * <Image> level (style width/height + imageRendering: 'pixelated' on web).
 */
export function indexedToPngDataUri(
  indexed: Uint8Array,
  w: number,
  h: number,
  palette: { r: number; g: number; b: number }[], // palette[0] unused (transparent)
  scale = 1 // render each logical pixel as a scale×scale block (crisp 1:1 on native)
): string {
  const W = w * scale;
  const H = h * scale;
  const rgba = new Uint8Array(W * H * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = indexed[y * w + x];
      if (v === 0) continue; // transparent
      const c = palette[v];
      if (!c) continue;
      for (let dy = 0; dy < scale; dy++) {
        let off = ((y * scale + dy) * W + x * scale) * 4;
        for (let dx = 0; dx < scale; dx++) {
          rgba[off] = c.r;
          rgba[off + 1] = c.g;
          rgba[off + 2] = c.b;
          rgba[off + 3] = 255;
          off += 4;
        }
      }
    }
  }
  return rgbaToPngDataUri(rgba, W, H);
}
