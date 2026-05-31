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
     * @param parent          LVGL parent object (typically lv_screen_active())
     * @param image           Palette-indexed bitmap to render (SCT1)
     * @param config          Display position, animation, and lifetime settings
     * @param debug_fullscreen When true, stretches the image to fill 320x240 (debug only)
     */
    OverlayDisplayDecorator(lv_obj_t* parent, const OverlayImage& image, const OverlayConfig& config,
                            bool debug_fullscreen = false);

    /**
     * @param parent          LVGL parent object (typically lv_screen_active())
     * @param frames          Pre-rendered ARGB8888 frames from the SCT2 vector renderer
     * @param config          Display position, animation, and lifetime settings
     * @param debug_fullscreen When true, stretches the first frame to fill 320x240 (debug only)
     */
    OverlayDisplayDecorator(lv_obj_t* parent, std::vector<RenderedFrame> frames, const OverlayConfig& config,
                            bool debug_fullscreen = false);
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
    // SCT1 raster path
    void buildArgbBuffer();
    void createWidget(lv_obj_t* parent);

    // SCT2 vector path
    void buildFrameDescriptors();
    void createVectorWidget(lv_obj_t* parent);

    // Shared
    void applyAnimation(uint32_t elapsedMs);
    static uint32_t toLvglScale(uint8_t configScale);

    OverlayImage _image;
    OverlayConfig _config;

    // SCT1: single ARGB8888 buffer
    std::vector<uint8_t> _argb_buf;
    lv_image_dsc_t _img_dsc = {};

    // SCT2: pre-rendered multi-frame support
    std::vector<RenderedFrame> _frames;       ///< Moved-in from VectorRenderer output
    std::vector<lv_image_dsc_t> _frame_dscs;  ///< LVGL descriptors (one per frame)
    size_t _cur_frame        = 0;
    uint32_t _frame_start_ms = 0;
    bool _is_multiframe      = false;

    std::unique_ptr<uitk::lvgl_cpp::Image> _widget;

    uint32_t _start_ms     = 0;
    bool _started          = false;
    bool _remove_requested = false;
    bool _slide_settled    = false;
    bool _debug_fullscreen = false;

};  // class OverlayDisplayDecorator

}  // namespace stackchan::overlay
