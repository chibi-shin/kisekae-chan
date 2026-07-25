/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 * SPDX-FileCopyrightText: 2026 chibi-shin
 *
 * SPDX-License-Identifier: MIT
 */
#pragma once
#include <cstdint>

namespace stackchan::overlay {

/**
 * @brief Single travel preset for an SCT3 layer (the `move` byte).
 *
 * Mutually exclusive — a layer travels in at most one direction. Values match
 * the SCT3 `move` byte (tag_format.h / sct3_encoder.ts Move).
 */
enum class Move : uint8_t {
    None  = 0,  ///< Static at its origin
    FeedL = 1,  ///< Continuous scroll to the left  (marquee, wraps across screen)
    FeedR = 2,  ///< Continuous scroll to the right
    FeedU = 3,  ///< Continuous scroll upward
    FeedD = 4,  ///< Continuous scroll downward
};

/**
 * @brief Composable effect flags (the `fxflags` byte).
 *
 * The low nibble enables an effect; the matching high-nibble bit (shifted by
 * kFxRandomShift) makes it random instead of periodic. Each effect drives a
 * different display property (opacity / position-offset / angle / scale), so
 * any combination composes. Values match sct3_encoder.ts FxFlag.
 */
constexpr uint8_t kFxBlink       = 1 << 0;  ///< opacity in/out
constexpr uint8_t kFxShake       = 1 << 1;  ///< small position jitter
constexpr uint8_t kFxRotate      = 1 << 2;  ///< rotation about center
constexpr uint8_t kFxScale       = 1 << 3;  ///< scale (pulse)
constexpr uint8_t kFxRandomShift = 4;       ///< low-nibble bit << this = its random flag

/// Lifetime: caller manages removal (e.g. display while an RFID tag is present).
constexpr uint32_t kLifetimeManaged = 0;
/// Lifetime: lives until explicitly removed.
constexpr uint32_t kLifetimeForever = 0xFFFFFFFF;

/**
 * @brief Display configuration for one SCT3 layer.
 *
 * Position is the trimmed bounding-box origin in canvas coordinates (0-63, 0-47);
 * the renderer multiplies by kScreenScale (5) to place it on the 320×240 screen.
 */
struct OverlayConfig {
    /// Single travel preset (translation across the screen).
    Move move = Move::None;

    /// Composable effect flags: low nibble = enable, high nibble = random.
    uint8_t fxFlags = 0;

    /// Effect speed (0-255, 128 = 1.0×, 0 ≈ stop).
    uint8_t speed = 128;

    /// Trimmed bbox top-left in canvas coordinates.
    uint8_t origin_x = 0;
    uint8_t origin_y = 0;

    /// Display lifetime in milliseconds (kLifetimeManaged / kLifetimeForever or real ms).
    uint32_t lifetimeMs = kLifetimeManaged;

    /// True if any animation (movement or effect) is active.
    bool animated() const { return move != Move::None || fxFlags != 0; }
};

}  // namespace stackchan::overlay
