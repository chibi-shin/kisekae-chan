/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 *
 * SPDX-License-Identifier: MIT
 */
#pragma once
#include <mooncake.h>
#include <memory>

/**
 * @brief Mooncake application that bridges the RFID reader to the Overlay display layer.
 *
 * Lifecycle:
 *  - onCreate : registered with the app framework
 *  - onOpen   : initialises the RFID manager and connects signals
 *  - onRunning: forwards control to the existing update loop (no-op – all work
 *               is done in the polling task and signal handlers)
 *  - onClose  : disconnects signals and removes any active overlay decorator
 *
 * This app runs silently alongside other apps; it does not own the avatar
 * or drive the main rendering loop.
 */
class AppRfidTag : public mooncake::AppAbility {
public:
    AppRfidTag();
    void onCreate() override;
    void onOpen() override;
    void onRunning() override;
    void onClose() override;

private:
    int _decorator_id = -1;  ///< Handle returned by avatar().addDecorator(), -1 if none active

    // Connection handles for signal disconnection on close
    int _conn_detected = -1;
    int _conn_removed  = -1;
    int _conn_raw      = -1;  ///< onTagRawDetected (non-SCTagFormat tags)
};
