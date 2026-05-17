/**
 * Image utility functions.
 * Pure TypeScript – no native deps.
 */

/**
 * Nearest-neighbor resize of an RGBA Uint8Array.
 * (Simple and fast for the small sizes we deal with, ≤64px)
 */
export function resizeRgba(
  src: Uint8Array,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number
): Uint8Array {
  const dst = new Uint8Array(dstW * dstH * 4);
  for (let dy = 0; dy < dstH; dy++) {
    for (let dx = 0; dx < dstW; dx++) {
      const sx = Math.min(Math.floor(dx * srcW / dstW), srcW - 1);
      const sy = Math.min(Math.floor(dy * srcH / dstH), srcH - 1);
      const si = (sy * srcW + sx) * 4;
      const di = (dy * dstW + dx) * 4;
      dst[di]     = src[si];
      dst[di + 1] = src[si + 1];
      dst[di + 2] = src[si + 2];
      dst[di + 3] = src[si + 3];
    }
  }
  return dst;
}

/**
 * Decode an Expo ImagePicker result into raw RGBA pixels.
 * Expo gives us a URI we can fetch → ArrayBuffer → manual PNG decode
 * via expo-image-picker's `base64` option (if enabled).
 */
export async function uriToRgba(
  uri: string,
  width: number,
  height: number
): Promise<Uint8Array> {
  // Fetch the image as a blob and get raw bytes
  const response = await fetch(uri);
  const arrayBuf = await response.arrayBuffer();

  // If it's a JPEG/PNG, we can't parse it in pure JS without a library.
  // We rely on expo-image-picker returning base64 when requested,
  // then decode PNG header or use a canvas in Expo web.
  //
  // In the React Native context we use expo-image-manipulator to resize
  // and get a base64 JPEG, then decode via the ImageData-like API.
  //
  // TODO: This stub is replaced by the ImagePicker integration in ImportScreen.
  // For now return an opaque 1-pixel stub to satisfy the type.
  throw new Error("uriToRgba: use importImageFromPicker() instead");
}

/** Convert an RGBA index to an hex color string (#RRGGBB) */
export function rgbToHex(r: number, g: number, b: number): string {
  return "#" + [r, g, b].map(v => v.toString(16).padStart(2, "0")).join("");
}

/** Parse a #RRGGBB hex string to {r,g,b} */
export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const n = parseInt(hex.replace("#", ""), 16);
  return { r: (n >> 16) & 0xFF, g: (n >> 8) & 0xFF, b: n & 0xFF };
}
