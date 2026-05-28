/**
 * SCTagFormat v1 encoder.
 *
 * Binary layout (matches firmware tag_format.h TagHeader exactly):
 *   Bytes  0- 3: magic 'S','C','T','1'
 *   Byte   4:    width  (1-64)
 *   Byte   5:    height (1-64)
 *   Byte   6:    pixel_format (0=mono, 1=2bpp, 2=4bpp)
 *   Byte   7:    layer (0=front, 1=behind face)
 *   Bytes  8- 9: duration big-endian uint16 (0x0000=present, 0xFFFF=forever, else ms)
 *   Byte  10:    anim_preset (AnimPreset enum, 0-15)
 *   Byte  11:    anim_speed (0-255, 128=1.0×)
 *   Byte  12:    x_offset (signed int8)
 *   Byte  13:    y_offset (signed int8)
 *   Byte  14:    amplitude (0-255)
 *   Byte  15:    scale (0-255, 128=1.0×)
 *
 *   Palette: RGB triples (3 bytes each)
 *     Mono:   0 bytes (white implied)
 *     Index2: 12 bytes (4 entries; entry[3] is padding, never addressed)
 *     Index4: 48 bytes (16 entries; entry[15] is padding)
 *
 *   Pixel data: MSB-first packed
 *     Mono:   1 bpp (pixel 0=transparent, pixel 1=foreground)
 *     Index2: 2 bpp, high-pair-first per byte
 *     Index4: 4 bpp, high-nibble-first per byte
 */

import {
  AnimPreset,
  Color,
  COMPRESSION_FLAG,
  DEFAULT_CONFIG,
  DitherMode,
  EncodeInput,
  EncodeResult,
  LIFETIME_FOREVER,
  MAX_COLORS,
  OverlayConfig,
  PaletteMode,
  PixelFormat,
} from "./types";
import { applyDither } from "./dither";
import { generatePalette } from "./quantize";
import * as pako from "pako";

// ─── constants ────────────────────────────────────────────────────────────────

const MAGIC = [0x53, 0x43, 0x54, 0x31]; // 'S','C','T','1'
const HEADER_SIZE = 16;

/** Palette stream size in bytes for each format */
function paletteStreamSize(fmt: PixelFormat): number {
  return fmt === PixelFormat.Index4 ? 48 : fmt === PixelFormat.Index2 ? 12 : 0;
}

/** Number of entries in the palette stream (including the dummy last entry) */
function paletteStreamEntries(fmt: PixelFormat): number {
  return paletteStreamSize(fmt) / 3;
}

/** Pixel data size in bytes */
function pixelDataSize(w: number, h: number, fmt: PixelFormat): number {
  const total = w * h;
  if (fmt === PixelFormat.Mono)   return Math.ceil(total / 8);
  if (fmt === PixelFormat.Index2) return Math.ceil(total / 4);
  /* Index4 */                    return Math.ceil(total / 2);
}

// ─── pixel packing ────────────────────────────────────────────────────────────

/**
 * Pack an indexed pixel array into MSB-first bytes matching the firmware's
 * getPixelIndex() decoding:
 *
 *   Mono:   byte[i/8]  bit  7-(i%8)
 *   Index2: byte[i/4]  bits 6-(i%4)*2  (high pair first)
 *   Index4: byte[i/2]  nibble (i%2==0 → high, else low)
 */
function packPixels(indexed: Uint8Array, fmt: PixelFormat): Uint8Array {
  const n = indexed.length;
  const bytes = new Uint8Array(pixelDataSize(Math.ceil(n), 1, fmt) * 1);
  // Note: pixelDataSize is for w*h pixels total, so just pass n as w, 1 as h
  const out = new Uint8Array(
    fmt === PixelFormat.Mono   ? Math.ceil(n / 8) :
    fmt === PixelFormat.Index2 ? Math.ceil(n / 4) :
                                 Math.ceil(n / 2)
  );

  for (let i = 0; i < n; i++) {
    const val = indexed[i]; // 0=transparent, 1-N=color
    if (fmt === PixelFormat.Mono) {
      if (val !== 0) out[i >> 3] |= 1 << (7 - (i & 7));
    } else if (fmt === PixelFormat.Index2) {
      out[i >> 2] |= (val & 0x3) << (6 - (i & 3) * 2);
    } else { // Index4
      out[i >> 1] |= (val & 0xF) << ((i & 1) ? 0 : 4);
    }
  }
  return out;
}

// ─── auto format selection ────────────────────────────────────────────────────

/**
 * Choose the smallest PixelFormat that fits the image in NTAG215 (504 bytes).
 * Returns the format and the number of unique non-transparent colors needed.
 */
function autoSelectFormat(
  w: number,
  h: number,
  uniqueOpaqueColors: number
): PixelFormat {
  for (const fmt of [PixelFormat.Mono, PixelFormat.Index2, PixelFormat.Index4]) {
    const fits = uniqueOpaqueColors <= MAX_COLORS[fmt];
    const size = HEADER_SIZE + paletteStreamSize(fmt) + pixelDataSize(w, h, fmt);
    if (fits && size <= 504) return fmt;
  }
  return PixelFormat.Index4; // best effort
}

