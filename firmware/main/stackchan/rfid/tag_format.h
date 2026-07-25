/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 * SPDX-FileCopyrightText: 2026 chibi-shin
 *
 * SPDX-License-Identifier: MIT
 */
#pragma once
#include <cstdint>
#include <cstddef>

namespace stackchan::rfid {

// ---------------------------------------------------------------------------
// SCT3 — multi-layer pixel-art tag format.
//
// Single source of truth for the wire format is the TypeScript encoder at
// tag-writer/src/encoder/sct3_encoder.ts; the exact bytes are pinned by
// tag-writer/__tests__/sct3_roundtrip.test.ts. Keep this header in sync.
//
//   ── Container header (8 bytes, NEVER compressed) ──
//     [0-3] magic  'S' 'C' 'T' '3'
//     [4]   flags        bit0 = body is deflate-compressed
//                        bit1 = body has a trailing UTF-8 text field
//     [5]   layer_count  1-3
//     [6]   canvas_w     logical canvas width  (1-64,  default 64)
//     [7]   canvas_h     logical canvas height (1-48,  default 48)
//
//   ── Body (deflate stream when flags.bit0 set) ──
//     pal_len : 1 byte                    opaque color count (0-15)
//     palette : pal_len × 3 bytes (R,G,B) index 0 = transparent (NOT stored)
//     layer × layer_count:
//       [0] origin_x   bbox top-left X in canvas coords (0-63)
//       [1] origin_y   bbox top-left Y in canvas coords (0-47)
//       [2] w          bbox width  (1-64)
//       [3] h          bbox height (1-48)
//       [4] move       single travel preset (overlay::Move): 0=none
//                      1=feedL 2=feedR 3=feedU 4=feedD
//       [5] fxflags    composable effects (overlay kFx*): low nibble = enable,
//                      high nibble = random. bit0 blink bit1 shake bit2 rotate
//                      bit3 scale; bit4..7 = the matching "random" flags.
//       [6] speed      effect speed (0-255, 128 = 1.0×)
//       pixels : 4bpp MSB-first, ceil(w*h/2) bytes; high nibble = first pixel.
//     text (only when flags.bit1 set), AFTER the last layer:
//       text_len : 1 byte               UTF-8 byte count (0-255)
//       text     : text_len bytes       UTF-8, not NUL-terminated
//     led (only when flags.bit2 set), AFTER the text field:
//       led_len  : 1 byte   payload byte count (currently 4; readers skip extras)
//       pattern  : 1 byte   LedPattern: 0=twinkle 1=alternate 2=blink 3=static
//                           4=breath 5=off
//       speed    : 1 byte   0-255, 128 = 1.0× (same convention as layer speed)
//       color_l  : 1 byte   left strip:  0=auto, 1..15=palette index, 0xFF=off
//       color_r  : 1 byte   right strip: same encoding
//
// The firmware renders 1 logical pixel = 5 screen pixels (canvas 64×48 →
// 320×240), placing each layer at (origin_x*5, origin_y*5) from the top-left.
// ---------------------------------------------------------------------------

// Magic
constexpr uint8_t kMagic0 = 'S';
constexpr uint8_t kMagic1 = 'C';
constexpr uint8_t kMagic2 = 'T';
constexpr uint8_t kMagic3 = '3';  ///< SCT3

// Flags (header byte 4)
constexpr uint8_t kCompressionFlag = 0x01;  ///< bit0: body is deflate-compressed
constexpr uint8_t kTextFlag        = 0x02;  ///< bit1: body has a trailing UTF-8 text field
constexpr uint8_t kLedFlag         = 0x04;  ///< bit2: body has a trailing LED-effect block

// LED-effect block
constexpr size_t kLedPayloadBytes  = 4;     ///< pattern + speed + color_l + color_r
constexpr uint8_t kLedColorAuto    = 0x00;  ///< color byte: firmware picks from palette
constexpr uint8_t kLedColorOff     = 0xFF;  ///< color byte: that side stays dark

/// Neon-LED pattern ids (the LED block's `pattern` byte). Must match the
/// tag-writer LedPattern enum.
enum class LedPattern : uint8_t {
    Twinkle   = 0,  ///< random palette sparkle (default when block absent)
    Alternate = 1,  ///< left/right alternate blink — railroad-crossing style
    Blink     = 2,  ///< both sides blink together
    Static    = 3,  ///< hold one color per side
    Breath    = 4,  ///< slow fade in/out
    Off       = 5,  ///< LEDs stay dark
};

// Canvas / rendering
constexpr uint8_t kCanvasMaxW  = 64;
constexpr uint8_t kCanvasMaxH  = 48;
constexpr uint8_t kScreenScale = 5;  ///< logical px → screen px
constexpr uint8_t kMaxLayers   = 3;
constexpr uint8_t kMaxPalette  = 15;  ///< opaque colors (index 1..15)

// ---------------------------------------------------------------------------
// Header layouts
// ---------------------------------------------------------------------------

/// 8-byte container header at offset 0 of the (NDEF-stripped) tag payload.
struct ContainerHeader {
    uint8_t magic[4];     ///< 'S','C','T','3'
    uint8_t flags;        ///< bit0 = compressed
    uint8_t layer_count;  ///< 1-3
    uint8_t canvas_w;     ///< 1-64
    uint8_t canvas_h;     ///< 1-48
} __attribute__((packed));

static_assert(sizeof(ContainerHeader) == 8, "ContainerHeader must be exactly 8 bytes");

/// 7-byte per-layer sub-header, immediately followed by ceil(w*h/2) pixel bytes.
struct LayerHeader {
    uint8_t origin_x;  ///< bbox top-left X (canvas coords)
    uint8_t origin_y;  ///< bbox top-left Y
    uint8_t w;         ///< bbox width
    uint8_t h;         ///< bbox height
    uint8_t move;      ///< single travel preset (overlay::Move)
    uint8_t fxflags;   ///< composable effects: low nibble enable, high nibble random
    uint8_t speed;     ///< effect speed (128 = 1.0×)
} __attribute__((packed));

static_assert(sizeof(LayerHeader) == 7, "LayerHeader must be exactly 7 bytes");

constexpr size_t kContainerHeaderSize = sizeof(ContainerHeader);
constexpr size_t kLayerHeaderSize     = sizeof(LayerHeader);

// ---------------------------------------------------------------------------
// Size helper
// ---------------------------------------------------------------------------

/// 4bpp packed pixel-data byte count for a w×h layer.
constexpr size_t packedPixelBytes(uint8_t w, uint8_t h)
{
    return ((size_t)w * h + 1) / 2;
}

}  // namespace stackchan::rfid
