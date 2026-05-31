/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 *
 * SPDX-License-Identifier: MIT
 */
#pragma once
#include <cstdint>
#include <cstddef>

namespace stackchan::rfid {

// ---------------------------------------------------------------------------
// Magic / version
// ---------------------------------------------------------------------------

/// First 4 bytes of every valid SCTagFormat v1 payload
constexpr uint8_t kMagic0    = 'S';
constexpr uint8_t kMagic1    = 'C';
constexpr uint8_t kMagic2    = 'T';
constexpr uint8_t kMagic3    = '1';  ///< SCT1: raster (palette-indexed bitmap)
constexpr uint8_t kMagic3_V2 = '2';  ///< SCT2: vector bytecode program

// ---------------------------------------------------------------------------
// Pixel format constants (header byte 6)
// ---------------------------------------------------------------------------

constexpr uint8_t kFmtMono = 0;  ///< 1 bpp, no palette
constexpr uint8_t kFmt2bpp = 1;  ///< 2 bpp, 4-color palette (3 bytes × 4 = 12 bytes)
constexpr uint8_t kFmt4bpp = 2;  ///< 4 bpp, 16-color palette (3 bytes × 16 = 48 bytes)

constexpr uint8_t kCompressionFlag = 0x80;  ///< Bit 7: compression flag (1 = compressed)

// ---------------------------------------------------------------------------
// Layer constants (header byte 7)
// ---------------------------------------------------------------------------

constexpr uint8_t kLayerOverlay  = 0;  ///< Rendered in front of the face
constexpr uint8_t kLayerUnderlay = 1;  ///< Rendered behind the face

// ---------------------------------------------------------------------------
// Duration constants (header bytes 8-9, big-endian uint16)
// ---------------------------------------------------------------------------

constexpr uint16_t kDurationPresent = 0x0000;  ///< Display while tag is in field
constexpr uint16_t kDurationForever = 0xFFFF;  ///< Never auto-remove

// ---------------------------------------------------------------------------
// Header layout
// ---------------------------------------------------------------------------

/**
 * @brief Raw 16-byte header at offset 0 of the NTAG215 user data area.
 *
 * Total payload size:
 *   header (16) + palette (0/12/48) + pixel data (w×h÷8÷2÷4 bytes)
 *
 * Recommended maximums for NTAG215 (~492 bytes user data):
 *   32×24 @ 4 bpp: 16 + 48 + 384 = 448 bytes  ✓
 *   32×32 @ 2 bpp: 16 + 12 + 256 = 284 bytes  ✓
 */
struct TagHeader {
    uint8_t magic[4];      ///< 'S','C','T','1'
    uint8_t width;         ///< Image width  (1–64)
    uint8_t height;        ///< Image height (1–64)
    uint8_t pixel_format;  ///< kFmtMono / kFmt2bpp / kFmt4bpp
    uint8_t layer;         ///< kLayerOverlay / kLayerUnderlay
    uint8_t duration_hi;   ///< Display duration [ms] high byte (big-endian)
    uint8_t duration_lo;   ///< Display duration [ms] low byte
    uint8_t anim_preset;   ///< AnimPreset ID (0–15)
    uint8_t anim_speed;    ///< Speed (0–255, 128 = 1.0×)
    int8_t x_offset;       ///< X center offset in pixels  (-128 to +127)
    int8_t y_offset;       ///< Y center offset in pixels  (-128 to +127)
    uint8_t amplitude;     ///< Animation amplitude (0–255)
    uint8_t scale;         ///< Image scale (0–255, 128 = 1.0×)
} __attribute__((packed));

static_assert(sizeof(TagHeader) == 16, "TagHeader must be exactly 16 bytes");

// ---------------------------------------------------------------------------
// Size helpers (constexpr)
// ---------------------------------------------------------------------------

constexpr size_t kHeaderSize = sizeof(TagHeader);

constexpr size_t paletteBytes(uint8_t fmt)
{
    return (fmt == kFmt4bpp) ? 48u : (fmt == kFmt2bpp) ? 12u : 0u;
}

constexpr size_t pixelBytes(uint8_t w, uint8_t h, uint8_t fmt)
{
    size_t total = (size_t)w * h;
    if (fmt == kFmtMono) return (total + 7) / 8;
    if (fmt == kFmt2bpp) return (total + 3) / 4;
    /* kFmt4bpp */ return (total + 1) / 2;
}

}  // namespace stackchan::rfid
