/**
 * SCT3 — multi-layer pixel-art tag format encoder/decoder.
 *
 * This file is the SINGLE SOURCE OF TRUTH for the SCT3 wire format. The
 * firmware C++ parser (firmware/main/stackchan/rfid/tag_format.h +
 * tag_parser.cpp) must match byte-for-byte. The roundtrip test in
 * __tests__/sct3_roundtrip.test.ts pins the exact bytes.
 *
 * Binary layout:
 *
 *   ── Container header (8 bytes, NEVER compressed) ──
 *     [0-3] magic  'S' 'C' 'T' '3'  (0x53 0x43 0x54 0x33)
 *     [4]   flags        bit0 = body is deflate-compressed
 *     [5]   layer_count  1-3
 *     [6]   canvas_w     logical canvas width  (1-64,  default 64)
 *     [7]   canvas_h     logical canvas height (1-48,  default 48)
 *
 *   ── Body (deflate-compressed as one stream when flags.bit0 set) ──
 *     pal_len : 1 byte   number of opaque palette colors (0-15)
 *     palette : pal_len × 3 bytes (R,G,B)   index 0 = transparent (NOT stored)
 *     for each of layer_count layers (in back-to-front z-order):
 *       [0] origin_x   trimmed bbox top-left X in canvas coords (0-63)
 *       [1] origin_y   trimmed bbox top-left Y in canvas coords (0-47)
 *       [2] w          bbox width  (1-64)
 *       [3] h          bbox height (1-48)
 *       [4] move       single travel preset: 0=none 1=feedL 2=feedR 3=feedU 4=feedD
 *       [5] fxflags    composable effects — low nibble = enable, high nibble = random:
 *                        bit0 blink  bit1 shake  bit2 rotate  bit3 scale(pulse)
 *                        bit4 blinkRnd bit5 shakeRnd bit6 rotateRnd bit7 scaleRnd
 *       [6] speed      effect speed (0-255, 128 = 1.0×)
 *       pixels : 4bpp MSB-first, ceil(w*h/2) bytes; high nibble = first pixel.
 *                value 0 = transparent, 1..pal_len = palette color.
 *
 * The firmware renders 1 logical pixel = 5 screen pixels (canvas 64×48 → 320×240),
 * placing each layer at (origin_x*5, origin_y*5) from the top-left of the screen.
 */

import * as pako from "pako";

// ─── constants ──────────────────────────────────────────────────────────────

export const SCT3_MAGIC = [0x53, 0x43, 0x54, 0x33] as const; // 'S','C','T','3'
export const SCT3_HEADER_SIZE = 8;
export const SCT3_LAYER_SUBHEADER_SIZE = 7;
export const SCT3_COMPRESSION_FLAG = 0x01;

export const CANVAS_W = 64;
export const CANVAS_H = 48;
export const SCREEN_SCALE = 5; // logical px → screen px
export const MAX_LAYERS = 3;
export const MAX_PALETTE = 15; // opaque colors (index 1..15); index 0 = transparent

/**
 * Single travel preset (the `move` byte). Mutually exclusive — a layer can only
 * move one direction at a time. Must match firmware overlay::Move.
 */
export const enum Move {
  None  = 0,
  FeedL = 1,
  FeedR = 2,
  FeedU = 3,
  FeedD = 4,
}

export const MOVE_NAMES: Record<number, string> = {
  [Move.None]:  "なし",
  [Move.FeedL]: "← 流れる",
  [Move.FeedR]: "→ 流れる",
  [Move.FeedU]: "↑ 流れる",
  [Move.FeedD]: "↓ 流れる",
};

export const MOVE_ORDER = [Move.None, Move.FeedL, Move.FeedR, Move.FeedU, Move.FeedD];

/**
 * Composable effect flags (the `fxflags` byte). The low nibble enables an
 * effect; the matching high-nibble bit makes it random instead of periodic.
 * Effects each drive a different display property, so any combination composes.
 * Must match firmware overlay kFx* / kFxRandomShift.
 */
export const FxFlag = {
  Blink:  1 << 0,
  Shake:  1 << 1,
  Rotate: 1 << 2,
  Scale:  1 << 3,
} as const;

/** Shift from an enable bit to its "random" bit (low nibble → high nibble). */
export const FX_RANDOM_SHIFT = 4;

