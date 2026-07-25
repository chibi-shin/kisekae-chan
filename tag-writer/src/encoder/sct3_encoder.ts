/*
 * SPDX-FileCopyrightText: 2026 chibi-shin
 * SPDX-License-Identifier: MIT
 */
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
 *     text (only when flags.bit1 set), AFTER the last layer:
 *       text_len : 1 byte   UTF-8 byte count (0-255)
 *       text     : text_len bytes
 *     led (only when flags.bit2 set), AFTER the text field:
 *       led_len  : 1 byte   payload byte count (currently 4; readers skip extras)
 *       pattern  : 1 byte   0=twinkle 1=alternate(遮断機) 2=blink 3=static 4=breath 5=off
 *       speed    : 1 byte   0-255, 128 = 1.0× (same convention as layer speed)
 *       color_l  : 1 byte   left strip:  0=auto, 1..15=palette index, 0xFF=off
 *       color_r  : 1 byte   right strip: 0=auto, 1..15=palette index, 0xFF=off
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
export const SCT3_TEXT_FLAG = 0x02; // bit1: body has a trailing UTF-8 text field
export const SCT3_LED_FLAG = 0x04; // bit2: body has a trailing LED-effect block

/** Hard format ceiling for the text field (1-byte length prefix). */
export const SCT3_MAX_TEXT_BYTES = 255;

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

/**
 * Neon-LED patterns (the LED block's `pattern` byte). Drives the 6+6 RGB LEDs
 * on the robot body while the tag is held. Must match firmware
 * stackchan::rfid::LedPattern / NeonPatternModifier.
 */
export const enum LedPattern {
  Twinkle   = 0, // random palette sparkle (default when the block is absent)
  Alternate = 1, // left/right alternate blink — railroad-crossing style
  Blink     = 2, // both sides blink together
  Static    = 3, // hold one color per side
  Breath    = 4, // slow fade in/out
  Off       = 5, // LEDs stay dark
}

export const LED_PATTERN_LIST: { id: number; name: string }[] = [
  { id: LedPattern.Twinkle,   name: "きらめき" },
  { id: LedPattern.Alternate, name: "交互点滅" },
  { id: LedPattern.Blink,     name: "同時点滅" },
  { id: LedPattern.Static,    name: "点灯" },
  { id: LedPattern.Breath,    name: "ゆっくり明滅" },
  { id: LedPattern.Off,       name: "消灯" },
];

/** LED block color-byte specials (values 1..15 are palette indices). */
export const LED_COLOR_AUTO = 0x00; // firmware picks from the palette
export const LED_COLOR_OFF = 0xff;  // that side stays dark

/** Byte length of the LED block payload we write (after the length prefix). */
export const SCT3_LED_PAYLOAD_BYTES = 4;

/** LED-effect settings carried by the tag (absent → firmware default twinkle). */
export interface Sct3LedEffect {
  pattern: number; // LedPattern
  speed: number;   // 0-255, 128 = 1.0×
  colorL: number;  // LED_COLOR_AUTO | palette index 1..15 | LED_COLOR_OFF
  colorR: number;
}

export const DEFAULT_LED_EFFECT: Sct3LedEffect = {
  pattern: LedPattern.Twinkle,
  speed: 128,
  colorL: LED_COLOR_AUTO,
  colorR: LED_COLOR_AUTO,
};

/** True when the settings equal the firmware's no-block default behavior. */
export function isDefaultLedEffect(led: Sct3LedEffect): boolean {
  return (
    led.pattern === DEFAULT_LED_EFFECT.pattern &&
    led.speed === DEFAULT_LED_EFFECT.speed &&
    led.colorL === DEFAULT_LED_EFFECT.colorL &&
    led.colorR === DEFAULT_LED_EFFECT.colorR
  );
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
  text?: string;             // optional UTF-8 message (≤255 bytes), fed to the AI
  led?: Sct3LedEffect;       // optional LED effect (omitted when default twinkle)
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
  textBytes: number;        // UTF-8 byte count of the embedded text (0 if none)
  hasLed: boolean;          // true when an LED-effect block was written
}

// ─── helpers ─────────────────────────────────────────────────────────────────

/** 4bpp byte size for w×h pixels. */
export function packedPixelBytes(w: number, h: number): number {
  return Math.ceil((w * h) / 2);
}

/** Encode a string to UTF-8 bytes (TextEncoder when available, manual fallback). */
export function utf8Encode(s: string): Uint8Array {
  if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(s);
  const out: number[] = [];
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i);
    if (c < 0x80) {
      out.push(c);
    } else if (c < 0x800) {
      out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    } else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const cp = 0x10000 + ((c - 0xd800) << 10) + (s.charCodeAt(++i) - 0xdc00);
      out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    } else {
      out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    }
  }
  return Uint8Array.from(out);
}

