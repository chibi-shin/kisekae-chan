/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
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
#include <esp_random.h>
#include <memory>
#include <string>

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

        // If the tag carries a message, let the AI agent react to it. This is a
        // no-op outside AI.Agent mode (no LLM in the Avatar app). Keep the prompt
        // short: the server treats this via the wake-word "detect" channel, which
        // rejects long texts.
        if (!pt.text.empty()) {
            // Trim trailing whitespace/control bytes (older tags may carry stray
            // newlines). Safe for UTF-8: these are all single bytes < 0x80.
            std::string msg = pt.text;
            while (!msg.empty() && static_cast<unsigned char>(msg.back()) <= 0x20) {
                msg.pop_back();
            }
            if (!msg.empty()) {
                // Vary the instruction so the AI doesn't repeat the exact same
                // reply every time (the server's sampling is fixed; the prompt is
                // the only lever we have). Keep each phrasing short.
                static const char* const kStyles[] = {
                    "」に短く反応して", "」に一言！",   "」にツッコんで",
                    "」の感想を短く",   "」を見てどう？", "」にノリツッコミして",
                };
                const char* style = kStyles[esp_random() % (sizeof(kStyles) / sizeof(kStyles[0]))];
                const std::string framed = "「" + msg + style;

                mclog::tagInfo(_tag, "tag text -> AI: {}", msg);
                hal_bridge::xiaozhi_invoke_text(framed);
            }
        }
    });

    GetHAL().onRfidTagRemoved.connect([this]() {
        LvglLockGuard lock;
        clearDecorators();
    });
}

}  // namespace stackchan::overlay
