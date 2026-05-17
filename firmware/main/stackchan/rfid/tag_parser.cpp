/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 *
 * SPDX-License-Identifier: MIT
 */
#include "tag_parser.h"
#include <cstring>

namespace stackchan::rfid {

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

size_t TagParser::paletteSize(uint8_t fmt)
{
    if (fmt == kFmt4bpp) return 48u;  // 16 colors × 3 bytes (RGB)
    if (fmt == kFmt2bpp) return 12u;  //  4 colors × 3 bytes (RGB)
    return 0u;                        // kFmtMono – no palette bytes
}

size_t TagParser::pixelDataSize(uint8_t w, uint8_t h, uint8_t fmt)
{
    size_t total = (size_t)w * h;
    if (fmt == kFmtMono) return (total + 7) / 8;
    if (fmt == kFmt2bpp) return (total + 3) / 4;
    /* kFmt4bpp */ return (total + 1) / 2;
}

// ---------------------------------------------------------------------------
// parse()
// ---------------------------------------------------------------------------

std::optional<ParsedTag> TagParser::parse(const uint8_t* data, size_t len)
{
    // 1. Minimum size check
    if (!data || len < kHeaderSize) return std::nullopt;

    // 2. Magic check
    const auto& hdr = *reinterpret_cast<const TagHeader*>(data);
    if (hdr.magic[0] != kMagic0 || hdr.magic[1] != kMagic1 || hdr.magic[2] != kMagic2 || hdr.magic[3] != kMagic3) {
        return std::nullopt;
    }

    // 3. Dimension check
    if (hdr.width == 0 || hdr.height == 0 || hdr.width > 64 || hdr.height > 64) {
        return std::nullopt;
    }

    // 4. Format check
    if (hdr.pixel_format > kFmt4bpp) return std::nullopt;

    // 5. Size check: ensure enough bytes for palette + pixel data
    size_t palSize  = paletteSize(hdr.pixel_format);
    size_t pxSize   = pixelDataSize(hdr.width, hdr.height, hdr.pixel_format);
    size_t required = kHeaderSize + palSize + pxSize;
    if (len < required) return std::nullopt;

    // 6. Build OverlayImage
    overlay::OverlayImage img;
    img.width  = hdr.width;
    img.height = hdr.height;

    switch (hdr.pixel_format) {
        case kFmtMono:
            img.format = overlay::PixelFormat::Mono;
            break;
        case kFmt2bpp:
            img.format = overlay::PixelFormat::Index2;
            break;
        default /*4bpp*/:
            img.format = overlay::PixelFormat::Index4;
            break;
    }

    // Palette: each entry is 3 bytes (R, G, B), index 0 = transparent
    const uint8_t* palPtr = data + kHeaderSize;
    size_t numColors      = palSize / 3;
    img.palette.resize(numColors + 1);  // entry 0 is transparent placeholder

    if (hdr.pixel_format == kFmtMono) {
        // No palette in stream – entry 0 is the opaque foreground (white by default)
        img.palette[0] = {255, 255, 255, 255};
    } else {
        // Entry 0 is transparent (a=0)
        img.palette[0] = {0, 0, 0, 0};
        // Entries 1..numColors come from the stream
        for (size_t i = 0; i < numColors; ++i) {
            img.palette[i + 1] = {palPtr[i * 3], palPtr[i * 3 + 1], palPtr[i * 3 + 2], 255};
        }
    }

    // Pixel data
    const uint8_t* pxPtr = data + kHeaderSize + palSize;
    img.pixels.assign(pxPtr, pxPtr + pxSize);

    // 7. Build OverlayConfig
    overlay::OverlayConfig cfg;

    uint16_t durationRaw = ((uint16_t)hdr.duration_hi << 8) | hdr.duration_lo;
    if (durationRaw == kDurationForever) {
        cfg.lifetimeMs = overlay::kLifetimeForever;
    } else if (durationRaw == kDurationPresent) {
        cfg.lifetimeMs = overlay::kLifetimeManaged;
    } else {
        cfg.lifetimeMs = (uint32_t)durationRaw;
    }

    if (hdr.anim_preset <= 15) {
        cfg.preset = static_cast<overlay::AnimPreset>(hdr.anim_preset);
    } else {
        cfg.preset = overlay::AnimPreset::Static;
    }

    cfg.speed     = hdr.anim_speed;
    cfg.x         = hdr.x_offset;
    cfg.y         = hdr.y_offset;
    cfg.amplitude = hdr.amplitude;
    cfg.scale     = hdr.scale;
    cfg.layer     = (hdr.layer == 0) ? 0u : 1u;

    return ParsedTag{std::move(img), cfg};
}

}  // namespace stackchan::rfid
