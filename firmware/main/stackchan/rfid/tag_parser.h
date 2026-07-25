/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 * SPDX-FileCopyrightText: 2026 chibi-shin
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
 * @brief LED-effect settings carried by the tag's optional LED block.
 */
struct TagLedEffect {
    LedPattern pattern = LedPattern::Twinkle;
    uint8_t speed      = 128;           ///< 0-255, 128 = 1.0×
    uint8_t color_l    = kLedColorAuto; ///< kLedColorAuto | palette idx 1..15 | kLedColorOff
    uint8_t color_r    = kLedColorAuto;
};

/**
 * @brief Result of a successful SCT3 tag parse: 1-3 layers in back-to-front z-order.
 */
struct ParsedTag {
    std::vector<TagLayer>       layers;
    std::string                 text;  ///< optional UTF-8 message (empty when absent)
    std::optional<TagLedEffect> led;   ///< optional LED effect (nullopt → default twinkle)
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
