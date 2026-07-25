/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 * SPDX-FileCopyrightText: 2026 chibi-shin
 *
 * SPDX-License-Identifier: MIT
 */
#include "rfid_overlay_controller.h"
#include "overlay_display_decorator.h"
#include <hal/hal.h>
#include <hal/board/hal_bridge.h>
#include <stackchan/stackchan.h>
#include <stackchan/rfid/tag_parser.h>
#include <smooth_lvgl.hpp>
#include <mooncake_log.h>
#include <algorithm>
#include <memory>
#include <string>
#include <vector>

namespace stackchan::overlay {

static const std::string_view _tag = "RfidOverlay";

RfidOverlayController& GetRfidOverlayController()
{
    static RfidOverlayController instance;
    return instance;
}

void RfidOverlayController::clearDecorators()
{
    if (!GetStackChan().hasAvatar()) {
        _decorator_ids.clear();
        return;
    }
    for (int id : _decorator_ids) {
        if (id >= 0) GetStackChan().avatar().removeDecorator(id);
    }
    _decorator_ids.clear();
}

bool RfidOverlayController::clearLedPattern()
{
    if (_led_modifier_id < 0) return false;
    // The modifier pool reuses ids and other code may clearModifiers() while a
    // tag is held (e.g. app switch), so only remove if the slot still holds our
    // modifier instance.
    bool was_ours = GetStackChan().getModifier(_led_modifier_id) == _led_modifier;
    if (was_ours) GetStackChan().removeModifier(_led_modifier_id);
    _led_modifier_id = -1;
    _led_modifier    = nullptr;
    return was_ours;
}

void RfidOverlayController::ensureConnected()
{
    if (_connected) return;
    _connected = true;

    GetHAL().onRfidTagDetected.connect([this](const stackchan::rfid::ParsedTag& pt) {
        LvglLockGuard lock;
        clearDecorators();
        if (!GetStackChan().hasAvatar()) return;

        for (const auto& layer : pt.layers) {
            auto dec = std::make_unique<OverlayDisplayDecorator>(lv_screen_active(), layer.image, layer.config);
            int id   = GetStackChan().avatar().addDecorator(std::move(dec));
            _decorator_ids.push_back(id);
        }
        mclog::tagInfo(_tag, "spawned {} overlay layer(s)", _decorator_ids.size());

        // Drive the neon LEDs from the tag while it is held. Default (no LED
        // block) is a random twinkle through the artwork's palette; the block
        // can pick a structured pattern (alternate = railroad-crossing look,
        // blink, static, breath, off), a speed, and per-side colors. The
        // modifier re-drives the LEDs on every phase change, so even if a
        // face-animation keyframe overrides them the pattern comes right back.
        clearLedPattern();
        {
            using PM = NeonPatternModifier;

            // All layers share one palette; dedupe its opaque colors in order.
            const auto& pal = pt.layers.front().image.palette;
            std::vector<uint32_t> pool;
            for (size_t i = 1; i < pal.size(); ++i) {  // index 0 is transparent
                uint32_t hex = ((uint32_t)pal[i].r << 16) | ((uint32_t)pal[i].g << 8) | pal[i].b;
                if (pal[i].a > 0 && std::find(pool.begin(), pool.end(), hex) == pool.end()) {
                    pool.push_back(hex);
                }
            }

            const rfid::TagLedEffect led = pt.led.value_or(rfid::TagLedEffect{});
            PM::Pattern pattern;
            switch (led.pattern) {
                case rfid::LedPattern::Alternate: pattern = PM::Pattern::Alternate; break;
                case rfid::LedPattern::Blink:     pattern = PM::Pattern::Blink;     break;
                case rfid::LedPattern::Static:    pattern = PM::Pattern::Static;    break;
                case rfid::LedPattern::Breath:    pattern = PM::Pattern::Breath;    break;
                case rfid::LedPattern::Off:       pattern = PM::Pattern::Off;       break;
                default:                          pattern = PM::Pattern::Twinkle;   break;
            }

            // Color byte → this side's color pool. Auto follows the artwork:
            // the whole palette for twinkle, its Nth color for the others.
            auto resolve = [&](uint8_t colorByte, size_t autoIdx) -> std::vector<uint32_t> {
                if (colorByte == rfid::kLedColorOff) return {};
                if (colorByte != rfid::kLedColorAuto && colorByte < pal.size() && pal[colorByte].a > 0) {
                    const auto& c = pal[colorByte];
                    return {((uint32_t)c.r << 16) | ((uint32_t)c.g << 8) | c.b};
                }
                if (pattern == PM::Pattern::Twinkle) return pool;
                if (pool.empty()) return {};
                return {pool[autoIdx % pool.size()]};
            };
            std::vector<uint32_t> left_pool  = resolve(led.color_l, 0);
            std::vector<uint32_t> right_pool = resolve(led.color_r, 1);

            if (!left_pool.empty() || !right_pool.empty() || pattern == PM::Pattern::Off) {
                auto mod = std::make_unique<PM>(pattern, led.speed, std::move(left_pool),
                                                std::move(right_pool));
                _led_modifier    = mod.get();
                _led_modifier_id = GetStackChan().addModifier(std::move(mod));
            }
        }

        // If the tag carries a message, let the AI agent react to it. This is a
        // no-op outside AI.Agent mode (no LLM in the Avatar app). The text is
        // sent through verbatim as the prompt, so whatever is written on the tag
        // *is* the instruction (easier to author than a fixed frame). Keep it
        // short: the server's wake-word "detect" channel rejects long texts.
        if (!pt.text.empty()) {
            // Trim trailing whitespace/control bytes (older tags may carry stray
            // newlines). Safe for UTF-8: these are all single bytes < 0x80.
            std::string msg = pt.text;
            while (!msg.empty() && static_cast<unsigned char>(msg.back()) <= 0x20) {
                msg.pop_back();
            }
            if (!msg.empty()) {
                mclog::tagInfo(_tag, "tag text -> AI: {}", msg);
                hal_bridge::xiaozhi_invoke_text(msg);
            }
        }
    });

    GetHAL().onRfidTagRemoved.connect([this]() {
        LvglLockGuard lock;
        clearDecorators();
        // Stop the LED pattern and fade the body glow out with the art.
        if (clearLedPattern()) {
            GetStackChan().leftNeonLight().setColor(0, 0, 0);
            GetStackChan().rightNeonLight().setColor(0, 0, 0);
        }
    });
}

}  // namespace stackchan::overlay
