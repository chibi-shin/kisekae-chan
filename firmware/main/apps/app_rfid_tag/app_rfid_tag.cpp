/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 *
 * SPDX-License-Identifier: MIT
 */
#include "app_rfid_tag.h"
#include <stackchan/rfid/rfid_manager.h>
#include <stackchan/overlay/overlay.h>
#include <stackchan/stackchan.h>
#include <apps/common/toast/toast.h>
#include <hal/hal.h>
#include <mooncake_log.h>

using namespace stackchan::rfid;
using namespace stackchan::overlay;

// ---------------------------------------------------------------------------
// AppAbility overrides
// ---------------------------------------------------------------------------

AppRfidTag::AppRfidTag()
{
    setAppInfo().name = "RFID Tag Overlay";
}

void AppRfidTag::onCreate()
{
    mclog::tagInfo(getAppInfo().name, "onCreate");
}

void AppRfidTag::onOpen()
{
    mclog::tagInfo(getAppInfo().name, "onOpen");

    // Initialise the RFID reader (no-op if already initialised)
    GetRfidManager().init();

    // Connect signals ---------------------------------------------------

    _conn_detected = GetRfidManager().onTagDetected.connect([this](const ParsedTag& pt) {
        mclog::tagInfo(getAppInfo().name, "onTagDetected handler");

        // Remove any previously active decorator
        if (_decorator_id >= 0) {
            LvglLockGuard lock;
            GetStackChan().avatar().removeDecorator(_decorator_id);
            _decorator_id = -1;
        }

        // Create and register new decorator under LVGL lock
        {
            LvglLockGuard lock;
            auto dec      = std::make_unique<OverlayDisplayDecorator>(lv_screen_active(), pt.image, pt.config);
            _decorator_id = GetStackChan().avatar().addDecorator(std::move(dec));
        }
        mclog::tagInfo(getAppInfo().name, "Decorator added, id={}", _decorator_id);
    });

    _conn_raw = GetRfidManager().onTagRawDetected.connect([this]() {
        mclog::tagInfo(getAppInfo().name, "onTagRawDetected \u2013 non-SCTagFormat tag");
        view::pop_a_toast("NFC \u30bf\u30b0\u691c\u51fa (\u672a\u5bfe\u5fdc\u5f62\u5f0f)", view::ToastType::Info, 2000);
    });

    _conn_removed = GetRfidManager().onTagRemoved.connect([this]() {
        mclog::tagInfo(getAppInfo().name, "onTagRemoved handler");

        if (_decorator_id >= 0) {
            // Only remove immediately when lifetime is kLifetimeManaged.
            // For other lifetime modes the decorator handles its own expiry.
            // We signal the decorator to remove itself gracefully.
            // Because OverlayDisplayDecorator::markForRemoval() is safe to call
            // without LVGL lock, we can do it here directly from the RFID task.
            // The decorator will call requestDestroy() on the next _update() tick.
            //
            // (For non-managed lifetimes the decorator already manages its own
            //  expiry; we do nothing to avoid a double-free.)
        }
        // Reset our handle regardless – if the lifetime is managed the decorator
        // will self-destruct; if not it will live on until it expires.
        _decorator_id = -1;
    });
}

void AppRfidTag::onRunning()
{
    // All logic is driven by the RFID polling task via signals.
    // No per-frame work needed here.
}

void AppRfidTag::onClose()
{
    mclog::tagInfo(getAppInfo().name, "onClose");

    // Disconnect signal handlers
    GetRfidManager().onTagDetected.disconnect(_conn_detected);
    GetRfidManager().onTagRemoved.disconnect(_conn_removed);
    GetRfidManager().onTagRawDetected.disconnect(_conn_raw);
    _conn_detected = -1;
    _conn_removed  = -1;
    _conn_raw      = -1;

    // Remove active decorator if present
    if (_decorator_id >= 0) {
        LvglLockGuard lock;
        GetStackChan().avatar().removeDecorator(_decorator_id);
        _decorator_id = -1;
    }
}
