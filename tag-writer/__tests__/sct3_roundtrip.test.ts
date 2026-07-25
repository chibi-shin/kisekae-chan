/*
 * SPDX-FileCopyrightText: 2026 chibi-shin
 * SPDX-License-Identifier: MIT
 */
/**
 * SCT3 format contract test.
 *
 * Pins the exact wire bytes so the firmware C++ parser
 * (firmware/main/stackchan/rfid/tag_format.h + tag_parser.cpp) stays in sync,
 * and verifies encode→decode roundtrips (compressed and uncompressed).
 */
import {
  encodeSct3,
  decodeSct3,
  trimBounds,
  packedPixelBytes,
  Move,
  FxFlag,
  FX_RANDOM_SHIFT,
  fxSummary,
  CANVAS_W,
  CANVAS_H,
  Sct3Layer,
  Color,
  SCT3_TEXT_FLAG,
  SCT3_MAX_TEXT_BYTES,
  SCT3_LED_FLAG,
  LedPattern,
  LED_COLOR_AUTO,
  LED_COLOR_OFF,
  DEFAULT_LED_EFFECT,
  utf8Encode,
  expandToCanvas,
} from "../src/encoder/sct3_encoder";

/** Build an all-transparent full-canvas buffer, then optionally set pixels. */
function blankCanvas(w = CANVAS_W, h = CANVAS_H): Uint8Array {
  return new Uint8Array(w * h);
}
function setPx(buf: Uint8Array, x: number, y: number, v: number, w = CANVAS_W) {
  buf[y * w + x] = v;
}

describe("SCT3 wire format (C++ parity)", () => {
  it("produces the exact documented byte vector for a 1-pixel layer", () => {
    const indexed = blankCanvas();
    setPx(indexed, 2, 3, 1); // single red pixel
    // feed-right + blink(random) + rotate(periodic)
    const fxFlags = FxFlag.Blink | (FxFlag.Blink << FX_RANDOM_SHIFT) | FxFlag.Rotate;
    const layer: Sct3Layer = { indexed, move: Move.FeedR, fxFlags, speed: 128 };
    const palette: Color[] = [{ r: 255, g: 0, b: 0 }];

    const res = encodeSct3({ palette, layers: [layer], compress: false });

    // header(8) + body(12) = 20 bytes
    const expected = Uint8Array.from([
      0x53, 0x43, 0x54, 0x33, // 'SCT3'
      0x00,                   // flags: uncompressed
      0x01,                   // layer_count
      64, 48,                 // canvas_w, canvas_h
      // ── body ──
      0x01,                   // pal_len = 1
      255, 0, 0,              // palette[1] = red
      2, 3, 1, 1,             // origin_x, origin_y, w, h  (trimmed bbox)
      0x02,                   // move = feedR
      0x15,                   // fxflags: blink(0x01)+blinkRnd(0x10)+rotate(0x04)
      128,                    // speed
      0x10,                   // 4bpp: pixel(0,0)=1 in high nibble
    ]);

    expect(res.compressed).toBe(false);
    expect(Array.from(res.binary)).toEqual(Array.from(expected));
    expect(res.layers).toHaveLength(1);
    expect(res.layers[0]).toMatchObject({ originX: 2, originY: 3, w: 1, h: 1, move: Move.FeedR, fxFlags, speed: 128 });
  });

  it("fxSummary describes move + effects with a random marker", () => {
    expect(fxSummary(Move.None, 0)).toBe("なし");
    expect(fxSummary(Move.FeedR, FxFlag.Blink)).toBe("→ 流れる + 点滅");
    expect(fxSummary(Move.None, FxFlag.Rotate | (FxFlag.Rotate << FX_RANDOM_SHIFT))).toBe("回転*");
  });

  it("roundtrips uncompressed", () => {
    const a = blankCanvas();
    setPx(a, 10, 10, 1);
    setPx(a, 11, 10, 2);
    setPx(a, 10, 11, 3);
    const res = encodeSct3({
      palette: [{ r: 1, g: 2, b: 3 }, { r: 4, g: 5, b: 6 }, { r: 7, g: 8, b: 9 }],
      layers: [{ indexed: a, move: Move.None, fxFlags: 0, speed: 0 }],
      compress: false,
    });
    const dec = decodeSct3(res.binary);
    expect(dec.canvasW).toBe(64);
    expect(dec.canvasH).toBe(48);
    expect(dec.palette[1]).toEqual({ r: 1, g: 2, b: 3 });
    expect(dec.layers).toHaveLength(1);
    const L = dec.layers[0];
    expect(L).toMatchObject({ originX: 10, originY: 10, w: 2, h: 2 });
    // pixel (0,0)=1, (1,0)=2, (0,1)=3, (1,1)=0
    expect(Array.from(L.indexed)).toEqual([1, 2, 3, 0]);
  });

  it("roundtrips compressed (large fill triggers deflate)", () => {
    const a = blankCanvas();
    for (let y = 5; y < 45; y++) for (let x = 5; x < 60; x++) setPx(a, x, y, 1);
    const res = encodeSct3({
      palette: [{ r: 200, g: 100, b: 50 }],
      layers: [{ indexed: a, move: Move.FeedR, fxFlags: FxFlag.Shake, speed: 200 }],
      compress: true,
    });
    expect(res.compressed).toBe(true);
    expect(res.bytes).toBeLessThan(res.uncompressedBytes);

    const dec = decodeSct3(res.binary);
    const L = dec.layers[0];
    expect(L).toMatchObject({ originX: 5, originY: 5, w: 55, h: 40, move: Move.FeedR, fxFlags: FxFlag.Shake, speed: 200 });
    // every pixel in the trimmed region is set to 1
    expect(L.indexed.every(v => v === 1)).toBe(true);
  });

  it("drops fully-transparent layers and preserves z-order", () => {
    const back = blankCanvas();  setPx(back, 0, 0, 1);
    const empty = blankCanvas();
    const front = blankCanvas(); setPx(front, 63, 47, 1);
    const res = encodeSct3({
      palette: [{ r: 9, g: 9, b: 9 }],
      layers: [back, empty, front].map((indexed, i) => ({ indexed, move: Move.None, fxFlags: 0, speed: i })),
      compress: false,
    });
    expect(res.layers).toHaveLength(2);
    const dec = decodeSct3(res.binary);
    expect(dec.layers[0]).toMatchObject({ originX: 0, originY: 0, speed: 0 });
    expect(dec.layers[1]).toMatchObject({ originX: 63, originY: 47, speed: 2 });
  });

  it("trimBounds returns null for empty, tight box otherwise", () => {
    expect(trimBounds(blankCanvas(), CANVAS_W, CANVAS_H)).toBeNull();
    const a = blankCanvas();
    setPx(a, 4, 6, 1);
    setPx(a, 8, 9, 1);
    expect(trimBounds(a, CANVAS_W, CANVAS_H)).toEqual({ x: 4, y: 6, w: 5, h: 4 });
  });

  it("packedPixelBytes matches firmware ceil(w*h/2)", () => {
    expect(packedPixelBytes(1, 1)).toBe(1);
    expect(packedPixelBytes(2, 2)).toBe(2);
    expect(packedPixelBytes(3, 3)).toBe(5);
  });
});

