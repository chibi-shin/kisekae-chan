/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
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
 * @brief Renders an OverlayImage on the face using LVGL, with built-in animation.
 *
 * Inherits from avatar::Decorator so it plugs directly into the existing
 * Avatar decorator pool (avatar.addDecorator / avatar.removeDecorator).
 *
 * Usage:
 * @code
 *   LvglLockGuard lock;
 *   int id = GetStackChan().avatar().addDecorator(
 *       std::make_unique<OverlayDisplayDecorator>(lv_screen_active(), image, config));
 * @endcode
 *
 * The decorator handles its own animation and lifetime internally.
 * Call markForRemoval() (thread-safe) to request removal from outside.
 */
class OverlayDisplayDecorator : public avatar::Decorator {
public:
    /**
     * @param parent  LVGL parent object (typically lv_screen_active())
     * @param image   Palette-indexed bitmap to render
     * @param config  Display position, animation, and lifetime settings
     */
    OverlayDisplayDecorator(lv_obj_t* parent, const OverlayImage& image, const OverlayConfig& config);
    ~OverlayDisplayDecorator();

    /**
     * @brief Called every frame by the Avatar update loop.
     * Handles animation and lifetime checks.
     */
    void _update() override;

    /**
     * @brief Request removal at the next update. Safe to call from any thread.
     * Used when the image source (e.g. RFID tag) disappears before lifetimeMs expires.
     */
    void markForRemoval()
    {
        _remove_requested = true;
    }

private:
    // Build ARGB8888 pixel buffer from the indexed image (called once in constructor)
    void buildArgbBuffer();

    // Create the LVGL image widget (called once in constructor, inside LVGL lock)
    void createWidget(lv_obj_t* parent);

    // Update position/scale/opacity based on the current animation preset and elapsed time
    void applyAnimation(uint32_t elapsedMs);

    // Convert OverlayConfig::scale (128=1.0x) → LVGL scale (256=1.0x)
    static uint32_t toLvglScale(uint8_t configScale);

    OverlayImage _image;
    OverlayConfig _config;

    // ARGB8888 buffer pointed to by _img_dsc (must outlive the LVGL widget)
    std::vector<uint8_t> _argb_buf;
    lv_image_dsc_t _img_dsc = {};

    std::unique_ptr<uitk::lvgl_cpp::Image> _widget;

    uint32_t _start_ms     = 0;
    bool _started          = false;
    bool _remove_requested = false;
    bool _slide_settled    = false;  ///< True once a SlideIn animation finishes
};

}  // namespace stackchan::overlay
