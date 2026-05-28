/**
 * SCTagFormat v1 encoder unit tests.
 * These run in Node.js (ts-jest), no React Native deps.
 */

import { encode, toNtag215Pages, NTAG215_USER_BYTES } from "../src/encoder/sctag_encoder";
import { wrapAsNdef, unwrapNdef, NDEF_MAX_PAYLOAD, NDEF_EXTERNAL_TYPE } from "../src/encoder/ndef_wrapper";
import { PixelFormat, AnimPreset, LIFETIME_FOREVER, DEFAULT_CONFIG } from "../src/encoder/types";

// ─── helpers ──────────────────────────────────────────────────────────────────

/** Make a solid RGBA image of given color */
function solidRgba(w: number, h: number, r: number, g: number, b: number, a = 255): Uint8Array {
  const buf = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    buf[i * 4] = r; buf[i * 4 + 1] = g; buf[i * 4 + 2] = b; buf[i * 4 + 3] = a;
  }
  return buf;
}

/** Make a 2-color checker pattern */
function checkerRgba(w: number, h: number): Uint8Array {
  const buf = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const on = (x + y) % 2 === 0;
      buf[i] = on ? 255 : 0; buf[i + 1] = on ? 255 : 0; buf[i + 2] = on ? 255 : 0; buf[i + 3] = 255;
    }
  }
  return buf;
}

/** Decode an Index4 pixel value from a packed byte array */
function getIndex4(pixels: Uint8Array, pos: number): number {
  const byte = pixels[pos >> 1];
  return (pos & 1) ? (byte & 0xF) : (byte >> 4);
}

/** Decode an Index2 pixel value */
function getIndex2(pixels: Uint8Array, pos: number): number {
  return (pixels[pos >> 2] >> (6 - (pos & 3) * 2)) & 0x3;
}

/** Decode a Mono pixel value */
function getMono(pixels: Uint8Array, pos: number): number {
  return (pixels[pos >> 3] >> (7 - (pos & 7))) & 0x1;
}

// ─── header structure tests ──────────────────────────────────────────────────

describe("SCTagFormat v1 – header", () => {
  test("magic bytes", () => {
    const r = encode({ width: 8, height: 8, rgba: solidRgba(8, 8, 255, 0, 0) });
    expect(r.binary[0]).toBe(0x53); // 'S'
    expect(r.binary[1]).toBe(0x43); // 'C'
    expect(r.binary[2]).toBe(0x54); // 'T'
    expect(r.binary[3]).toBe(0x31); // '1'
  });

  test("dimensions in header", () => {
    const r = encode({ width: 24, height: 16, rgba: solidRgba(24, 16, 0, 255, 0) });
    expect(r.binary[4]).toBe(24);
    expect(r.binary[5]).toBe(16);
  });

  test("pixel format byte", () => {
    const r2 = encode({ width: 8, height: 8, rgba: solidRgba(8, 8, 0, 0, 255), format: PixelFormat.Index2 });
    expect(r2.binary[6]).toBe(PixelFormat.Index2);
    const r4 = encode({ width: 8, height: 8, rgba: solidRgba(8, 8, 0, 0, 255), format: PixelFormat.Index4 });
    expect(r4.binary[6]).toBe(PixelFormat.Index4);
  });

  test("default config: layer=0, lifetime=0x0000 (managed), preset=0, speed=128", () => {
    const r = encode({ width: 8, height: 8, rgba: solidRgba(8, 8, 0, 255, 255) });
    expect(r.binary[7]).toBe(0);    // layer
    expect(r.binary[8]).toBe(0x00); // duration high byte
    expect(r.binary[9]).toBe(0x00); // duration low byte (0x0000 = managed, display while tag present)
    expect(r.binary[10]).toBe(AnimPreset.Static); // preset
    expect(r.binary[11]).toBe(128); // speed = 1.0×
  });

  test("signed x/y offsets encoded as two's complement", () => {
    const r = encode({
      width: 8, height: 8, rgba: solidRgba(8, 8, 0, 0, 0),
      config: { ...DEFAULT_CONFIG, x: -10, y: 20 }
    });
    expect(r.binary[12]).toBe(256 - 10); // -10 two's complement = 246
    expect(r.binary[13]).toBe(20);
  });

  test("big-endian duration", () => {
    const r = encode({
      width: 8, height: 8, rgba: solidRgba(8, 8, 100, 100, 100),
      config: { ...DEFAULT_CONFIG, lifetimeMs: 0x1234 }
    });
    expect(r.binary[8]).toBe(0x12);
    expect(r.binary[9]).toBe(0x34);
  });
});

// ─── palette stream tests ─────────────────────────────────────────────────────

