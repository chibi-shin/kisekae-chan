/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 *
 * SPDX-License-Identifier: MIT
 */
#include "overlay_display_decorator.h"
#include <hal/hal.h>
#include <mooncake_log.h>
#include <cmath>
#include <algorithm>

using namespace uitk;
using namespace uitk::lvgl_cpp;
using namespace stackchan::avatar;

namespace stackchan::overlay {

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

static constexpr float kTwoPi          = 6.28318530718f;
static constexpr float kSlideInTimeSec = 0.5f;  // slide-in duration (seconds)
static constexpr float kPopInTimeSec   = 0.3f;  // pop-in duration (seconds)
static constexpr int kShakeRange       = 4;     // base shake pixel range

// ---------------------------------------------------------------------------
// Constructor / Destructor
// ---------------------------------------------------------------------------

OverlayDisplayDecorator::OverlayDisplayDecorator(lv_obj_t* parent, const OverlayImage& image,
                                                 const OverlayConfig& config, bool debug_fullscreen)
    : _image(image), _config(config), _debug_fullscreen(debug_fullscreen)
{
    buildArgbBuffer();
    createWidget(parent);
}

OverlayDisplayDecorator::OverlayDisplayDecorator(lv_obj_t* parent, std::vector<RenderedFrame> frames,
                                                 const OverlayConfig& config, bool debug_fullscreen)
    : _config(config), _frames(std::move(frames)), _is_multiframe(true), _debug_fullscreen(debug_fullscreen)
{
    if (!_frames.empty()) {
        buildFrameDescriptors();
        createVectorWidget(parent);
    }
}

OverlayDisplayDecorator::~OverlayDisplayDecorator()
{
    // _widget unique_ptr destructs first, which calls lv_obj_del internally.
    // _argb_buf destructs next; the LVGL object is already gone so no dangling pointer.
}

// ---------------------------------------------------------------------------
// Internal setup
// ---------------------------------------------------------------------------

void OverlayDisplayDecorator::buildArgbBuffer()
{
    const int w = _image.width;
    const int h = _image.height;
    _argb_buf.assign((size_t)w * h * 4, 0);

    for (int y = 0; y < h; ++y) {
        for (int x = 0; x < w; ++x) {
            Color c = _image.getPixelColor(x, y);
            // LVGL ARGB8888 in memory (little-endian): B G R A
            size_t off         = ((size_t)y * w + x) * 4;
            _argb_buf[off]     = c.b;
            _argb_buf[off + 1] = c.g;
            _argb_buf[off + 2] = c.r;
            _argb_buf[off + 3] = c.a;
        }
    }

    // Fill lv_image_dsc_t header
    _img_dsc.header.magic      = LV_IMAGE_HEADER_MAGIC;
    _img_dsc.header.cf         = LV_COLOR_FORMAT_ARGB8888;
    _img_dsc.header.flags      = 0;
    _img_dsc.header.w          = (uint32_t)_image.width;
    _img_dsc.header.h          = (uint32_t)_image.height;
    _img_dsc.header.stride     = (uint32_t)_image.width * 4;
    _img_dsc.header.reserved_2 = 0;
    _img_dsc.data_size         = (uint32_t)_image.width * _image.height * 4;
    _img_dsc.data              = _argb_buf.data();
    _img_dsc.reserved          = nullptr;
}

void OverlayDisplayDecorator::createWidget(lv_obj_t* parent)
{
    _widget = std::make_unique<Image>(parent);
    _widget->setSrc(&_img_dsc);

    if (_debug_fullscreen) {
        // Debug: stretch to fill the parent (screen) exactly.
        // Give the object the full screen size and let LVGL stretch the source into it.
        // This sizes the object's box to 320x240 (avoiding the transform-clip issue that
        // limited lv_image_set_scale_x/y to the top-left quarter).
        int32_t screen_w = lv_obj_get_width(parent);
        int32_t screen_h = lv_obj_get_height(parent);
        mclog::tagInfo("ODD", "[SCT1 fullscreen] img={}x{}  screen={}x{}", (int)_image.width, (int)_image.height,
                       (int)screen_w, (int)screen_h);
        _widget->setAlign(LV_ALIGN_TOP_LEFT);
        _widget->setPos(0, 0);
        _widget->setSize(screen_w, screen_h);
        lv_image_set_inner_align(_widget->get(), LV_IMAGE_ALIGN_STRETCH);
    } else {
        _widget->setAlign(LV_ALIGN_CENTER);
        _widget->setPos(_config.x, _config.y);
        _widget->setTransformPivot(_image.width / 2, _image.height / 2);
        uint32_t baseScale = toLvglScale(_config.scale);
        lv_image_set_scale(_widget->get(), baseScale);
    }
}

// ---------------------------------------------------------------------------
// SCT2 vector frame setup
// ---------------------------------------------------------------------------

void OverlayDisplayDecorator::buildFrameDescriptors()
{
    _frame_dscs.resize(_frames.size());
    for (size_t i = 0; i < _frames.size(); ++i) {
        const auto& f       = _frames[i];
        auto& d             = _frame_dscs[i];
        d.header.magic      = LV_IMAGE_HEADER_MAGIC;
        d.header.cf         = LV_COLOR_FORMAT_ARGB8888;
        d.header.flags      = 0;
        d.header.w          = f.width;
        d.header.h          = f.height;
        d.header.stride     = static_cast<uint32_t>(f.width) * 4;
        d.header.reserved_2 = 0;
        d.data_size         = static_cast<uint32_t>(f.width) * f.height * 4;
        d.data              = f.argb_buf.data();
        d.reserved          = nullptr;
    }
}

void OverlayDisplayDecorator::createVectorWidget(lv_obj_t* parent)
{
    if (_frame_dscs.empty()) return;
    _widget = std::make_unique<Image>(parent);
    _widget->setSrc(&_frame_dscs[0]);

    if (_debug_fullscreen) {
        int32_t screen_w = lv_obj_get_width(parent);
        int32_t screen_h = lv_obj_get_height(parent);
        mclog::tagInfo("ODD", "[SCT2 fullscreen] frame={}x{}  screen={}x{}", (int)_frames[0].width,
                       (int)_frames[0].height, (int)screen_w, (int)screen_h);
        _widget->setAlign(LV_ALIGN_TOP_LEFT);
        _widget->setPos(0, 0);
        _widget->setSize(screen_w, screen_h);
        lv_image_set_inner_align(_widget->get(), LV_IMAGE_ALIGN_STRETCH);
    } else {
        _widget->setAlign(LV_ALIGN_CENTER);
        _widget->setPos(_config.x, _config.y);
        _widget->setTransformPivot(_frames[0].width / 2, _frames[0].height / 2);
        lv_image_set_scale(_widget->get(), toLvglScale(_config.scale));
    }
}

// ---------------------------------------------------------------------------
// Frame update
// ---------------------------------------------------------------------------

void OverlayDisplayDecorator::_update()
{
    uint32_t now = GetHAL().millis();

    // Initialization: record start time on first call
    if (!_started) {
        _started        = true;
        _start_ms       = now;
        _frame_start_ms = now;
    }

    // External removal request
    if (_remove_requested) {
        requestDestroy();
        return;
    }

    uint32_t elapsed = now - _start_ms;

    // Timed lifetime check (only when lifetimeMs is a real duration)
    if (_config.lifetimeMs != kLifetimeManaged && _config.lifetimeMs != kLifetimeForever) {
        if (elapsed >= _config.lifetimeMs) {
            requestDestroy();
            return;
        }
    }

    // SCT2: advance frame when the current frame's duration has elapsed
    if (_is_multiframe && _frames.size() > 1) {
        uint32_t frameDur = _frames[_cur_frame].duration_ms;
        if (frameDur > 0 && (now - _frame_start_ms) >= frameDur) {
            _cur_frame      = (_cur_frame + 1) % _frames.size();
            _frame_start_ms = now;
            _widget->setSrc(&_frame_dscs[_cur_frame]);
        }
    }

    applyAnimation(elapsed);
}

// ---------------------------------------------------------------------------
// Animation
// ---------------------------------------------------------------------------

void OverlayDisplayDecorator::applyAnimation(uint32_t elapsedMs)
{
    // Debug fullscreen mode: skip all animation – do not overwrite the scale we set.
    if (_debug_fullscreen) return;

    const float t    = (float)elapsedMs / 1000.0f;
    const float freq = (_config.speed / 128.0f) * 0.5f;  // Hz (0–1 Hz)
    const float amp  = (float)_config.amplitude;
    const int bx     = _config.x;
    const int by     = _config.y;

    switch (_config.preset) {
        case AnimPreset::Static:
            // Nothing to do – position was set at construction
            break;

        case AnimPreset::Float: {
            float dy = amp * sinf(kTwoPi * freq * t);
            _widget->setPos(bx, by + (int)dy);
            break;
        }

        case AnimPreset::Bounce: {
            float dy = amp * fabsf(sinf(kTwoPi * freq * t));
            _widget->setPos(bx, by + (int)dy);
            break;
        }

        case AnimPreset::Spin: {
            // speed/128 full rotations per second → tenths-of-degree per second
            int angle = (int)((_config.speed / 128.0f) * 3600.0f * t) % 3600;
            _widget->setRotation(angle);
            break;
        }

        case AnimPreset::Pulse: {
            uint32_t base  = toLvglScale(_config.scale);
            int delta      = (int)(amp * sinf(kTwoPi * freq * t));
            uint32_t scale = std::max((uint32_t)1, (uint32_t)((int)base + delta));
            lv_image_set_scale(_widget->get(), scale);
            break;
        }

        case AnimPreset::Blink: {
            uint8_t opa = (uint8_t)(127 + 127 * sinf(kTwoPi * freq * t));
            lv_obj_set_style_opa(_widget->get(), opa, LV_PART_MAIN);
            break;
        }

        case AnimPreset::Orbit: {
            float dx = amp * cosf(kTwoPi * freq * t);
            float dy = (amp / 2.0f) * sinf(kTwoPi * freq * t);
            _widget->setPos(bx + (int)dx, by + (int)dy);
            break;
        }

        case AnimPreset::Shake: {
            // High-frequency random-looking jitter using odd harmonics
            float jitter = (amp / 8.0f) * sinf(kTwoPi * 7.0f * freq * t + 0.3f);
            jitter += (amp / 12.0f) * sinf(kTwoPi * 13.0f * freq * t);
            _widget->setPos(bx + (int)jitter, by);
            break;
        }

        case AnimPreset::Bob: {
            float dy = amp * sinf(kTwoPi * (freq * 0.5f) * t);
            _widget->setPos(bx, by + (int)dy);
            break;
        }

        case AnimPreset::Pendulum: {
            float dx = amp * sinf(kTwoPi * freq * t);
            _widget->setPos(bx + (int)dx, by);
            break;
        }

        case AnimPreset::Heartbeat: {
            // Double-pulse: two rapid pulses per cycle
            float phase   = fmodf(freq * t, 1.0f);  // 0..1 per cycle
            float scale01 = 0.0f;
            if (phase < 0.12f)
                scale01 = phase / 0.12f;
            else if (phase < 0.24f)
                scale01 = 1.0f - (phase - 0.12f) / 0.12f;
            else if (phase < 0.36f)
                scale01 = (phase - 0.24f) / 0.12f;
            else if (phase < 0.48f)
                scale01 = 1.0f - (phase - 0.36f) / 0.12f;
            uint32_t base  = toLvglScale(_config.scale);
            uint32_t scale = std::max((uint32_t)1, (uint32_t)((int)base + (int)(amp * scale01)));
            lv_image_set_scale(_widget->get(), scale);
            break;
        }

        case AnimPreset::SlideInL:
        case AnimPreset::SlideInR:
        case AnimPreset::SlideInT:
        case AnimPreset::SlideInB: {
            if (_slide_settled) break;

            float progress = std::min(t / kSlideInTimeSec, 1.0f);
            // Ease-out cubic: f(t) = 1 - (1-t)^3
            float eased = 1.0f - powf(1.0f - progress, 3.0f);

            int startX = bx, startY = by;
            if (_config.preset == AnimPreset::SlideInL)
                startX = bx - 200;
            else if (_config.preset == AnimPreset::SlideInR)
                startX = bx + 200;
            else if (_config.preset == AnimPreset::SlideInT)
                startY = by - 180;
            else if (_config.preset == AnimPreset::SlideInB)
                startY = by + 180;

            int curX = (int)(startX + (bx - startX) * eased);
            int curY = (int)(startY + (by - startY) * eased);
            _widget->setPos(curX, curY);

            if (progress >= 1.0f) _slide_settled = true;
            break;
        }

        case AnimPreset::PopIn: {
            if (_slide_settled) break;

            float progress = std::min(t / kPopInTimeSec, 1.0f);
            float eased    = 1.0f - powf(1.0f - progress, 3.0f);
            uint32_t base  = toLvglScale(_config.scale);
            uint32_t scale = std::max((uint32_t)1, (uint32_t)(base * eased));
            lv_image_set_scale(_widget->get(), scale);

            if (progress >= 1.0f) _slide_settled = true;
            break;
        }
    }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

uint32_t OverlayDisplayDecorator::toLvglScale(uint8_t configScale)
{
    if (configScale == 0) return 1;
    return (uint32_t)((float)configScale / 128.0f * 256.0f);
}

}  // namespace stackchan::overlay
