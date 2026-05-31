/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 *
 * SPDX-License-Identifier: MIT
 */
#pragma once
#include <cstdint>
#include <vector>

namespace stackchan::overlay {

/**
 * @brief Pixel format for OverlayImage.
 *
 * Pixel packing within each byte (MSB-first):
 *   Mono:   8 pixels per byte  (0=transparent, 1=palette[0])
 *   Index2: 4 pixels per byte  (index 0=transparent)
 *   Index4: 2 pixels per byte  (index 0=transparent)
 */
enum class PixelFormat : uint8_t {
    Mono   = 0,  ///< 1 bpp – 2 levels; index 0 is transparent
    Index2 = 1,  ///< 2 bpp – 4 palette entries
    Index4 = 2,  ///< 4 bpp – 16 palette entries
};

/**
 * @brief RGBA color entry.
 */
struct Color {
    uint8_t r = 0;
    uint8_t g = 0;
    uint8_t b = 0;
    uint8_t a = 255;  ///< 0=transparent, 255=opaque
};

/**
 * @brief Palette-indexed bitmap image.
 *
 * Platform-independent; no ESP-IDF or LVGL dependencies.
 * Index 0 in any format is treated as fully transparent by the renderer.
 *
 * For Mono format: palette[0] is the opaque foreground color (default: white).
 * For Index2/Index4: palette entries 1-N are the opaque colors.
 */
struct OverlayImage {
    uint8_t width      = 0;
    uint8_t height     = 0;
    PixelFormat format = PixelFormat::Mono;

    std::vector<Color> palette;   ///< RGB palette; empty for Mono (uses white)
    std::vector<uint8_t> pixels;  ///< Packed pixel data

    /**
     * @brief Returns true if the image data is internally consistent.
     */
    bool isValid() const;

    /**
     * @brief Returns the palette index for pixel (x, y).
     * Returns 0 (transparent) for out-of-range coordinates.
     */
    uint8_t getPixelIndex(int x, int y) const;

    /**
     * @brief Returns the RGBA color for pixel (x, y).
     * Returns {0,0,0,0} for transparent pixels.
     */
    Color getPixelColor(int x, int y) const;
};

// ---------------------------------------------------------------------------
// Pre-rendered frame (output of VectorRenderer)
// ---------------------------------------------------------------------------

/**
 * @brief One pre-rendered ARGB8888 frame produced by the SCT2 vector renderer.
 *
 * The argb_buf layout matches LVGL's LV_COLOR_FORMAT_ARGB8888 (bytes: B,G,R,A).
 */
struct RenderedFrame {
    uint16_t width       = 0;
    uint16_t height      = 0;
    uint32_t duration_ms = 0;  ///< Display time in ms; 0 = controller-managed
    std::vector<uint8_t> argb_buf;  ///< BGRA bytes, width×height×4 bytes
};

// ---------------------------------------------------------------------------
// Inline implementations
// ---------------------------------------------------------------------------

inline bool OverlayImage::isValid() const
{
    if (width == 0 || height == 0 || width > 64 || height > 64) return false;

    size_t totalPx = (size_t)width * height;
    size_t expectedBytes;
    switch (format) {
        case PixelFormat::Mono:
            expectedBytes = (totalPx + 7) / 8;
            break;
        case PixelFormat::Index2:
            expectedBytes = (totalPx + 3) / 4;
            break;
        case PixelFormat::Index4:
            expectedBytes = (totalPx + 1) / 2;
            break;
        default:
            return false;
    }
    return pixels.size() >= expectedBytes;
}

inline uint8_t OverlayImage::getPixelIndex(int x, int y) const
{
    if (x < 0 || x >= width || y < 0 || y >= height) return 0;

    int pxNum = y * width + x;
    switch (format) {
        case PixelFormat::Mono: {
            int byteIdx = pxNum / 8;
            int bitShft = 7 - (pxNum % 8);  // MSB-first
            if (byteIdx >= (int)pixels.size()) return 0;
            return (pixels[byteIdx] >> bitShft) & 0x01;
        }
        case PixelFormat::Index2: {
            int byteIdx = pxNum / 4;
            int bitShft = 6 - (pxNum % 4) * 2;  // high-pair first
            if (byteIdx >= (int)pixels.size()) return 0;
            return (pixels[byteIdx] >> bitShft) & 0x03;
        }
        case PixelFormat::Index4: {
            int byteIdx = pxNum / 2;
            int bitShft = (pxNum % 2 == 0) ? 4 : 0;  // high-nibble first
            if (byteIdx >= (int)pixels.size()) return 0;
            return (pixels[byteIdx] >> bitShft) & 0x0F;
        }
    }
    return 0;
}

inline Color OverlayImage::getPixelColor(int x, int y) const
{
    uint8_t idx = getPixelIndex(x, y);

    if (format == PixelFormat::Mono) {
        if (idx == 1) {
            return palette.empty() ? Color{255, 255, 255, 255} : palette[0];
        }
        return {0, 0, 0, 0};  // transparent
    }

    if (idx == 0) return {0, 0, 0, 0};  // index 0 = transparent

    if (idx < (uint8_t)palette.size()) {
        return palette[idx];
    }
    return {0, 0, 0, 255};  // fallback: opaque black
}

}  // namespace stackchan::overlay
