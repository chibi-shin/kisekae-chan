/**
 * Dithering algorithms.
 * All functions accept RGBA pixel data and a palette,
 * and return an indexed pixel array where:
 *   0  = transparent (alpha < ALPHA_THRESH)
 *   1-N = palette index + 1 (so 0 is reserved for transparent)
 */

import { Color, DitherMode } from "./types";
import { ALPHA_THRESH, closestColorIndex } from "./quantize";

const TRANSPARENT = 0; // index 0 is always transparent

/** Clamp a value to [0, 255] */
function clamp(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

// Bayer ordered dither matrices
const BAYER2: number[][] = [[0, 2], [3, 1]];
const BAYER4: number[][] = [
  [0, 8, 2, 10], [12, 4, 14, 6],
  [3, 11, 1, 9], [15, 7, 13, 5],
];
const BAYER8: number[][] = (() => {
  const b = Array.from({ length: 8 }, () => Array(8).fill(0));
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++)
      b[y][x] = BAYER4[y % 4][x % 4] * 4 + [0, 2, 3, 1][(y < 4 ? 0 : 2) + (x < 4 ? 0 : 1)];
  return b;
})();

/**
 * Map a palette index (0-based closestColorIndex) to the on-tag index.
 * closestColorIndex returns 0..palLen-1 → we add 1 because index 0 is reserved for transparent.
 */
function palToTagIdx(paletteIdx: number): number {
  return paletteIdx + 1;
}

/** No dithering */
export function ditherNone(
  rgba: Uint8Array,
  w: number,
  h: number,
  palette: Color[]
): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const off = i * 4;
    if (rgba[off + 3] < ALPHA_THRESH) { out[i] = TRANSPARENT; continue; }
    out[i] = palToTagIdx(closestColorIndex({ r: rgba[off], g: rgba[off + 1], b: rgba[off + 2] }, palette));
  }
  return out;
}

/** Ordered (Bayer) dithering */
export function ditherBayer(
  rgba: Uint8Array,
  w: number,
  h: number,
  palette: Color[],
  matrix: number[][]
): Uint8Array {
  const n = matrix.length;
  const maxVal = n * n;
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const off = (y * w + x) * 4;
      if (rgba[off + 3] < ALPHA_THRESH) { out[y * w + x] = TRANSPARENT; continue; }
      const t = (matrix[y % n][x % n] / maxVal - 0.5) * 64;
      out[y * w + x] = palToTagIdx(closestColorIndex(
        { r: clamp(rgba[off] + t), g: clamp(rgba[off + 1] + t), b: clamp(rgba[off + 2] + t) },
        palette
      ));
    }
  }
  return out;
}

/** Floyd-Steinberg error diffusion dithering */
export function ditherFloydSteinberg(
  rgba: Uint8Array,
  w: number,
  h: number,
  palette: Color[]
): Uint8Array {
  // Working buffer (float RGBA)
  const buf = new Float32Array(w * h * 4);
  for (let i = 0; i < buf.length; i++) buf[i] = rgba[i];

  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const off = i * 4;
      if (buf[off + 3] < ALPHA_THRESH) { out[i] = TRANSPARENT; continue; }
      const r = clamp(buf[off]), g = clamp(buf[off + 1]), b = clamp(buf[off + 2]);
      const ci = closestColorIndex({ r, g, b }, palette);
      out[i] = palToTagIdx(ci);

      // Distribute error
      const er = r - palette[ci].r;
      const eg = g - palette[ci].g;
      const eb = b - palette[ci].b;
      for (const [dx, dy, f] of [[1, 0, 7 / 16], [-1, 1, 3 / 16], [0, 1, 5 / 16], [1, 1, 1 / 16]] as [number, number, number][]) {
        const nx = x + dx, ny = y + dy;
        if (nx >= 0 && nx < w && ny < h) {
          const noff = (ny * w + nx) * 4;
          if (buf[noff + 3] >= ALPHA_THRESH) {
            buf[noff] += er * f;
            buf[noff + 1] += eg * f;
            buf[noff + 2] += eb * f;
          }
        }
      }
    }
  }
  return out;
}

/** Apply the selected dither mode and return indexed pixels */
export function applyDither(
  rgba: Uint8Array,
  w: number,
  h: number,
  palette: Color[],
  mode: DitherMode
): Uint8Array {
  switch (mode) {
    case "none":   return ditherNone(rgba, w, h, palette);
    case "bayer2": return ditherBayer(rgba, w, h, palette, BAYER2);
    case "bayer4": return ditherBayer(rgba, w, h, palette, BAYER4);
    case "bayer8": return ditherBayer(rgba, w, h, palette, BAYER8);
    case "floyd":  return ditherFloydSteinberg(rgba, w, h, palette);
  }
}