/** Decode UTF-8 bytes to a string (TextDecoder when available, manual fallback). */
export function utf8Decode(bytes: Uint8Array): string {
  if (typeof TextDecoder !== "undefined") return new TextDecoder().decode(bytes);
  let s = "";
  for (let i = 0; i < bytes.length; ) {
    const b = bytes[i++];
    if (b < 0x80) {
      s += String.fromCharCode(b);
    } else if (b < 0xe0) {
      s += String.fromCharCode(((b & 0x1f) << 6) | (bytes[i++] & 0x3f));
    } else if (b < 0xf0) {
      s += String.fromCharCode(((b & 0x0f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f));
    } else {
      const cp = ((b & 0x07) << 18) | ((bytes[i++] & 0x3f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f);
      const u = cp - 0x10000;
      s += String.fromCharCode(0xd800 + (u >> 10), 0xdc00 + (u & 0x3ff));
    }
  }
  return s;
}

/** UTF-8 byte length of a string — for the editor's live capacity counter. */
export function utf8ByteLength(s: string): number {
  return utf8Encode(s).length;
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

  // 2. Build the (uncompressed) body: palette + layers + optional text.
  // Strip trailing whitespace/newlines so a stray return from the editor's
  // multiline field doesn't end up in the tag (and in the AI prompt).
  const trimmedText = (input.text ?? "").replace(/\s+$/u, "");
  const textBytes = trimmedText ? utf8Encode(trimmedText) : new Uint8Array(0);
  if (textBytes.length > SCT3_MAX_TEXT_BYTES) {
    throw new Error(`SCT3: text too long (${textBytes.length} > ${SCT3_MAX_TEXT_BYTES} bytes)`);
  }
  const hasText = textBytes.length > 0;

  const bodyParts: number[] = [];
  bodyParts.push(palette.length & 0xff);
  for (const c of palette) {
    bodyParts.push(c.r & 0xff, c.g & 0xff, c.b & 0xff);
  }
  for (const { info, pixels } of written) {
    bodyParts.push(info.originX, info.originY, info.w, info.h, info.move, info.fxFlags, info.speed);
    for (const p of pixels) bodyParts.push(p);
  }
  if (hasText) {
    bodyParts.push(textBytes.length & 0xff);
    for (const b of textBytes) bodyParts.push(b);
  }
  // Skip the block when it just restates the firmware default (twinkle) — the
  // absent-block behavior is identical and the tag stays smaller.
  const led = input.led && !isDefaultLedEffect(input.led) ? input.led : undefined;
  if (led) {
    bodyParts.push(SCT3_LED_PAYLOAD_BYTES);
    bodyParts.push(led.pattern & 0xff, led.speed & 0xff, led.colorL & 0xff, led.colorR & 0xff);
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
  binary[4] =
    (compressed ? SCT3_COMPRESSION_FLAG : 0) |
    (hasText ? SCT3_TEXT_FLAG : 0) |
    (led ? SCT3_LED_FLAG : 0);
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
    textBytes: textBytes.length,
    hasLed: !!led,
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
  text: string;         // embedded UTF-8 message ("" when absent)
  led?: Sct3LedEffect;  // LED-effect block (undefined when absent)
}

/**
 * Re-expand a decoded (trimmed-bbox) layer back onto a full canvasW×canvasH
 * indexed buffer, placing it at (originX, originY). Inverse of trimBounds +
 * packLayer — used to load a tag back into the editor.
 */
export function expandToCanvas(layer: Sct3DecodedLayer, canvasW: number, canvasH: number): Uint8Array {
  const out = new Uint8Array(canvasW * canvasH);
  for (let y = 0; y < layer.h; y++) {
    for (let x = 0; x < layer.w; x++) {
      const cx = layer.originX + x;
      const cy = layer.originY + y;
      if (cx < 0 || cy < 0 || cx >= canvasW || cy >= canvasH) continue;
      out[cy * canvasW + cx] = layer.indexed[y * layer.w + x];
    }
  }
  return out;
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

  let text = "";
  if (flags & SCT3_TEXT_FLAG) {
    const textLen = body[off++];
    text = utf8Decode(body.subarray(off, off + textLen));
    off += textLen;
  }

  let led: Sct3LedEffect | undefined;
  if (flags & SCT3_LED_FLAG) {
    const ledLen = body[off++];
    if (ledLen >= SCT3_LED_PAYLOAD_BYTES && off + ledLen <= body.length) {
      led = { pattern: body[off], speed: body[off + 1], colorL: body[off + 2], colorR: body[off + 3] };
    }
    off += ledLen; // tolerate longer payloads from future writers
  }

  return { canvasW, canvasH, palette, layers, text, led };
}