/** Effects in display order, for building the editor UI. */
export const FX_LIST: { bit: number; name: string }[] = [
  { bit: FxFlag.Blink,  name: "点滅" },
  { bit: FxFlag.Shake,  name: "ゆれ" },
  { bit: FxFlag.Rotate, name: "回転" },
  { bit: FxFlag.Scale,  name: "拡縮" },
];

/** Human-readable one-line summary of a layer's move + effect flags. */
export function fxSummary(move: number, fxFlags: number): string {
  const parts: string[] = [];
  if (move !== Move.None) parts.push(MOVE_NAMES[move] ?? "");
  for (const { bit, name } of FX_LIST) {
    if (fxFlags & bit) parts.push((fxFlags & (bit << FX_RANDOM_SHIFT)) ? `${name}*` : name);
  }
  return parts.length ? parts.join(" + ") : "なし";
}

/** NTAG user-data capacities (bytes). */
export const TAG_CAPACITY = {
  NTAG213: 144,
  NTAG215: 504,
  NTAG216: 888,
} as const;

export interface Color {
  r: number;
  g: number;
  b: number;
}

/** One source layer: full-canvas indexed pixels + movement + effects. */
export interface Sct3Layer {
  /** canvasW*canvasH indices: 0 = transparent, 1..pal_len = palette color. */
  indexed: Uint8Array;
  move: number;    // Move (single travel preset)
  fxFlags: number; // FxFlag bits (enable low nibble + random high nibble)
  speed: number;   // 0-255
}

export interface Sct3Input {
  canvasW?: number;          // default 64
  canvasH?: number;          // default 48
  palette: Color[];          // opaque colors, index 1..N (≤15)
  layers: Sct3Layer[];       // up to 3, back-to-front
  compress?: boolean;        // default true
}

export interface Sct3LayerInfo {
  originX: number;
  originY: number;
  w: number;
  h: number;
  move: number;
  fxFlags: number;
  speed: number;
  pixelBytes: number;
}

export interface Sct3EncodeResult {
  binary: Uint8Array;       // ready to write to a tag
  bytes: number;            // binary.length
  uncompressedBytes: number;
  compressed: boolean;
  layers: Sct3LayerInfo[];  // non-empty layers actually written
  paletteLen: number;
}

// ─── helpers ─────────────────────────────────────────────────────────────────

/** 4bpp byte size for w×h pixels. */
export function packedPixelBytes(w: number, h: number): number {
  return Math.ceil((w * h) / 2);
}

/**
 * Compute the non-transparent bounding box of a full-canvas indexed buffer.
 * Returns null if the layer is fully transparent.
 */