// ─── main encode function ─────────────────────────────────────────────────────

export function encode(
  input: EncodeInput,
  dither: DitherMode = "floyd",
  paletteMode: PaletteMode = "auto_km"
): EncodeResult {
  const { width: w, height: h, rgba } = input;
  const cfg: OverlayConfig = { ...DEFAULT_CONFIG, ...input.config };

  // 1. Determine format
  const fmt = input.format ??
    autoSelectFormat(w, h, MAX_COLORS[PixelFormat.Index4]);

  const numColors = MAX_COLORS[fmt]; // 1, 3, or 15

  // 2. Generate or use supplied palette
  const palette: Color[] =
    input.format !== undefined && (input as any).palette
      ? (input as any).palette.slice(0, numColors)
      : generatePalette(rgba, numColors, paletteMode);

  // 3. Dither → indexed pixels (0=transparent, 1-N=color)
  const indexed = applyDither(rgba, w, h, palette, dither);

  // 4. Build binary payload
  const palStream = paletteStreamSize(fmt);
  const pixStream = pixelDataSize(w, h, fmt);
  const total = HEADER_SIZE + palStream + pixStream;
  const bin = new Uint8Array(total);

  // — Header —
  bin.set(MAGIC, 0);
  bin[4] = w & 0xFF;
  bin[5] = h & 0xFF;
  bin[6] = fmt;
  bin[7] = cfg.layer;

  // duration: big-endian uint16
  const dur = cfg.lifetimeMs > 0xFFFF ? 0xFFFF : cfg.lifetimeMs;
  bin[8] = (dur >> 8) & 0xFF;
  bin[9] = dur & 0xFF;

  bin[10] = cfg.preset & 0xFF;
  bin[11] = cfg.speed & 0xFF;
  // x, y are signed int8 – stored as two's complement
  bin[12] = cfg.x < 0 ? (256 + cfg.x) : cfg.x;
  bin[13] = cfg.y < 0 ? (256 + cfg.y) : cfg.y;
  bin[14] = cfg.amplitude & 0xFF;
  bin[15] = cfg.scale & 0xFF;

  // — Palette stream —
  if (fmt !== PixelFormat.Mono) {
    // Stream entries are the non-transparent palette entries (palette[0..numColors-1]).
    // The firmware maps stream entry i → img.palette[i+1].
    // We write numColors entries then zero-pad for the dummy last entry.
    // Guard against sparse palettes (e.g. fully-transparent images).
    const entries = paletteStreamEntries(fmt); // 4 or 16
    for (let i = 0; i < entries && i < numColors; i++) {
      if (!palette[i]) continue; // leave as 0x00 0x00 0x00 (already zero-initialized)
      const off = HEADER_SIZE + i * 3;
      bin[off]     = palette[i].r;
      bin[off + 1] = palette[i].g;
      bin[off + 2] = palette[i].b;
    }
    // dummy last entry is already zero-initialized
  }

  // — Pixel data —
  const packed = packPixels(indexed, fmt);
  bin.set(packed, HEADER_SIZE + palStream);

  // — Compression (optional) —
  let finalBin = bin;
  let finalFormat = fmt;
  const paletteAndPixels = bin.slice(HEADER_SIZE);

  // Only compress if uncompressed data is large enough to benefit
  const MIN_COMPRESS_SIZE = 200;
  if (paletteAndPixels.length >= MIN_COMPRESS_SIZE) {
    const compressed = pako.deflate(paletteAndPixels, { level: 9 });

    // Use compression if it saves at least 10 bytes
    if (compressed.length < paletteAndPixels.length - 10) {
      const compressedBin = new Uint8Array(HEADER_SIZE + compressed.length);
      compressedBin.set(bin.slice(0, HEADER_SIZE), 0);
      compressedBin.set(compressed, HEADER_SIZE);
      compressedBin[6] = fmt | COMPRESSION_FLAG;  // Mark as compressed
      finalBin = compressedBin;
      finalFormat = fmt | COMPRESSION_FLAG;
    }
  }

  return {
    binary:       finalBin,
    palette,
    indexedPixels: indexed,
    format:       finalFormat,
    payloadBytes: finalBin.length,
  };
}

/** Utility: split a Uint8Array into 4-byte NTAG215 pages starting at page 4 */
export function toNtag215Pages(binary: Uint8Array): Uint8Array[] {
  const pages: Uint8Array[] = [];
  for (let offset = 0; offset < binary.length; offset += 4) {
    const page = new Uint8Array(4);
    page.set(binary.slice(offset, Math.min(offset + 4, binary.length)));
    pages.push(page);
  }
  return pages;
}

/** Total bytes used on an NTAG215 tag */
export const NTAG215_USER_BYTES = 504;
