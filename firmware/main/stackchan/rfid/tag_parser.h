/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 *
 * SPDX-License-Identifier: MIT
 */
#pragma once
#include "tag_format.h"
#include <stackchan/overlay/overlay_image.h>
#include <stackchan/overlay/overlay_config.h>
#include <cstdint>
#include <cstddef>
#include <optional>

namespace stackchan::rfid {

/**
 * @brief Result of a successful tag parse.
 */
struct ParsedTag {
    overlay::OverlayImage image;    ///< Decoded palette-indexed bitmap
    overlay::OverlayConfig config;  ///< Display and animation settings
};

/**
 * @brief Parses a raw NTAG215 user-data payload into a ParsedTag.
 *
 * Platform-independent; no ESP-IDF or LVGL dependencies.
 */
class TagParser {
public:
    /**
     * @brief Parse raw tag bytes.
     *
     * @param data  Pointer to the raw NTAG215 user data (max 504 bytes)
     * @param len   Number of valid bytes pointed to by @p data
     * @return A ParsedTag on success, std::nullopt on any validation failure
     */
    static std::optional<ParsedTag> parse(const uint8_t* data, size_t len);

private:
    /// Number of palette bytes for a given pixel format
    static size_t paletteSize(uint8_t pixelFormat);

    /// Number of pixel data bytes for a given width, height, and pixel format
    static size_t pixelDataSize(uint8_t w, uint8_t h, uint8_t pixelFormat);
};

}  // namespace stackchan::rfid
