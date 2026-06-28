/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 *
 * SPDX-License-Identifier: MIT
 */
#include "rfid_overlay_controller.h"
#include "overlay_display_decorator.h"
#include <hal/hal.h>
#include <stackchan/stackchan.h>
#include <stackchan/rfid/tag_parser.h>
#include <smooth_lvgl.hpp>
#include <mooncake_log.h>
#include <memory>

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
    });

    GetHAL().onRfidTagRemoved.connect([this]() {
        LvglLockGuard lock;
        clearDecorators();
    });
}

}  // namespace stackchan::overlay