export function trimBounds(
  indexed: Uint8Array,
  canvasW: number,
  canvasH: number
): { x: number; y: number; w: number; h: number } | null {
  let minX = canvasW, minY = canvasH, maxX = -1, maxY = -1;
  for (let y = 0; y < canvasH; y++) {
    for (let x = 0; x < canvasW; x++) {
      if (indexed[y * canvasW + x] !== 0) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null; // empty
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

/** Pack a w×h indexed region (extracted from the full canvas) into 4bpp MSB-first. */
function packLayer(
  indexed: Uint8Array,
  canvasW: number,
  bx: number,
  by: number,
  w: number,
  h: number
): Uint8Array {
  const out = new Uint8Array(packedPixelBytes(w, h));
  let i = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = indexed[(by + y) * canvasW + (bx + x)] & 0x0f;
      out[i >> 1] |= i & 1 ? v : v << 4; // high nibble first
      i++;
    }
  }
  return out;
}

// ─── encode ──────────────────────────────────────────────────────────────────

export function encodeSct3(input: Sct3Input): Sct3EncodeResult {
  const canvasW = input.canvasW ?? CANVAS_W;
  const canvasH = input.canvasH ?? CANVAS_H;
  const palette = input.palette.slice(0, MAX_PALETTE);
  const compress = input.compress ?? true;

  // 1. Trim each layer; drop fully-transparent ones.
  const written: { info: Sct3LayerInfo; pixels: Uint8Array }[] = [];
  for (const layer of input.layers) {
    const b = trimBounds(layer.indexed, canvasW, canvasH);
    if (!b) continue;
    const pixels = packLayer(layer.indexed, canvasW, b.x, b.y, b.w, b.h);
    written.push({
      info: {
        originX: b.x, originY: b.y, w: b.w, h: b.h,
        move: layer.move & 0xff, fxFlags: layer.fxFlags & 0xff, speed: layer.speed & 0xff,
        pixelBytes: pixels.length,
      },
      pixels,
    });
  }

  // 2. Build the (uncompressed) body: palette + layers.
  const bodyParts: number[] = [];
  bodyParts.push(palette.length & 0xff);
  for (const c of palette) {
    bodyParts.push(c.r & 0xff, c.g & 0xff, c.b & 0xff);
  }
  for (const { info, pixels } of written) {
    bodyParts.push(info.originX, info.originY, info.w, info.h, info.move, info.fxFlags, info.speed);
    for (const p of pixels) bodyParts.push(p);
  }
  const body = Uint8Array.from(bodyParts);

  // 3. Optionally deflate the body.
  let finalBody = body;
  let compressed = false;
  if (compress && body.length >= 32) {
    const def = pako.deflate(body, { level: 9 });
    if (def.length < body.length) {
      finalBody = def;
      compressed = true;
    }
  }

  // 4. Assemble container.
  const binary = new Uint8Array(SCT3_HEADER_SIZE + finalBody.length);
  binary.set(SCT3_MAGIC, 0);
  binary[4] = compressed ? SCT3_COMPRESSION_FLAG : 0;
  binary[5] = written.length & 0xff;
  binary[6] = canvasW & 0xff;
  binary[7] = canvasH & 0xff;
  binary.set(finalBody, SCT3_HEADER_SIZE);

  return {
    binary,
    bytes: binary.length,
    uncompressedBytes: SCT3_HEADER_SIZE + body.length,
    compressed,
    layers: written.map(w => w.info),
    paletteLen: palette.length,
  };
}

/**
 * Total bytes a given encode result will occupy on a tag, including the NDEF
 * external-type wrapper overhead if `withNdef` is true. Use to drive the UI
 * fit indicator against TAG_CAPACITY.
 */
export function tagBytes(result: Sct3EncodeResult, ndefOverhead = 0): number {
  return result.bytes + ndefOverhead;
}

/** Split a binary into 4-byte NTAG pages (page 4+ on the tag). */
export function toNtag215Pages(binary: Uint8Array): Uint8Array[] {
  const pages: Uint8Array[] = [];
  for (let off = 0; off < binary.length; off += 4) {
    const page = new Uint8Array(4);
    page.set(binary.subarray(off, Math.min(off + 4, binary.length)));
    pages.push(page);
  }
  return pages;
}

// ─── decode (mirrors the firmware parser; used by tests & previews) ───────────

export interface Sct3DecodedLayer extends Sct3LayerInfo {
  /** w*h indices, 0 = transparent, 1..pal_len = palette color. */
  indexed: Uint8Array;
}

export interface Sct3Decoded {
  canvasW: number;
  canvasH: number;
  palette: Color[];     // index 0 = transparent placeholder, 1..N = colors
  layers: Sct3DecodedLayer[];
}

export function decodeSct3(binary: Uint8Array): Sct3Decoded {
  if (binary.length < SCT3_HEADER_SIZE) throw new Error("SCT3: too short");
  for (let i = 0; i < 4; i++) {
    if (binary[i] !== SCT3_MAGIC[i]) throw new Error("SCT3: bad magic");
  }
  const flags = binary[4];
  const layerCount = binary[5];
  const canvasW = binary[6];
  const canvasH = binary[7];

  let body = binary.subarray(SCT3_HEADER_SIZE);
  if (flags & SCT3_COMPRESSION_FLAG) {
    body = pako.inflate(body);
  }

  let off = 0;
  const palLen = body[off++];
  const palette: Color[] = [{ r: 0, g: 0, b: 0 }]; // index 0 = transparent
  for (let i = 0; i < palLen; i++) {
    palette.push({ r: body[off], g: body[off + 1], b: body[off + 2] });
    off += 3;
  }

  const layers: Sct3DecodedLayer[] = [];
  for (let l = 0; l < layerCount; l++) {
    const originX = body[off++];
    const originY = body[off++];
    const w = body[off++];
    const h = body[off++];
    const move = body[off++];
    const fxFlags = body[off++];
    const speed = body[off++];
    const nBytes = packedPixelBytes(w, h);
    const packed = body.subarray(off, off + nBytes);
    off += nBytes;

    const indexed = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const byte = packed[i >> 1];
      indexed[i] = (i & 1 ? byte & 0x0f : byte >> 4) & 0x0f;
    }
    layers.push({ originX, originY, w, h, move, fxFlags, speed, pixelBytes: nBytes, indexed });
  }

  return { canvasW, canvasH, palette, layers };
}
