/**
 * Color quantization: Median Cut + optional k-means refinement.
 * Operates only on opaque pixels (alpha >= ALPHA_THRESH).
 */

import type { Color } from "./types";

export const ALPHA_THRESH = 128;

// Perceptual weighting for color distance
function colorDist(a: Color, b: Color): number {
  const dr = a.r - b.r, dg = a.g - b.g, db = a.b - b.b;
  return dr * dr * 2 + dg * dg * 4 + db * db * 3;
}

export function closestColorIndex(c: Color, palette: Color[]): number {
  let best = 0, bestD = Infinity;
  for (let i = 0; i < palette.length; i++) {
    const d = colorDist(c, palette[i]);
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}

function avg(box: Color[]): Color {
  let r = 0, g = 0, b = 0;
  for (const c of box) { r += c.r; g += c.g; b += c.b; }
  const n = box.length;
  return { r: Math.round(r / n), g: Math.round(g / n), b: Math.round(b / n) };
}

/** Collect opaque pixels from RGBA buffer (sampled for speed) */
export function sampleOpaquePixels(rgba: Uint8Array, maxSamples = 8000): Color[] {
  const total = rgba.length / 4;
  const step = Math.max(1, Math.floor(total / maxSamples));
  const pixels: Color[] = [];
  for (let i = 0; i < total; i += step) {
    const off = i * 4;
    if (rgba[off + 3] < ALPHA_THRESH) continue;
    pixels.push({ r: rgba[off], g: rgba[off + 1], b: rgba[off + 2] });
  }
  return pixels;
}

/**
 * Median Cut quantization.
 * Returns at most `numColors` representative colors.
 */
export function medianCut(pixels: Color[], numColors: number): Color[] {
  if (pixels.length === 0) return [{ r: 255, g: 255, b: 255 }];

  function split(box: Color[]): [Color[], Color[]] {
    const ranges = [0, 1, 2].map(ch => {
      const key = (["r", "g", "b"] as const)[ch];
      let mn = 255, mx = 0;
      for (const c of box) { mn = Math.min(mn, c[key]); mx = Math.max(mx, c[key]); }
      return mx - mn;
    });
    // Perceptual weighting
    const weighted = [ranges[0] * 2, ranges[1] * 4, ranges[2] * 3];
    const ch = weighted.indexOf(Math.max(...weighted));
    const key = (["r", "g", "b"] as const)[ch];
    const sorted = [...box].sort((a, b) => a[key] - b[key]);
    const m = Math.floor(sorted.length / 2);
    return [sorted.slice(0, m), sorted.slice(m)];
  }

  let boxes: Color[][] = [pixels];
  while (boxes.length < numColors) {
    // Pick box with largest weighted spread
    let bi = 0, bestScore = -1;
    for (let i = 0; i < boxes.length; i++) {
      if (boxes[i].length < 2) continue;
      const b = boxes[i];
      const ranges = [0, 1, 2].map(ch => {
        const key = (["r", "g", "b"] as const)[ch];
        let mn = 255, mx = 0;
        for (const c of b) { mn = Math.min(mn, c[key]); mx = Math.max(mx, c[key]); }
        return mx - mn;
      });
      const score = ranges[0] * 2 + ranges[1] * 4 + ranges[2] * 3 + b.length * 0.01;
      if (score > bestScore) { bestScore = score; bi = i; }
    }
    if (boxes[bi].length < 2) break;
    const [a, b] = split(boxes[bi]);
    boxes.splice(bi, 1, a, b);
  }

  return boxes.map(avg);
}

/**
 * K-means refinement of an initial palette.
 * Returns a refined palette of the same length.
 */
export function kmeansRefine(
  pixels: Color[],
  initial: Color[],
  iterations = 8
): Color[] {
  const k = initial.length;
  let centers = initial.map(c => ({ ...c }));

  for (let iter = 0; iter < iterations; iter++) {
    const sums = Array.from({ length: k }, () => ({ r: 0, g: 0, b: 0 }));
    const counts = new Array<number>(k).fill(0);

    for (const px of pixels) {
      const ci = closestColorIndex(px, centers);
      sums[ci].r += px.r; sums[ci].g += px.g; sums[ci].b += px.b;
      counts[ci]++;
    }

    let changed = false;
    for (let i = 0; i < k; i++) {
      if (!counts[i]) continue;
      const n = { r: Math.round(sums[i].r / counts[i]), g: Math.round(sums[i].g / counts[i]), b: Math.round(sums[i].b / counts[i]) };
      if (n.r !== centers[i].r || n.g !== centers[i].g || n.b !== centers[i].b) {
        centers[i] = n;
        changed = true;
      }
    }
    if (!changed) break;
  }
  return centers;
}

/** Sort palette by luminance (dark → bright) */
export function sortByLuminance(palette: Color[]): Color[] {
  return [...palette].sort((a, b) =>
    (a.r * 0.299 + a.g * 0.587 + a.b * 0.114) -
    (b.r * 0.299 + b.g * 0.587 + b.b * 0.114)
  );
}

/**
 * Generate a palette for the given RGBA image.
 * `numColors` should be MAX_COLORS[format] (1, 3, or 15).
 */
export function generatePalette(
  rgba: Uint8Array,
  numColors: number,
  mode: "auto" | "auto_km" | "fixed" = "auto_km"
): Color[] {
  if (mode === "fixed") {
    const fixed16: Color[] = [
      { r: 0, g: 0, b: 0 }, { r: 0, g: 0, b: 170 }, { r: 0, g: 170, b: 0 },
      { r: 0, g: 170, b: 170 }, { r: 170, g: 0, b: 0 }, { r: 170, g: 0, b: 170 },
      { r: 170, g: 85, b: 0 }, { r: 170, g: 170, b: 170 }, { r: 85, g: 85, b: 85 },
      { r: 85, g: 85, b: 255 }, { r: 85, g: 255, b: 85 }, { r: 85, g: 255, b: 255 },
      { r: 255, g: 85, b: 85 }, { r: 255, g: 85, b: 255 }, { r: 255, g: 255, b: 85 },
      { r: 255, g: 255, b: 255 },
    ];
    return sortByLuminance(fixed16.slice(0, numColors));
  }

  const pixels = sampleOpaquePixels(rgba);
  if (pixels.length === 0) return [{ r: 255, g: 255, b: 255 }];

  let palette = medianCut(pixels, numColors);
  if (mode === "auto_km") palette = kmeansRefine(pixels, palette);
  palette = sortByLuminance(palette);

  // Pad or trim to exactly numColors
  while (palette.length < numColors) palette.push(palette[palette.length - 1] ?? { r: 0, g: 0, b: 0 });
  return palette.slice(0, numColors);
}
