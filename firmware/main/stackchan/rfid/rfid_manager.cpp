/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 *
 * SPDX-License-Identifier: MIT
 */
#include "rfid_manager.h"
#include <hal/board/hal_bridge.h>
#include <mooncake_log.h>
#include <freertos/task.h>
#include <vector>
#include <cstring>

namespace stackchan::rfid {

static const std::string_view _tag = "RFID";

// ---------------------------------------------------------------------------
// WS1850S I2C address
// ---------------------------------------------------------------------------
static constexpr uint8_t kWS1850S_ADDR = 0x28;

// ---------------------------------------------------------------------------
// MFRC522-compatible register addresses
// ---------------------------------------------------------------------------
static constexpr uint8_t kCommandReg    = 0x01;
static constexpr uint8_t kComIrqReg     = 0x04;
static constexpr uint8_t kDivIrqReg     = 0x05;
static constexpr uint8_t kErrorReg      = 0x06;
static constexpr uint8_t kFIFODataReg   = 0x09;
static constexpr uint8_t kFIFOLevelReg  = 0x0A;
static constexpr uint8_t kControlReg    = 0x0C;
static constexpr uint8_t kBitFramingReg = 0x0D;
static constexpr uint8_t kModeReg       = 0x11;
static constexpr uint8_t kTxControlReg  = 0x14;
static constexpr uint8_t kTxASKReg      = 0x15;
static constexpr uint8_t kCRCResultRegH = 0x21;
static constexpr uint8_t kCRCResultRegL = 0x22;
static constexpr uint8_t kRFCfgReg      = 0x26;
static constexpr uint8_t kTModeReg      = 0x2A;
static constexpr uint8_t kTPrescalerReg = 0x2B;
static constexpr uint8_t kTReloadRegH   = 0x2C;
static constexpr uint8_t kTReloadRegL   = 0x2D;

// Commands
static constexpr uint8_t kCmd_Idle       = 0x00;
static constexpr uint8_t kCmd_CalcCRC    = 0x03;
static constexpr uint8_t kCmd_Transmit   = 0x04;
static constexpr uint8_t kCmd_Transceive = 0x0C;
static constexpr uint8_t kCmd_SoftReset  = 0x0F;

// PICC commands
static constexpr uint8_t kPICC_WUPA      = 0x52;
static constexpr uint8_t kPICC_ANTICOLL  = 0x93;
static constexpr uint8_t kPICC_SELECT    = 0x93;
static constexpr uint8_t kPICC_READ_PAGE = 0x30;
static constexpr uint8_t kPICC_HLTA      = 0x50;

// Polling interval
static constexpr uint32_t kPollIntervalMs       = 200;
static constexpr uint32_t kTagRemovedIntervalMs = 150;

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

RfidManager& GetRfidManager()
{
    static RfidManager instance;
    return instance;
}

// ---------------------------------------------------------------------------
// init
// ---------------------------------------------------------------------------

void RfidManager::init()
{
    if (_initialized) return;

    mclog::tagInfo(_tag, "init");

    auto i2c_bus = hal_bridge::board_get_i2c_bus();

    i2c_device_config_t dev_cfg = {};
    dev_cfg.dev_addr_length     = I2C_ADDR_BIT_LEN_7;
    dev_cfg.device_address      = kWS1850S_ADDR;
    dev_cfg.scl_speed_hz        = 100000;

    if (i2c_master_bus_add_device(i2c_bus, &dev_cfg, &_i2c_dev) != ESP_OK) {
        mclog::tagError(_tag, "Failed to add WS1850S to I2C bus");
        return;
    }

    if (!chipReset()) {
        mclog::tagError(_tag, "WS1850S chip reset failed");
        return;
    }

    if (!antennaOn()) {
        mclog::tagError(_tag, "WS1850S antenna on failed");
        return;
    }

    mclog::tagInfo(_tag, "WS1850S init ok – starting polling task");
    _initialized = true;

    xTaskCreatePinnedToCoreWithCaps(pollingTask, "rfid_poll", 4096, this, 2, NULL, 1, MALLOC_CAP_SPIRAM);
}

// ---------------------------------------------------------------------------
// Polling task
// ---------------------------------------------------------------------------

void RfidManager::pollingTask(void* arg)
{
    auto* self = static_cast<RfidManager*>(arg);

    while (1) {
        if (!self->_tag_present) {
            // Idle state – try to detect a card
            if (self->detectCard()) {
                if (self->selectCard()) {
                    std::vector<uint8_t> rawData;
                    if (self->readNtag215(rawData)) {
                        auto result = TagParser::parse(rawData.data(), rawData.size());
                        if (result.has_value()) {
                            mclog::tagInfo(_tag, "Tag detected – emitting signal");
                            self->_tag_present = true;
                            self->onTagDetected.emit(*result);
                        } else {
                            mclog::tagWarn(_tag, "Tag parse failed – ignoring");
                        }
                    }
                    self->haltCard();
                }
            }
            vTaskDelay(pdMS_TO_TICKS(kPollIntervalMs));
        } else {
            // Tag present – poll until it leaves
            if (!self->detectCard()) {
                mclog::tagInfo(_tag, "Tag removed – emitting signal");
                self->_tag_present = false;
                self->onTagRemoved.emit();
            }
            vTaskDelay(pdMS_TO_TICKS(kTagRemovedIntervalMs));
        }
    }
}

// ---------------------------------------------------------------------------
// Low-level chip operations
// ---------------------------------------------------------------------------

esp_err_t RfidManager::writeReg(uint8_t reg, uint8_t val)
{
    uint8_t buf[2] = {reg, val};
    return i2c_master_transmit(_i2c_dev, buf, 2, 1000);
}

esp_err_t RfidManager::readReg(uint8_t reg, uint8_t& val)
{
    return i2c_master_transmit_receive(_i2c_dev, &reg, 1, &val, 1, 1000);
}

bool RfidManager::chipReset()
{
    if (writeReg(kCommandReg, kCmd_SoftReset) != ESP_OK) return false;
    vTaskDelay(pdMS_TO_TICKS(50));  // wait for reset

    // Configure timer (25ms timeout)
    if (writeReg(kTModeReg, 0x8D) != ESP_OK) return false;       // TAuto=1, TPrescaler hi
    if (writeReg(kTPrescalerReg, 0x3E) != ESP_OK) return false;  // TPrescaler lo
    if (writeReg(kTReloadRegL, 0x1E) != ESP_OK) return false;    // TReload lo=30
    if (writeReg(kTReloadRegH, 0x00) != ESP_OK) return false;
    if (writeReg(kTxASKReg, 0x40) != ESP_OK) return false;  // Force 100% ASK
    if (writeReg(kModeReg, 0x3D) != ESP_OK) return false;   // CRC preset to 6363h
    return true;
}

bool RfidManager::antennaOn()
{
    uint8_t val = 0;
    if (readReg(kTxControlReg, val) != ESP_OK) return false;
    if (!(val & 0x03)) {
        if (writeReg(kTxControlReg, val | 0x03) != ESP_OK) return false;
    }
    return true;
}

bool RfidManager::detectCard()
{
    // WUPA = 0x52, 7-bit frame
    uint8_t atqa[2] = {};
    uint8_t rxLen   = sizeof(atqa);
    if (!transceive(&kPICC_WUPA, 1, atqa, rxLen, 7)) return false;
    return (rxLen >= 2);
}

bool RfidManager::selectCard()
{
    // Anti-collision loop (single-level, CLa=1)
    uint8_t cmd[2] = {kPICC_ANTICOLL, 0x20};
    uint8_t uid[5] = {};
    uint8_t rxLen  = sizeof(uid);
    if (!transceive(cmd, 2, uid, rxLen)) return false;
    if (rxLen < 5) return false;

    // SELECT with full UID
    uint8_t sel[9];
    sel[0] = kPICC_SELECT;
    sel[1] = 0x70;
    memcpy(sel + 2, uid, 4);
    sel[6] = uid[4];  // BCC

    uint8_t crc[2] = {};
    if (!calcCRC(sel, 7, crc)) return false;
    sel[7] = crc[0];
    sel[8] = crc[1];

    uint8_t sak[3] = {};
    uint8_t sakLen = sizeof(sak);
    if (!transceive(sel, 9, sak, sakLen)) return false;
    return (sakLen >= 1);
}

bool RfidManager::readNtag215(std::vector<uint8_t>& outData)
{
    // NTAG215 user data: pages 4..129 (126 pages × 4 bytes = 504 bytes)
    // readPage() returns 16 bytes (4 pages) per call → we issue pages 4,8,12,...
    outData.reserve(504);

    for (uint8_t page = 4; page < 130; page += 4) {
        uint8_t buf[16] = {};
        if (!readPage(page, buf)) return false;
        // Append only the pages within range
        for (int i = 0; i < 4 && (page + i) < 130; ++i) {
            outData.insert(outData.end(), buf + i * 4, buf + i * 4 + 4);
        }
    }
    return true;
}

bool RfidManager::readPage(uint8_t page, uint8_t buf[16])
{
    uint8_t cmd[4] = {kPICC_READ_PAGE, page, 0, 0};
    if (!calcCRC(cmd, 2, cmd + 2)) return false;

    uint8_t rx[18] = {};  // 16 data bytes + 2 CRC bytes
    uint8_t rxLen  = sizeof(rx);
    if (!transceive(cmd, 4, rx, rxLen)) return false;
    if (rxLen < 16) return false;

    memcpy(buf, rx, 16);
    return true;
}

void RfidManager::haltCard()
{
    uint8_t cmd[4] = {kPICC_HLTA, 0x00, 0, 0};
    if (!calcCRC(cmd, 2, cmd + 2)) return;
    uint8_t rx[4] = {};
    uint8_t rxLen = sizeof(rx);
    transceive(cmd, 4, rx, rxLen);  // response is intentionally ignored
}

bool RfidManager::transceive(const uint8_t* tx, uint8_t txLen, uint8_t* rx, uint8_t& rxLen, uint8_t frameBits)
{
    // Stop any ongoing command
    writeReg(kCommandReg, kCmd_Idle);

    // Clear IRQ flags
    writeReg(kComIrqReg, 0x7F);

    // Flush FIFO
    writeReg(kFIFOLevelReg, 0x80);  // FlushBuffer

    // Write data to FIFO
    for (uint8_t i = 0; i < txLen; ++i) {
        writeReg(kFIFODataReg, tx[i]);
    }

    // Set bit framing for partial bytes (e.g. WUPA uses 7 bits)
    writeReg(kBitFramingReg, (frameBits & 0x07));

    // Start Transceive + StartSend
    writeReg(kCommandReg, kCmd_Transceive);
    uint8_t bf = (frameBits & 0x07) | 0x80;  // StartSend=1
    writeReg(kBitFramingReg, bf);

    // Poll for completion (timeout ~25ms via chip timer)
    static constexpr int kMaxPollMs = 30;
    for (int i = 0; i < kMaxPollMs; ++i) {
        uint8_t irq = 0;
        readReg(kComIrqReg, irq);
        if (irq & 0x30) break;         // RxIRq or IdleIRq
        if (irq & 0x01) return false;  // TimerIRq
        vTaskDelay(pdMS_TO_TICKS(1));
    }

    // Check error register
    uint8_t err = 0;
    readReg(kErrorReg, err);
    if (err & 0x13) return false;  // BufferOvfl | ParityErr | ProtocolErr

    // Read FIFO level + data
    uint8_t fifoLen = 0;
    readReg(kFIFOLevelReg, fifoLen);

    uint8_t maxRx = rxLen;
    rxLen         = (fifoLen < maxRx) ? fifoLen : maxRx;
    for (uint8_t i = 0; i < rxLen; ++i) {
        readReg(kFIFODataReg, rx[i]);
    }

    return (rxLen > 0);
}

bool RfidManager::calcCRC(const uint8_t* data, uint8_t len, uint8_t crc[2])
{
    writeReg(kCommandReg, kCmd_Idle);
    writeReg(kDivIrqReg, 0x04);     // Clear CRCIRq
    writeReg(kFIFOLevelReg, 0x80);  // Flush FIFO

    for (uint8_t i = 0; i < len; ++i) {
        writeReg(kFIFODataReg, data[i]);
    }
    writeReg(kCommandReg, kCmd_CalcCRC);

    for (int i = 0; i < 5000; ++i) {
        uint8_t divIrq = 0;
        readReg(kDivIrqReg, divIrq);
        if (divIrq & 0x04) {
            writeReg(kCommandReg, kCmd_Idle);
            readReg(kCRCResultRegL, crc[0]);
            readReg(kCRCResultRegH, crc[1]);
            return true;
        }
    }
    return false;  // timeout
}

}  // namespace stackchan::rfid
