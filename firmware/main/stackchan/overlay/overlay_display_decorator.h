/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 * SPDX-FileCopyrightText: 2026 chibi-shin
 *
 * SPDX-License-Identifier: MIT
 */
#pragma once
#include "overlay_image.h"
#include "overlay_config.h"
#include <stackchan/avatar/avatar/decorator.h>
#include <lvgl.h>
#include <smooth_lvgl.hpp>
#include <memory>
#include <vector>

namespace stackchan::overlay {

/**
 * @brief Renders one SCT3 pixel-art layer on the face using LVGL.
 *
 * The source bitmap is the trimmed bounding box; it is displayed at
 * kScreenScale× (nearest-neighbor, no anti-aliasing) and positioned at
 * (origin_x*5, origin_y*5) from the top-left of the screen. A single travel
 * preset (move) plus any combination of composable effects (blink / shake /
 * rotate / scale), each periodic or random, are applied on top every frame.
 *
 * Inherits from avatar::Decorator so it plugs into the Avatar decorator pool
 * (avatar.addDecorator / avatar.removeDecorator).
 */
class OverlayDisplayDecorator : public avatar::Decorator {
public:
    /**
     * @param parent  LVGL parent (typically lv_screen_active(), 320×240)
     * @param image   Palette-indexed bitmap (trimmed bbox) to render
     * @param config  Position (origin), effect, and lifetime settings
     */
    OverlayDisplayDecorator(lv_obj_t* parent, const OverlayImage& image, const OverlayConfig& config);
    ~OverlayDisplayDecorator();

    /// Called every frame by the Avatar update loop.
    void _update() override;

    /// Request removal at the next update. Safe to call from any thread.
    void markForRemoval()
    {
        _remove_requested = true;
    }

private:
    void buildArgbBuffer();
    void createWidget(lv_obj_t* parent);
    void applyAnimation(uint32_t elapsedMs);

    OverlayImage _image;
    OverlayConfig _config;

    std::vector<uint8_t> _argb_buf;  ///< native-size ARGB8888 (BGRA bytes)
    lv_image_dsc_t _img_dsc = {};
    std::unique_ptr<uitk::lvgl_cpp::Image> _widget;

    int _base_x    = 0;  ///< origin_x * kScreenScale (screen px)
    int _base_y    = 0;  ///< origin_y * kScreenScale
    int _content_w = 0;  ///< width  * kScreenScale
    int _content_h = 0;  ///< height * kScreenScale

    uint32_t _start_ms     = 0;
    bool _started          = false;
    bool _remove_requested = false;

    // ── random-effect state ────────────────────────────────────────────────
    // Random effects hold a value that is re-rolled every tick (interval scaled
    // by speed) and held in between, so motion looks discrete/jittery rather
    // than smooth. Periodic effects ignore these and use sin/linear of time.
    uint32_t _rng        = 0x2545F491;  ///< xorshift32 state (seeded per instance)
    uint32_t _rnd_next_ms = 0;          ///< next re-roll time
    bool _rnd_blink_on   = true;
    float _rnd_shake_x   = 0.0f;
    float _rnd_shake_y   = 0.0f;
    float _rnd_angle_deg = 0.0f;
    float _rnd_scale     = 1.0f;

    /// xorshift32 → float in [0,1).
    float rngf();

};  // class OverlayDisplayDecorator

}  // namespace stackchan::overlay
