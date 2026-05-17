/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 *
 * SPDX-License-Identifier: MIT
 */
#pragma once
#include <cstdint>

namespace stackchan::overlay {

/**
 * @brief Animation preset IDs.
 *
 * IDs 0-15 are reserved for this system.
 * IDs 16-31 are reserved for future extension.
 */
enum class AnimPreset : uint8_t {
    Static    = 0,   ///< No movement; image is displayed at (x, y) without animation
    Float     = 1,   ///< Gentle vertical sine-wave oscillation
    Bounce    = 2,   ///< |sin| bounce effect (always moves downward from center)
    Spin      = 3,   ///< Continuous Z-axis rotation
    Pulse     = 4,   ///< Scale rhythmically up and down
    Blink     = 5,   ///< Opacity fades in and out
    Orbit     = 6,   ///< Elliptical orbit around the configured (x, y) center
    Shake     = 7,   ///< Rapid X-axis jitter
    Bob       = 8,   ///< Slow vertical oscillation (half the speed of Float)
    Pendulum  = 9,   ///< X-axis pendulum swing
    Heartbeat = 10,  ///< Double-pulse scale effect (like a heartbeat)
    SlideInL  = 11,  ///< Slide in from the left edge
    SlideInR  = 12,  ///< Slide in from the right edge
    SlideInT  = 13,  ///< Slide in from the top edge
    SlideInB  = 14,  ///< Slide in from the bottom edge
    PopIn     = 15,  ///< Scale from 0 to full size (ease-out)
};

/**
 * @brief Lifetime: the caller is responsible for calling requestDestroy() or removeDecorator().
 * Typical use: display while an RFID tag is present.
 */
constexpr uint32_t kLifetimeManaged = 0;

/**
 * @brief Lifetime: the decorator lives indefinitely until explicitly removed.
 */
constexpr uint32_t kLifetimeForever = 0xFFFFFFFF;

/**
 * @brief Full display configuration for an overlay image.
 */
struct OverlayConfig {
    /// Animation preset
    AnimPreset preset = AnimPreset::Static;

    /// Animation speed (0-255, 128 = 1.0×, 255 ≈ 2.0×, 0 ≈ stop)
    uint8_t speed = 128;

    /// X offset from screen center in pixels (-128 to +127).
    /// Positive = right, negative = left.
    int8_t x = 0;

    /// Y offset from screen center in pixels (-128 to +127).
    /// Positive = down, negative = up.
    int8_t y = 0;

    /// Animation amplitude.
    /// For position-based animations: pixel range of movement.
    /// For scale-based animations: LVGL scale variation (256 = 1.0×).
    uint8_t amplitude = 64;

    /// Base image scale (0-255, 128 = 1.0×, 255 ≈ 2.0×).
    uint8_t scale = 128;

    /// Layer order: 0 = in front of the face, 1 = behind the face.
    uint8_t layer = 0;

    /// Display lifetime in milliseconds.
    /// Use kLifetimeManaged (0) or kLifetimeForever (0xFFFFFFFF) for special behaviors.
    uint32_t lifetimeMs = kLifetimeForever;
};

}  // namespace stackchan::overlay
