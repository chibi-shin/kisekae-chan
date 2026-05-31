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
#include <vector>

namespace stackchan::rfid {

/**
 * @brief Result of a successful tag parse.
 *
 * SCT1 (raster): `image` and `config` are populated; `frames` is empty.
 * SCT2 (vector): `frames` and `config` are populated; `image` is empty.
 */
struct ParsedTag {
    overlay::OverlayImage  image;   ///< SCT1: palette-indexed bitmap
    overlay::OverlayConfig config;  ///< Animation / display settings (both formats)
    std::vector<overlay::RenderedFrame> frames;  ///< SCT2: pre-rendered ARGB8888 frames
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

    /// Parse an SCT2 vector payload (magic[3]=='2') and render to frames
    static std::optional<ParsedTag> parseVector(const uint8_t* payload, size_t payloadLen);
};

}  // namespace stackchan::rfid
