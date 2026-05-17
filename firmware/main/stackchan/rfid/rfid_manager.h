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

namespace stackchan::rfid {

/**
 * @brief Drives a WS1850S (MFRC522-compatible) NFC reader over I2C.
 *
 * Spawns a background FreeRTOS task that polls for NTAG215 cards.
 * Emits onTagDetected when a valid SCTagFormat v1 card is read, and
 * onTagRemoved when the card leaves the field.
 *
 * Thread safety:
 *   Signal slots are called from the polling task context.
 *   Handlers that touch LVGL must acquire LvglLockGuard before updating UI.
 */
class RfidManager {
public:
    /// Emitted (from polling task) when a new SCTagFormat v1 card is decoded.
    uitk::Signal<const ParsedTag&> onTagDetected;

    /// Emitted (from polling task) when the card is no longer in the field.
    uitk::Signal<> onTagRemoved;

    /**
     * @brief Initialise the WS1850S chip and start the polling task.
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

    // ---- Low-level chip operations ----

    esp_err_t writeReg(uint8_t reg, uint8_t val);
    esp_err_t readReg(uint8_t reg, uint8_t& val);

    bool chipReset();
    bool antennaOn();

    /**
     * @brief Send ISO14443A WUPA command.
     * @return true if any card responded with ATQA.
     */
    bool detectCard();

    /**
     * @brief Perform anti-collision + SELECT to bring one card to ACTIVE state.
     * Does NOT need UID storage for our use-case.
     * @return true on success.
     */
    bool selectCard();

    /**
     * @brief Read all 504 user-data bytes of an NTAG215 (pages 4..129).
     * @param outData Filled with the raw bytes on success.
     * @return true if all pages read successfully.
     */
    bool readNtag215(std::vector<uint8_t>& outData);

    /**
     * @brief Send READ command for a single NTAG215 page and return 16 bytes.
     * @param page   Page number (0-based)
     * @param buf    Output buffer, must be at least 16 bytes.
     * @return true on success.
     */
    bool readPage(uint8_t page, uint8_t buf[16]);

    /**
     * @brief Send HALT command to put the card into HALT state.
     */
    void haltCard();

    /**
     * @brief Perform a full ISO14443A frame exchange.
     * @param tx        Bytes to transmit.
     * @param txLen     Number of bytes to transmit.
     * @param rx        Receive buffer.
     * @param rxLen     In: buffer size; Out: bytes received.
     * @param frameBits Number of valid bits in the LAST transmitted byte (0=full byte).
     * @return true if data was received without error.
     */
    bool transceive(const uint8_t* tx, uint8_t txLen, uint8_t* rx, uint8_t& rxLen, uint8_t frameBits = 0);

    /**
     * @brief Calculate ISO14443A CRC-A over the given data.
     * @param data   Input bytes.
     * @param len    Length of input.
     * @param crc    Output: two CRC bytes [CRC_L, CRC_H].
     * @return true on success.
     */
    bool calcCRC(const uint8_t* data, uint8_t len, uint8_t crc[2]);

    // ---- Members ----

    i2c_master_dev_handle_t _i2c_dev = nullptr;
    bool _initialized                = false;
    volatile bool _tag_present       = false;
};

/**
 * @brief Returns the singleton RfidManager instance.
 */
RfidManager& GetRfidManager();

}  // namespace stackchan::rfid