describe("SCTagFormat v1 – palette stream", () => {
  test("Mono has no palette bytes (total = 16 + pixelBytes)", () => {
    const w = 8, h = 8;
    const r = encode({ width: w, height: h, rgba: solidRgba(w, h, 255, 255, 255), format: PixelFormat.Mono });
    const expectedSize = 16 + Math.ceil(w * h / 8);
    expect(r.binary.length).toBe(expectedSize);
  });

  test("Index2 has 12 palette bytes", () => {
    const w = 8, h = 8;
    const r = encode({ width: w, height: h, rgba: checkerRgba(w, h), format: PixelFormat.Index2 });
    const expectedSize = 16 + 12 + Math.ceil(w * h / 4);
    expect(r.binary.length).toBe(expectedSize);
  });

  test("Index4 has 48 palette bytes", () => {
    const w = 8, h = 8;
    const r = encode({ width: w, height: h, rgba: solidRgba(w, h, 0, 0, 255), format: PixelFormat.Index4 });
    const expectedSize = 16 + 48 + Math.ceil(w * h / 2);
    expect(r.binary.length).toBe(expectedSize);
  });

  test("palette stream entries match result.palette", () => {
    const r = encode({ width: 8, height: 8, rgba: checkerRgba(8, 8), format: PixelFormat.Index2 });
    // stream[i] = palette[i] (the actual opaque colors)
    for (let i = 0; i < r.palette.length; i++) {
      const off = 16 + i * 3;
      expect(r.binary[off]).toBe(r.palette[i].r);
      expect(r.binary[off + 1]).toBe(r.palette[i].g);
      expect(r.binary[off + 2]).toBe(r.palette[i].b);
    }
  });
});

// ─── pixel packing tests ──────────────────────────────────────────────────────

describe("SCTagFormat v1 – pixel packing (matches firmware getPixelIndex)", () => {
  test("Mono: opaque pixels → 1, transparent → 0", () => {
    const w = 4, h = 2;
    const rgba = new Uint8Array(w * h * 4);
    // Pixel 0: opaque white, others transparent
    rgba[0] = 255; rgba[1] = 255; rgba[2] = 255; rgba[3] = 255;
    const r = encode({ width: w, height: h, rgba, format: PixelFormat.Mono }, "none");
    const pixBase = 16; // no palette for Mono
    expect(getMono(r.binary.slice(pixBase), 0)).toBe(1); // opaque → 1
    expect(getMono(r.binary.slice(pixBase), 1)).toBe(0); // transparent → 0
  });

  test("Index2: pixel high-pair-first packing", () => {
    // Build a 4px wide, 1 row image with 3 different opaque colors + 1 transparent
    const rgba = new Uint8Array(4 * 1 * 4);
    // px0: red (255,0,0,255)
    rgba[0] = 255; rgba[3] = 255;
    // px1: green (0,255,0,255)
    rgba[5] = 255; rgba[7] = 255;
    // px2: blue (0,0,255,255)
    rgba[10] = 255; rgba[11] = 255;
    // px3: transparent
    rgba[15] = 0;

    const r = encode({ width: 4, height: 1, rgba, format: PixelFormat.Index2 }, "none");
    const pixBase = 16 + 12; // 12 palette bytes for Index2
    const px = r.binary.slice(pixBase);
    // px3 should be 0 (transparent), others non-zero
    expect(getIndex2(px, 3)).toBe(0);
    // px0, px1, px2 should be 1, 2, or 3 (non-transparent)
    expect(getIndex2(px, 0)).toBeGreaterThan(0);
    expect(getIndex2(px, 1)).toBeGreaterThan(0);
    expect(getIndex2(px, 2)).toBeGreaterThan(0);
  });

  test("Index4: high-nibble-first packing round-trip", () => {
    // Verify firmware's index matches encoder's indexed array
    const w = 16, h = 16;
    const rgba = new Uint8Array(w * h * 4);
    // Fill with various colors
    for (let i = 0; i < w * h; i++) {
      rgba[i * 4]     = (i * 13) % 256;
      rgba[i * 4 + 1] = (i * 7)  % 256;
      rgba[i * 4 + 2] = (i * 3)  % 256;
      rgba[i * 4 + 3] = 255;
    }
    const r = encode({ width: w, height: h, rgba, format: PixelFormat.Index4 }, "none");
    const pixBase = 16 + 48;

    // Cross-verify: decode packed bytes and compare with indexedPixels
    for (let i = 0; i < w * h; i++) {
      const decoded = getIndex4(r.binary.slice(pixBase), i);
      expect(decoded).toBe(r.indexedPixels[i]);
    }
  });
});

// ─── NTAG215 fit tests ────────────────────────────────────────────────────────

