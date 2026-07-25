/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 * SPDX-FileCopyrightText: 2026 chibi-shin
 *
 * SPDX-License-Identifier: MIT
 */
#include "hal.h"
#include <stackchan/rfid/rfid_manager.h>
#include <mooncake_log.h>

static const std::string_view _tag = "HAL-RFID";

void Hal::startRfidService()
{
    mclog::tagInfo(_tag, "start rfid service");
    using namespace stackchan::rfid;

    GetRfidManager().init();

    GetRfidManager().onTagDetected.connect([](const ParsedTag& pt) { GetHAL().onRfidTagDetected.emit(pt); });
    GetRfidManager().onTagRemoved.connect([]() { GetHAL().onRfidTagRemoved.emit(); });
    GetRfidManager().onTagRawDetected.connect([]() { GetHAL().onRfidTagRaw.emit(); });
}
