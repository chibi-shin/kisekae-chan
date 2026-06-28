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
#include <string>
#include <vector>

namespace stackchan::rfid {

/**
 * @brief One decoded SCT3 layer: a palette-indexed bitmap plus its display config.
 */
struct TagLayer {
    overlay::OverlayImage  image;
    overlay::OverlayConfig config;
};

/**
 * @brief Result of a successful SCT3 tag parse: 1-3 layers in back-to-front z-order.
 */
struct ParsedTag {
    std::vector<TagLayer> layers;
    std::string           text;  ///< optional UTF-8 message (empty when absent)
};

/**
 * @brief Parses a raw NTAG user-data payload (SCT3) into a ParsedTag.
 *
 * Platform-independent; no ESP-IDF or LVGL dependencies. NDEF-wrapped payloads
 * (written by third-party apps) are auto-detected and unwrapped.
 */
class TagParser {
public:
    /**
     * @param data  Pointer to the raw NTAG user data
     * @param len   Number of valid bytes pointed to by @p data
     * @return A ParsedTag on success, std::nullopt on any validation failure
     */
    static std::optional<ParsedTag> parse(const uint8_t* data, size_t len);
};

}  // namespace stackchan::rfid