describe("SCTagFormat v1 – NTAG215 capacity", () => {
  // Max size per format that fits in NTAG215 (504 bytes):
  //   Mono:   62×62 → 16 +  0 + ceil(3844/8)  = 496 bytes
  //   Index2: 43×43 → 16 + 12 + ceil(1849/4)  = 491 bytes
  //   Index4: 29×29 → 16 + 48 + ceil(841/2)   = 485 bytes
  test("24×24 Index4 fits in 504 bytes", () => {
    const r = encode({ width: 24, height: 24, rgba: solidRgba(24, 24, 255, 255, 0), format: PixelFormat.Index4 });
    expect(r.payloadBytes).toBeLessThanOrEqual(NTAG215_USER_BYTES);
  });

  test("64×64 Index4 compression test", () => {
    // 64×64×4bpp = 2048 bytes pixels + 16 header + 48 palette = 2112 bytes (uncompressed)
    // With compression, it should fit within NTAG215
    const r = encode({ width: 64, height: 64, rgba: solidRgba(64, 64, 255, 255, 0), format: PixelFormat.Index4 });
    expect(r.payloadBytes).toBeLessThanOrEqual(NTAG215_USER_BYTES);
    expect(r.payloadBytes).toBeLessThan(2112); // Compressed version is smaller
  });

  test("toNtag215Pages splits correctly", () => {
    const data = new Uint8Array(12);
    data.fill(0xAB);
    const pages = toNtag215Pages(data);
    expect(pages.length).toBe(3);
    expect(pages[0][0]).toBe(0xAB);
    expect(pages[2].length).toBe(4); // padded
  });

  test("toNtag215Pages pads last page with zeros", () => {
    const data = new Uint8Array(5); // not divisible by 4
    data.fill(0xFF);
    const pages = toNtag215Pages(data);
    expect(pages.length).toBe(2);
    expect(pages[1][0]).toBe(0xFF);
    expect(pages[1][1]).toBe(0x00); // padding
  });
});

// ─── NDEF wrapper tests ───────────────────────────────────────────────────────

describe("NDEF wrapper", () => {
  test("wrapAsNdef starts with 0x03 (NDEF TLV)", () => {
    const r = encode({ width: 8, height: 8, rgba: solidRgba(8, 8, 255, 0, 0) });
    const wrapped = wrapAsNdef(r.binary);
    expect(wrapped[0]).toBe(0x03);
    expect(wrapped[wrapped.length - 1]).toBe(0xfe); // terminator
  });

  test("unwrapNdef round-trips correctly", () => {
    const r = encode({ width: 16, height: 16, rgba: solidRgba(16, 16, 0, 255, 0) });
    const wrapped = wrapAsNdef(r.binary);
    const recovered = unwrapNdef(wrapped);
    expect(recovered).not.toBeNull();
    expect(recovered!.length).toBe(r.binary.length);
    expect(Array.from(recovered!.slice(0, 4))).toEqual([0x53, 0x43, 0x54, 0x31]);
  });

  test("NDEF-wrapped 24×24 Index4 fits in NTAG215", () => {
    const r = encode({ width: 24, height: 24, rgba: solidRgba(24, 24, 0, 0, 255), format: PixelFormat.Index4 });
    const wrapped = wrapAsNdef(r.binary);
    expect(wrapped.length).toBeLessThanOrEqual(NTAG215_USER_BYTES);
  });

  test("wrapAsNdef throws when payload exceeds NDEF capacity", () => {
    const tooBig = new Uint8Array(NDEF_MAX_PAYLOAD + 1);
    expect(() => wrapAsNdef(tooBig)).toThrow();
  });

  test("unwrapNdef returns null for non-NDEF data", () => {
    const raw = new Uint8Array([0x53, 0x43, 0x54, 0x31, 0x08, 0x08, 0x02, 0x00]);
    expect(unwrapNdef(raw)).toBeNull();
  });

  test("NDEF overhead is exactly 27 bytes for large payload", () => {
    // overhead = TLV(4) + record header(1) + type len field(1) + payload len field(4) + type(16) + terminator(1) = 27
    const payload = new Uint8Array(300).fill(0xAB); // > 255, so SR=0
    const wrapped = wrapAsNdef(payload);
    expect(wrapped.length - payload.length).toBe(27);
  });

  test("short record (SR) used for payload < 256 bytes", () => {
    const payload = new Uint8Array(100).fill(0x55);
    const wrapped = wrapAsNdef(payload);
    // SR=1, payload < 256:
    //   TLV type(1) + TLV len(1, <255) + hdr(1) + typeLen(1) + payloadLen(1) + type(16) + term(1) = 22 bytes overhead
    expect(wrapped.length - payload.length).toBe(22);
    // SR flag: bit4 of record header byte (after TLV type byte + 1-byte TLV len)
    const recordHdr = wrapped[2]; // byte 0=0x03, byte 1=TLV len, byte 2=record header
    expect((recordHdr >> 4) & 1).toBe(1); // SR bit set
  });
});

describe("SCTagFormat v1 – transparency", () => {
  test("fully transparent image produces all-zero pixel stream", () => {
    const w = 8, h = 8;
    const rgba = new Uint8Array(w * h * 4); // all alpha = 0
    const r = encode({ width: w, height: h, rgba, format: PixelFormat.Index4 }, "none");
    const pixBase = 16 + 48;
    const pixBytes = Math.ceil(w * h / 2);
    for (let i = pixBase; i < pixBase + pixBytes; i++) {
      expect(r.binary[i]).toBe(0);
    }
  });
});
