/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 *
 * SPDX-License-Identifier: MIT
 */
#pragma once
#include "tag_parser.h"
#include <driver/i2c_master.h>
#include <smooth_ui_toolkit.hpp>  // uitk::Signal
#include <uitk/short_namespace.hpp>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>
#include <cstdint>
#include <vector>

namespace stackchan::rfid {

/**
 * @brief Drives the built-in ST25R3916 NFC front-end over the internal I2C bus.
 *
 * Spawns a background FreeRTOS task that polls for NTAG215 cards.
 * Emits onTagDetected when a valid SCTagFormat v1 card is decoded, and
 * onTagRemoved when the card leaves the field.
 *
 * Thread safety:
 *   Signals are emitted from the polling task context.
 *   Handlers that touch LVGL must acquire LvglLockGuard before updating UI.
 */
class RfidManager {
public:
    /// Emitted (from polling task) when a new SCTagFormat v1 card is decoded.
    uitk::Signal<const ParsedTag&> onTagDetected;

    /// Emitted (from polling task) when a card is read but cannot be parsed
    /// as SCTagFormat v1 (e.g. a plain NDEF Text/URI record written by NFC Tools).
    uitk::Signal<> onTagRawDetected;

    /// Emitted (from polling task) when the card is no longer in the field.
    uitk::Signal<> onTagRemoved;

    /**
     * @brief Initialise the ST25R3916 chip and start the polling task.
     * Safe to call multiple times – re-entrant calls after success are no-ops.
     */
    void init();

    /** @brief Returns true if a card is currently in the field. */
    bool isTagPresent() const
    {
        return _tag_present;
    }

private:
    static void pollingTask(void* arg);

    // ---- I2C helpers ----
    esp_err_t writeReg(uint8_t reg, uint8_t val);
    esp_err_t readReg(uint8_t reg, uint8_t& val);
    esp_err_t modifyReg(uint8_t reg, uint8_t setMask, uint8_t clrMask);
    esp_err_t writeRegB(uint8_t reg, uint8_t val);  // Space-B register write
    esp_err_t readRegB(uint8_t reg, uint8_t& val);  // Space-B register read
    esp_err_t directCmd(uint8_t cmd);
    esp_err_t writeFifo(const uint8_t* data, size_t len);
    esp_err_t readFifo(uint8_t* data, size_t maxLen, size_t& actual);
    void setTxBytes(uint16_t bytes, uint8_t bits = 0);

    // ---- Interrupt polling (no IRQ pin – reads status registers) ----
    uint32_t readInterrupts();
    void clearInterrupts();
    uint32_t pollInterrupts(uint32_t waitBits, uint32_t timeoutMs);

    // ---- Initialisation ----
    bool chipInit();
    bool configNfcA();

    // ---- NFC-A card operations ----
    bool wupa();
    bool anticollLevel(uint8_t uid[5], uint8_t selCode);
    bool selectLevel(const uint8_t uid[5], uint8_t selCode, uint8_t& sak);
    bool activateCard();
    bool readNtag215(std::vector<uint8_t>& outData);
    void haltCard();

    // ---- Members ----
    i2c_master_dev_handle_t _i2c_dev = nullptr;
    bool _initialized                = false;
    volatile bool _tag_present       = false;
    int _absent_count                = 0;  // consecutive WUPA misses while a tag is present
};

RfidManager& GetRfidManager();

}  // namespace stackchan::rfid