describe("SCT3 text field", () => {
  it("appends [len][utf8] after the last layer and sets the text flag", () => {
    const indexed = blankCanvas();
    setPx(indexed, 2, 3, 1);
    const res = encodeSct3({
      palette: [{ r: 255, g: 0, b: 0 }],
      layers: [{ indexed, move: Move.None, fxFlags: 0, speed: 0 }],
      text: "Hi",
      compress: false,
    });

    const expected = Uint8Array.from([
      0x53, 0x43, 0x54, 0x33, // 'SCT3'
      SCT3_TEXT_FLAG,         // flags: uncompressed + has-text
      0x01,                   // layer_count
      64, 48,                 // canvas_w, canvas_h
      0x01,                   // pal_len = 1
      255, 0, 0,              // palette[1]
      2, 3, 1, 1,             // origin_x, origin_y, w, h
      0x00,                   // move = none
      0x00,                   // fxflags
      0x00,                   // speed
      0x10,                   // 4bpp pixel
      0x02,                   // text_len = 2
      0x48, 0x69,             // 'H', 'i'
    ]);

    expect(res.compressed).toBe(false);
    expect(res.textBytes).toBe(2);
    expect(Array.from(res.binary)).toEqual(Array.from(expected));
  });

  it("roundtrips a multi-byte UTF-8 message (uncompressed and compressed)", () => {
    const msg = "この帽子はサンタ帽。感想求む";
    const indexed = blankCanvas();
    setPx(indexed, 0, 0, 1);
    const base = {
      palette: [{ r: 1, g: 2, b: 3 }] as Color[],
      layers: [{ indexed, move: Move.None, fxFlags: 0, speed: 0 }] as Sct3Layer[],
      text: msg,
    };

    for (const compress of [false, true]) {
      // make the body big enough to actually deflate when compress=true
      const big = blankCanvas();
      for (let y = 5; y < 45; y++) for (let x = 5; x < 60; x++) setPx(big, x, y, 1);
      const layers = compress
        ? [{ indexed: big, move: Move.None, fxFlags: 0, speed: 0 }]
        : base.layers;

      const res = encodeSct3({ ...base, layers, compress });
      expect(res.textBytes).toBe(utf8Encode(msg).length);
      const dec = decodeSct3(res.binary);
      expect(dec.text).toBe(msg);
    }
  });

  it("omits the flag and decodes to empty string when there is no text", () => {
    const indexed = blankCanvas();
    setPx(indexed, 0, 0, 1);
    const res = encodeSct3({
      palette: [{ r: 9, g: 9, b: 9 }],
      layers: [{ indexed, move: Move.None, fxFlags: 0, speed: 0 }],
      compress: false,
    });
    expect(res.binary[4] & SCT3_TEXT_FLAG).toBe(0);
    expect(res.textBytes).toBe(0);
    expect(decodeSct3(res.binary).text).toBe("");
  });

  it("expandToCanvas restores pixels to their original canvas positions (read-back)", () => {
    const a = blankCanvas();
    setPx(a, 10, 10, 1);
    setPx(a, 11, 10, 2);
    setPx(a, 10, 11, 3);
    const res = encodeSct3({
      palette: [{ r: 1, g: 2, b: 3 }, { r: 4, g: 5, b: 6 }, { r: 7, g: 8, b: 9 }],
      layers: [{ indexed: a, move: Move.None, fxFlags: 0, speed: 0 }],
      compress: false,
    });
    const dec = decodeSct3(res.binary);
    const restored = expandToCanvas(dec.layers[0], dec.canvasW, dec.canvasH);
    expect(Array.from(restored)).toEqual(Array.from(a));
  });

  it("appends [len=4][pattern][speed][colorL][colorR] after the text and sets the LED flag", () => {
    const indexed = blankCanvas();
    setPx(indexed, 2, 3, 1);
    const res = encodeSct3({
      palette: [{ r: 255, g: 0, b: 0 }],
      layers: [{ indexed, move: Move.None, fxFlags: 0, speed: 0 }],
      text: "Hi",
      led: { pattern: LedPattern.Alternate, speed: 160, colorL: 1, colorR: LED_COLOR_OFF },
      compress: false,
    });

    const expected = Uint8Array.from([
      0x53, 0x43, 0x54, 0x33,          // 'SCT3'
      SCT3_TEXT_FLAG | SCT3_LED_FLAG,  // flags: uncompressed + text + led
      0x01,                            // layer_count
      64, 48,                          // canvas_w, canvas_h
      0x01,                            // pal_len = 1
      255, 0, 0,                       // palette[1]
      2, 3, 1, 1,                      // origin_x, origin_y, w, h
      0x00, 0x00, 0x00,                // move, fxflags, speed
      0x10,                            // 4bpp pixel
      0x02, 0x48, 0x69,                // text: len=2, 'H', 'i'
      0x04,                            // led_len = 4
      0x01,                            // pattern = alternate
      160,                             // speed
      0x01,                            // color_l = palette index 1
      0xff,                            // color_r = off
    ]);

    expect(Array.from(res.binary)).toEqual(Array.from(expected));
    expect(res.hasLed).toBe(true);
  });

  it("roundtrips the LED block (compressed) and works without a text field", () => {
    const big = blankCanvas();
    for (let y = 5; y < 45; y++) for (let x = 5; x < 60; x++) setPx(big, x, y, 1);
    const led = { pattern: LedPattern.Breath, speed: 64, colorL: LED_COLOR_AUTO, colorR: 3 };
    const res = encodeSct3({
      palette: [{ r: 1, g: 2, b: 3 }, { r: 4, g: 5, b: 6 }, { r: 7, g: 8, b: 9 }],
      layers: [{ indexed: big, move: Move.None, fxFlags: 0, speed: 0 }],
      led,
      compress: true,
    });
    expect(res.compressed).toBe(true);
    const dec = decodeSct3(res.binary);
    expect(dec.text).toBe("");
    expect(dec.led).toEqual(led);
  });

  it("omits the LED block when the settings equal the firmware default", () => {
    const indexed = blankCanvas();
    setPx(indexed, 0, 0, 1);
    const res = encodeSct3({
      palette: [{ r: 9, g: 9, b: 9 }],
      layers: [{ indexed, move: Move.None, fxFlags: 0, speed: 0 }],
      led: { ...DEFAULT_LED_EFFECT },
      compress: false,
    });
    expect(res.binary[4] & SCT3_LED_FLAG).toBe(0);
    expect(res.hasLed).toBe(false);
    expect(decodeSct3(res.binary).led).toBeUndefined();
  });

  it("throws when the text exceeds the 1-byte length prefix", () => {
    const indexed = blankCanvas();
    setPx(indexed, 0, 0, 1);
    const tooLong = "a".repeat(SCT3_MAX_TEXT_BYTES + 1);
    expect(() =>
      encodeSct3({
        palette: [{ r: 0, g: 0, b: 0 }],
        layers: [{ indexed, move: Move.None, fxFlags: 0, speed: 0 }],
        text: tooLong,
        compress: false,
      })
    ).toThrow(/text too long/);
  });
});
