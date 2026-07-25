/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 * SPDX-FileCopyrightText: 2026 chibi-shin
 *
 * SPDX-License-Identifier: MIT
 */
#pragma once
#include <vector>

namespace stackchan {
class Modifier;
}

namespace stackchan::overlay {

/**
 * @brief Bridges RFID tag detection to on-face overlay decorators.
 *
 * Connects the HAL RFID signals exactly once and, on tag detection, spawns one
 * OverlayDisplayDecorator per SCT3 layer on the shared Avatar. Designed to be
 * activated from any app that shows the avatar (AVATAR, AI.AGENT, ...), so the
 * NFC pixel-art tags work regardless of which face app is open.
 *
 * Call ensureConnected() from each such app's onOpen(); it is idempotent.
 */
class RfidOverlayController {
public:
    /// Connect to the HAL RFID signals (only once across the process lifetime).
    void ensureConnected();

private:
    void clearDecorators();
    /// Remove the neon LED pattern modifier if active; returns true if one was.
    bool clearLedPattern();

    bool _connected = false;
    std::vector<int> _decorator_ids;
    int _led_modifier_id             = -1;
    stackchan::Modifier* _led_modifier = nullptr;
};

RfidOverlayController& GetRfidOverlayController();

}  // namespace stackchan::overlay
