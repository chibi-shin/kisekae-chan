/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 * SPDX-FileCopyrightText: 2026 chibi-shin
 *
 * SPDX-License-Identifier: MIT
 */
#include "overlay_display_decorator.h"
#include <stackchan/rfid/tag_format.h>
#include <hal/hal.h>
#include <mooncake_log.h>
#include <cmath>

using namespace uitk;
using namespace uitk::lvgl_cpp;
using namespace stackchan::avatar;

namespace stackchan::overlay {

static constexpr float kTwoPi    = 6.28318530718f;
static constexpr int kScreenW    = 320;
static constexpr int kScreenH    = 240;
static constexpr int kScale      = rfid::kScreenScale;  // 5
static constexpr float kFeedBase = 60.0f;               // px/sec at speed 128

// ---------------------------------------------------------------------------
// Construction
// ---------------------------------------------------------------------------

OverlayDisplayDecorator::OverlayDisplayDecorator(lv_obj_t* parent, const OverlayImage& image,
                                                 const OverlayConfig& config)
    : _image(image), _config(config)
{
    _base_x    = (int)_config.origin_x * kScale;
    _base_y    = (int)_config.origin_y * kScale;
    _content_w = (int)_image.width * kScale;
    _content_h = (int)_image.height * kScale;
    // Seed the per-instance PRNG so random effects on different layers/tags do
    // not move in lock-step.
    _rng = 0x9E3779B9u ^ ((uint32_t)(uintptr_t)this * 2654435761u) ^ (uint32_t)config.fxFlags;
    if (_rng == 0) _rng = 0x2545F491u;
    buildArgbBuffer();
    createWidget(parent);
}

float OverlayDisplayDecorator::rngf()
{
    _rng ^= _rng << 13;
    _rng ^= _rng >> 17;
    _rng ^= _rng << 5;
    return (float)(_rng & 0x00FFFFFFu) / (float)0x01000000u;  // [0,1)
}

OverlayDisplayDecorator::~OverlayDisplayDecorator() = default;

void OverlayDisplayDecorator::buildArgbBuffer()
{
    const int w = _image.width;
    const int h = _image.height;
    _argb_buf.assign((size_t)w * h * 4, 0);

    for (int y = 0; y < h; ++y) {
        for (int x = 0; x < w; ++x) {
            Color c            = _image.getPixelColor(x, y);
            size_t off         = ((size_t)y * w + x) * 4;
            _argb_buf[off]     = c.b;  // LVGL ARGB8888 little-endian: B G R A
            _argb_buf[off + 1] = c.g;
            _argb_buf[off + 2] = c.r;
            _argb_buf[off + 3] = c.a;
        }
    }

    _img_dsc.header.magic      = LV_IMAGE_HEADER_MAGIC;
    _img_dsc.header.cf         = LV_COLOR_FORMAT_ARGB8888;
    _img_dsc.header.flags      = 0;
    _img_dsc.header.w          = (uint32_t)w;
    _img_dsc.header.h          = (uint32_t)h;
    _img_dsc.header.stride     = (uint32_t)w * 4;
    _img_dsc.header.reserved_2 = 0;
    _img_dsc.data_size         = (uint32_t)w * h * 4;
    _img_dsc.data              = _argb_buf.data();
    _img_dsc.reserved          = nullptr;
}

void OverlayDisplayDecorator::createWidget(lv_obj_t* parent)
{
    _widget = std::make_unique<Image>(parent);
    _widget->setSrc(&_img_dsc);

    // Display the trimmed bbox at kScale× via STRETCH, with anti-aliasing off so
    // each logical pixel stays a crisp kScale×kScale block (nearest-neighbor).
    _widget->setAlign(LV_ALIGN_TOP_LEFT);
    _widget->setSize(_content_w, _content_h);
    _widget->setPos(_base_x, _base_y);
    lv_image_set_inner_align(_widget->get(), LV_IMAGE_ALIGN_STRETCH);
    lv_image_set_antialias(_widget->get(), false);

    // Rotation / scale effects pivot about the content center.
    lv_obj_set_style_transform_pivot_x(_widget->get(), _content_w / 2, LV_PART_MAIN);
    lv_obj_set_style_transform_pivot_y(_widget->get(), _content_h / 2, LV_PART_MAIN);
}

// ---------------------------------------------------------------------------
// Update / animation
// ---------------------------------------------------------------------------

void OverlayDisplayDecorator::_update()
{
    uint32_t now = GetHAL().millis();
    if (!_started) {
        _started  = true;
        _start_ms = now;
    }

    if (_remove_requested) {
        requestDestroy();
        return;
    }

    uint32_t elapsed = now - _start_ms;

    if (_config.lifetimeMs != kLifetimeManaged && _config.lifetimeMs != kLifetimeForever) {
        if (elapsed >= _config.lifetimeMs) {
            requestDestroy();
            return;
        }
    }

    applyAnimation(elapsed);
}

void OverlayDisplayDecorator::applyAnimation(uint32_t elapsedMs)
{
    const float t     = (float)elapsedMs / 1000.0f;
    const float f     = _config.speed / 128.0f;  // 1.0 at speed 128
    const uint8_t fx  = _config.fxFlags;
    const uint8_t en  = fx & 0x0f;               // enable bits
    const uint8_t rnd = (fx >> kFxRandomShift) & 0x0f;  // random bits

    // ── 1. Movement: a single travel preset sets the base position. ─────────
    float posX = (float)_base_x;
    float posY = (float)_base_y;
    const float pxPerSec = f * kFeedBase;
    switch (_config.move) {
        case Move::None: break;
        case Move::FeedL: {  // marquee, wraps across the screen (電光掲示板)
            const float range = (float)(kScreenW + _content_w);
            posX = (float)kScreenW - fmodf(t * pxPerSec, range);
            break;
        }
        case Move::FeedR: {
            const float range = (float)(kScreenW + _content_w);
            posX = -(float)_content_w + fmodf(t * pxPerSec, range);
            break;
        }
        case Move::FeedU: {
            const float range = (float)(kScreenH + _content_h);
            posY = (float)kScreenH - fmodf(t * pxPerSec, range);
            break;
        }
        case Move::FeedD: {
            const float range = (float)(kScreenH + _content_h);
            posY = -(float)_content_h + fmodf(t * pxPerSec, range);
            break;
        }
    }

    // ── 2. Re-roll random values once per tick (faster speed → quicker ticks). ─
    if (rnd) {
        uint32_t now = _start_ms + elapsedMs;
        if (now >= _rnd_next_ms) {
            const float kShakeAmp = 1.4f * kScale;  // px
            _rnd_blink_on  = rngf() > 0.35f;
            _rnd_shake_x   = (rngf() * 2.0f - 1.0f) * kShakeAmp;
            _rnd_shake_y   = (rngf() * 2.0f - 1.0f) * kShakeAmp;
            _rnd_angle_deg = rngf() * 360.0f;
            _rnd_scale     = 1.0f + (rngf() * 2.0f - 1.0f) * 0.25f;
            uint32_t interval = (uint32_t)(150.0f / (f + 0.2f));  // ms
            if (interval < 30) interval = 30;
            _rnd_next_ms = now + interval;
        }
    }

    // ── 3. Composable effects: each drives a distinct display property. ─────
    uint8_t opa     = 255;
    int32_t angle   = 0;    // 0.1° units for LVGL
    int32_t scale   = 256;  // 256 = 1.0×

    if (en & kFxBlink) {
        if (rnd & kFxBlink) {
            opa = _rnd_blink_on ? 255 : 40;
        } else {
            const float freq = f * 0.5f;  // 0–1 Hz around speed 128
            opa = (uint8_t)(127 + 127 * sinf(kTwoPi * freq * t));
        }
    }
    if (en & kFxShake) {
        if (rnd & kFxShake) {
            posX += _rnd_shake_x;
            posY += _rnd_shake_y;
        } else {
            const float amp = 1.4f * kScale;
            const float w   = kTwoPi * f * 2.0f;  // ~2 Hz at speed 128
            posX += amp * sinf(w * t);
            posY += amp * sinf(w * t * 1.3f + 1.0f);
        }
    }
    if (en & kFxRotate) {
        if (rnd & kFxRotate) {
            angle = (int32_t)(_rnd_angle_deg * 10.0f);
        } else {
            const float degPerSec = f * 90.0f;  // 90°/s at speed 128
            angle = ((int32_t)(degPerSec * t * 10.0f)) % 3600;
        }
    }
    if (en & kFxScale) {
        float sc;
        if (rnd & kFxScale) {
            sc = _rnd_scale;
        } else {
            const float w = kTwoPi * f * 1.0f;  // ~1 Hz pulse
            sc = 1.0f + 0.22f * sinf(w * t);
        }
        scale = (int32_t)(256.0f * sc);
    }

    // ── 4. Apply. Properties not driven by an enabled effect stay at default. ─
    _widget->setPos((int)posX, (int)posY);
    lv_obj_set_style_opa(_widget->get(), opa, LV_PART_MAIN);
    lv_obj_set_style_transform_rotation(_widget->get(), angle, LV_PART_MAIN);
    lv_obj_set_style_transform_scale_x(_widget->get(), scale, LV_PART_MAIN);
    lv_obj_set_style_transform_scale_y(_widget->get(), scale, LV_PART_MAIN);
}

}  // namespace stackchan::overlay
