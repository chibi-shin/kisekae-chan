/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 * SPDX-FileCopyrightText: 2026 chibi-shin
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

// Verbose per-operation tracing (WUPA / anti-collision / SELECT / FIFO byte counts).
// Off by default so the polling task stays quiet except for tag detect/remove/parse-fail
// transitions. Flip to true only when debugging the NFC front-end.
static constexpr bool kRfidVerbose = false;
#define RF_VINFO(...) \
    do { if (kRfidVerbose) mclog::tagInfo(_tag, __VA_ARGS__); } while (0)
#define RF_VWARN(...) \
    do { if (kRfidVerbose) mclog::tagWarn(_tag, __VA_ARGS__); } while (0)

// ---------------------------------------------------------------------------
// ST25R3916 I2C address (StackChan built-in body module, internal bus)
// ---------------------------------------------------------------------------
static constexpr uint8_t kST25R3916_ADDR = 0x50;
static constexpr uint32_t kI2C_SPEED_HZ  = 100000;
static constexpr int kI2C_TIMEOUT_MS     = 100;

// ---------------------------------------------------------------------------
// I2C frame operation prefixes (Space-A and Space-B)
// ---------------------------------------------------------------------------
static constexpr uint8_t OP_WRITE_REG   = 0x00;  // bits[7:6]=00 | reg[5:0] (Space-A write)
static constexpr uint8_t OP_READ_REG    = 0x40;  // bits[7:6]=01 | reg[5:0] (Space-A read)
static constexpr uint8_t OP_WRITE_REG_B = 0x80;  // bits[7:6]=10 | reg[5:0] (Space-B write)
static constexpr uint8_t OP_READ_REG_B  = 0xC0;  // bits[7:6]=11 | reg[5:0] (Space-B read)
static constexpr uint8_t OP_LOAD_FIFO   = 0x80;  // Write FIFO
static constexpr uint8_t OP_READ_FIFO   = 0x9F;  // Read FIFO

// ---------------------------------------------------------------------------
// Space-A register map
// ---------------------------------------------------------------------------
static constexpr uint8_t REG_IO_CFG1        = 0x00;
static constexpr uint8_t REG_IO_CFG2        = 0x01;
static constexpr uint8_t REG_OP_CTRL        = 0x02;
static constexpr uint8_t REG_MODE_DEF       = 0x03;
static constexpr uint8_t REG_BITRATE_DEF    = 0x04;
static constexpr uint8_t REG_ISO14443A_SET  = 0x05;
static constexpr uint8_t REG_AUX_DEF        = 0x0A;
static constexpr uint8_t REG_RX_CFG1        = 0x0B;
static constexpr uint8_t REG_RX_CFG2        = 0x0C;
static constexpr uint8_t REG_RX_CFG3        = 0x0D;
static constexpr uint8_t REG_RX_CFG4        = 0x0E;
static constexpr uint8_t REG_NRT1           = 0x10;
static constexpr uint8_t REG_NRT2           = 0x11;
static constexpr uint8_t REG_MASK_MAIN_IRQ  = 0x16;
static constexpr uint8_t REG_MASK_TIMER_IRQ = 0x17;
static constexpr uint8_t REG_MASK_ERR_IRQ   = 0x18;
static constexpr uint8_t REG_MASK_PT_IRQ    = 0x19;
static constexpr uint8_t REG_MAIN_IRQ       = 0x1A;
static constexpr uint8_t REG_TIMER_NFC_IRQ  = 0x1B;
static constexpr uint8_t REG_ERR_WK_IRQ     = 0x1C;
static constexpr uint8_t REG_PT_IRQ         = 0x1D;
static constexpr uint8_t REG_FIFO_STATUS1   = 0x1E;
static constexpr uint8_t REG_FIFO_STATUS2   = 0x1F;
static constexpr uint8_t REG_TX_BYTES1      = 0x22;
static constexpr uint8_t REG_TX_BYTES2      = 0x23;
static constexpr uint8_t REG_TX_DRIVER      = 0x28;
static constexpr uint8_t REG_EFD_ACT_THR    = 0x2A;
static constexpr uint8_t REG_EFD_DEACT_THR  = 0x2B;
static constexpr uint8_t REG_AUX_DISPLAY    = 0x31;
static constexpr uint8_t REG_IC_IDENTITY    = 0x3F;

// ---------------------------------------------------------------------------
// Space-B register map (for correlator and protection settings)
// ---------------------------------------------------------------------------
static constexpr uint8_t REG_B_CORR_CFG1       = 0x0C;  // Correlator Config 1
static constexpr uint8_t REG_B_CORR_CFG2       = 0x0D;  // Correlator Config 2
static constexpr uint8_t REG_B_OVERSHOOT_CFG1  = 0x30;  // Overshoot Protection 1
static constexpr uint8_t REG_B_OVERSHOOT_CFG2  = 0x31;  // Overshoot Protection 2
static constexpr uint8_t REG_B_UNDERSHOOT_CFG1 = 0x32;  // Undershoot Protection 1
static constexpr uint8_t REG_B_UNDERSHOOT_CFG2 = 0x33;  // Undershoot Protection 2

// ---------------------------------------------------------------------------
// Direct commands (0xC0–0xFF)
// ---------------------------------------------------------------------------
static constexpr uint8_t CMD_SET_DEFAULT    = 0xC1;
static constexpr uint8_t CMD_STOP_ALL       = 0xC2;
static constexpr uint8_t CMD_TX_WITH_CRC    = 0xC4;
static constexpr uint8_t CMD_TX_WITHOUT_CRC = 0xC5;
static constexpr uint8_t CMD_TX_WUPA        = 0xC7;
static constexpr uint8_t CMD_FIELD_ON       = 0xC8;
static constexpr uint8_t CMD_RESET_RX_GAIN  = 0xD5;
static constexpr uint8_t CMD_ADJUST_REG     = 0xD6;
static constexpr uint8_t CMD_CLEAR_FIFO     = 0xDB;
static constexpr uint8_t CMD_TEST_ACCESS    = 0xFC;

// ---------------------------------------------------------------------------
// 32-bit interrupt word: main<<24 | timer_nfc<<16 | err_wk<<8 | pt
// ---------------------------------------------------------------------------
static constexpr uint32_t IRQ_OSC = (0x80u << 24);  // oscillator stable
static constexpr uint32_t IRQ_RXS = (0x20u << 24);  // start of receive
static constexpr uint32_t IRQ_RXE = (0x10u << 24);  // end of receive
static constexpr uint32_t IRQ_TXE = (0x08u << 24);  // end of transmit
static constexpr uint32_t IRQ_COL = (0x04u << 24);  // collision
static constexpr uint32_t IRQ_NRE = (0x40u << 16);  // no-response timer

// OP_CTRL bits
static constexpr uint8_t OP_EN    = 0x80;
static constexpr uint8_t OP_RX_EN = 0x40;
static constexpr uint8_t OP_TX_EN = 0x08;
static constexpr uint8_t OP_WU    = 0x04;

// ISO14443A_SET bits
static constexpr uint8_t ISO_ANTCL = 0x01;  // anti-collision frame format

// AUX_DEF bits
static constexpr uint8_t AUX_NO_CRC_RX = 0x80;

// NRT ~10 ms at 64/fc step (13.56 MHz): ceil(10e-3 * 13.56e6 / 64) = 2119 = 0x0847
static constexpr uint8_t kNRT_Hi = 0x08;
static constexpr uint8_t kNRT_Lo = 0x47;

static constexpr uint32_t kPollIntervalMs       = 200;
static constexpr uint32_t kTagRemovedIntervalMs = 150;

// Presence detection is intermittently flaky: a single WUPA poll can miss a tag that is
// still on the reader. Require this many consecutive misses before declaring the tag
// removed, so we don't oscillate remove→re-detect→full-reread (which floods the shared
// I2C bus and can starve the touch/PMIC reads into an ESP_ERROR_CHECK abort).
static constexpr int kAbsentThreshold = 3;

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

RfidManager& GetRfidManager()
{
    static RfidManager instance;
    return instance;
}

// ---------------------------------------------------------------------------
// I2C helpers
// ---------------------------------------------------------------------------

esp_err_t RfidManager::writeReg(uint8_t reg, uint8_t val)
{
    uint8_t buf[2] = {(uint8_t)(reg & 0x3F), val};
    return i2c_master_transmit(_i2c_dev, buf, 2, kI2C_TIMEOUT_MS);
}

esp_err_t RfidManager::readReg(uint8_t reg, uint8_t& val)
{
    uint8_t cmd = (reg & 0x3F) | OP_READ_REG;
    return i2c_master_transmit_receive(_i2c_dev, &cmd, 1, &val, 1, kI2C_TIMEOUT_MS);
}

esp_err_t RfidManager::modifyReg(uint8_t reg, uint8_t setMask, uint8_t clrMask)
{
    uint8_t val = 0;
    auto err    = readReg(reg, val);
    if (err != ESP_OK) return err;
    return writeReg(reg, (val & ~clrMask) | setMask);
}

// Space-B register access via CMD_TEST_ACCESS (0xFC) three-byte write sequence
esp_err_t RfidManager::writeRegB(uint8_t reg, uint8_t val)
{
    uint8_t buf[3] = {CMD_TEST_ACCESS, reg, val};
    return i2c_master_transmit(_i2c_dev, buf, 3, kI2C_TIMEOUT_MS);
}

esp_err_t RfidManager::readRegB(uint8_t reg, uint8_t& val)
{
    uint8_t cmd = (reg & 0x3F) | OP_READ_REG_B;
    return i2c_master_transmit_receive(_i2c_dev, &cmd, 1, &val, 1, kI2C_TIMEOUT_MS);
}

esp_err_t RfidManager::directCmd(uint8_t cmd)
{
    return i2c_master_transmit(_i2c_dev, &cmd, 1, kI2C_TIMEOUT_MS);
}

esp_err_t RfidManager::writeFifo(const uint8_t* data, size_t len)
{
    // Max NFC-A payload we ever send is 7 bytes (SELECT frame)
    if (len > 32) return ESP_ERR_INVALID_SIZE;
    uint8_t buf[33];
    buf[0] = OP_LOAD_FIFO;
    memcpy(buf + 1, data, len);
    return i2c_master_transmit(_i2c_dev, buf, len + 1, kI2C_TIMEOUT_MS);
}

esp_err_t RfidManager::readFifo(uint8_t* data, size_t maxLen, size_t& actual)
{
    uint8_t s1 = 0, s2 = 0;
    readReg(REG_FIFO_STATUS1, s1);
    readReg(REG_FIFO_STATUS2, s2);
    uint16_t fifoBytes = (uint16_t)s1 | ((uint16_t)(s2 & 0xC0) << 2);
    if (fifoBytes == 0) {
        actual = 0;
        return ESP_OK;
    }
    actual      = (fifoBytes < maxLen) ? (size_t)fifoBytes : maxLen;
    uint8_t cmd = OP_READ_FIFO;
    return i2c_master_transmit_receive(_i2c_dev, &cmd, 1, data, actual, kI2C_TIMEOUT_MS * 3);
}

void RfidManager::setTxBytes(uint16_t bytes, uint8_t bits)
{
    // ST25R3916 encodes TX_BYTES as a 16-bit big-endian field across REG_22/REG_23:
    //   bits [15:3] = ntx (number of complete bytes to transmit)
    //   bits [2:0]  = nbtx (number of valid bits in the last partial byte, 0 = complete)
    // REG_22 receives the high byte, REG_23 the low byte (matching writeRegister16BE).
    uint16_t value = ((bytes & 0x1FFF) << 3) | (bits & 0x07);
    writeReg(REG_TX_BYTES1, (uint8_t)(value >> 8));    // high byte → REG_22
    writeReg(REG_TX_BYTES2, (uint8_t)(value & 0xFF));  // low byte  → REG_23
}

// ---------------------------------------------------------------------------
// Interrupt handling (polling – no IRQ pin available)
// ---------------------------------------------------------------------------

uint32_t RfidManager::readInterrupts()
{
    // ERR register must be read before MAIN (reading MAIN clears ERR)
    uint8_t err = 0, main = 0, tnfc = 0, pt = 0;
    readReg(REG_ERR_WK_IRQ, err);
    readReg(REG_MAIN_IRQ, main);
    readReg(REG_TIMER_NFC_IRQ, tnfc);
    readReg(REG_PT_IRQ, pt);
    return ((uint32_t)main << 24) | ((uint32_t)tnfc << 16) | ((uint32_t)err << 8) | pt;
}

void RfidManager::clearInterrupts()
{
    readInterrupts();  // reading clears the latch registers
}

uint32_t RfidManager::pollInterrupts(uint32_t waitBits, uint32_t timeoutMs)
{
    uint32_t stored     = 0;
    TickType_t deadline = xTaskGetTickCount() + pdMS_TO_TICKS(timeoutMs);
    do {
        stored |= readInterrupts();
        if (stored & waitBits) return stored;
        vTaskDelay(pdMS_TO_TICKS(1));
    } while (xTaskGetTickCount() < deadline);
    return stored | IRQ_NRE;  // indicate timeout via NRE bit
}

// ---------------------------------------------------------------------------
// Chip initialisation
// ---------------------------------------------------------------------------

bool RfidManager::chipInit()
{
    // 1. Verify IC identity (type field bits[7:3] must be 0x05 for ST25R3916)
    uint8_t id       = 0;
    esp_err_t id_err = readReg(REG_IC_IDENTITY, id);
    mclog::tagInfo(_tag, "IC_IDENTITY reg read: err={} raw=0x{:02X} type_bits=0x{:02X}", id_err, id, (id >> 3) & 0x1F);
    if (id_err != ESP_OK || ((id >> 3) & 0x1F) != 0x05) {
        mclog::tagError(_tag, "ST25R3916 not detected (IC_IDENTITY=0x{:02X}, expected type=0x05)", id);
        return false;
    }
    mclog::tagInfo(_tag, "ST25R3916 detected, IC_IDENTITY=0x{:02X}", id);

    // 2. Restore factory defaults
    directCmd(CMD_SET_DEFAULT);
    vTaskDelay(pdMS_TO_TICKS(10));

    // 3. Overheat protection (send immediately after SET_DEFAULT per appnote)
    {
        uint8_t prot[3] = {CMD_TEST_ACCESS, 0x04, 0x10};
        i2c_master_transmit(_i2c_dev, prot, 3, kI2C_TIMEOUT_MS);
    }

    // 4. I/O config: sup3v(bit7) + io_drv_lvl(bit2) for 3.3 V operation
    writeReg(REG_IO_CFG2, 0x84);

    // 5. TX driver: default AM modulation
    writeReg(REG_TX_DRIVER, 0x00);

    // 6. Disable MCU_CLK output on IO pins
    modifyReg(REG_IO_CFG1, 0x07, 0x07);  // set clk_out[2:0] = 111 (disable)

    // 7. Enable antenna auto-tuning
    modifyReg(REG_IO_CFG2, 0x20, 0x00);  // set aat_en

    // 8. External field detector thresholds
    writeReg(REG_EFD_ACT_THR, 0x13);
    writeReg(REG_EFD_DEACT_THR, 0x02);

    // 9. Enable external field detector in auto mode
    modifyReg(REG_OP_CTRL, 0x03, 0x00);  // en_fd_c[1:0] = 11

    // 10. Clear FIFO
    directCmd(CMD_CLEAR_FIFO);

    // 11. Enable oscillator and wait for stability
    clearInterrupts();
    modifyReg(REG_MASK_MAIN_IRQ, 0x00, 0x80);  // unmask I_osc (bit7 = 0 → enabled)
    modifyReg(REG_OP_CTRL, OP_EN, 0x00);       // set EN bit

    auto irq = pollInterrupts(IRQ_OSC, 20);
    modifyReg(REG_MASK_MAIN_IRQ, 0x80, 0x00);  // re-mask I_osc

    if (!(irq & IRQ_OSC)) {
        mclog::tagError(_tag, "Oscillator did not stabilise");
        return false;
    }
    uint8_t aux = 0;
    readReg(REG_AUX_DISPLAY, aux);
    if (!(aux & 0x10)) {  // osc_ok bit
        mclog::tagError(_tag, "Oscillator not OK after stabilisation");
        return false;
    }

    // 12. Mask all interrupts before calibration
    writeReg(REG_MASK_MAIN_IRQ, 0xFF);
    writeReg(REG_MASK_TIMER_IRQ, 0xFF);
    writeReg(REG_MASK_ERR_IRQ, 0xFF);
    writeReg(REG_MASK_PT_IRQ, 0xFF);

    // 13. Calibrate voltage regulators
    directCmd(CMD_ADJUST_REG);
    vTaskDelay(pdMS_TO_TICKS(5));

    return true;
}

bool RfidManager::configNfcA()
{
    directCmd(CMD_STOP_ALL);
    modifyReg(REG_OP_CTRL, 0x00, OP_WU);  // disable wake-up mode

    // ISO14443A initiator at 106 kbps
    writeReg(REG_MODE_DEF, 0x08 | 0x01);  // ISO14443A + nfc_ar8_auto
    writeReg(REG_BITRATE_DEF, 0x00);      // 106 kbps TX/RX
    writeReg(REG_ISO14443A_SET, 0x00);    // standard frame format

    modifyReg(REG_AUX_DEF, 0x00, 0x04);  // clear dis_corr (enable correlator)

    // Receiver settings (from M5Unit-NFC reference)
    writeReg(REG_RX_CFG1, 0x08);
    writeReg(REG_RX_CFG2, 0x2D);
    writeReg(REG_RX_CFG3, 0xD8);
    writeReg(REG_RX_CFG4, 0x22);
    directCmd(CMD_RESET_RX_GAIN);

    // Space-B register initialization (M5Unit-NFC reference values)
    writeRegB(REG_B_CORR_CFG1, 0x47);        // Correlator Config 1
    writeRegB(REG_B_CORR_CFG2, 0x00);        // Correlator Config 2
    writeRegB(REG_B_OVERSHOOT_CFG1, 0x40);   // Overshoot Protection 1
    writeRegB(REG_B_OVERSHOOT_CFG2, 0x03);   // Overshoot Protection 2
    writeRegB(REG_B_UNDERSHOOT_CFG1, 0x40);  // Undershoot Protection 1
    writeRegB(REG_B_UNDERSHOOT_CFG2, 0x03);  // Undershoot Protection 2

    // No-response timer ~10 ms
    writeReg(REG_NRT1, kNRT_Hi);
    writeReg(REG_NRT2, kNRT_Lo);

    // Enable all interrupts except PT (not needed)
    writeReg(REG_MASK_MAIN_IRQ, 0x00);
    writeReg(REG_MASK_TIMER_IRQ, 0x00);
    writeReg(REG_MASK_ERR_IRQ, 0x00);
    writeReg(REG_MASK_PT_IRQ, 0xFF);
    clearInterrupts();

    // Turn on RF field
    esp_err_t fieldErr = directCmd(CMD_FIELD_ON);
    vTaskDelay(pdMS_TO_TICKS(5));
    esp_err_t txrxErr = modifyReg(REG_OP_CTRL, OP_TX_EN | OP_RX_EN, 0x00);

    if (fieldErr != ESP_OK || txrxErr != ESP_OK) {
        mclog::tagWarn(_tag, "RF field configuration failed: fieldErr={} txrxErr={}", fieldErr, txrxErr);
    }

    mclog::tagInfo(_tag, "NFC-A configured, RF field on (fieldErr={} txrxErr={})", fieldErr, txrxErr);
    return true;
}

// ---------------------------------------------------------------------------
// init
// ---------------------------------------------------------------------------

void RfidManager::init()
{
    if (_initialized) return;

    mclog::tagInfo(_tag, "init ST25R3916 (built-in, addr=0x{:02X})", kST25R3916_ADDR);

    auto i2c_bus = hal_bridge::board_get_i2c_bus();

    i2c_master_bus_reset(i2c_bus);

    esp_err_t probe_err = i2c_master_probe(i2c_bus, kST25R3916_ADDR, 200);
    if (probe_err != ESP_OK) {
        mclog::tagError(_tag, "I2C probe addr=0x{:02X}: NO ACK (err={})", kST25R3916_ADDR, probe_err);
        return;
    }
    mclog::tagInfo(_tag, "I2C probe addr=0x{:02X}: OK", kST25R3916_ADDR);

    i2c_device_config_t dev_cfg = {};
    dev_cfg.dev_addr_length     = I2C_ADDR_BIT_LEN_7;
    dev_cfg.device_address      = kST25R3916_ADDR;
    dev_cfg.scl_speed_hz        = kI2C_SPEED_HZ;

    if (i2c_master_bus_add_device(i2c_bus, &dev_cfg, &_i2c_dev) != ESP_OK) {
        mclog::tagError(_tag, "Failed to add ST25R3916 to I2C bus");
        return;
    }

    bool init_ok = false;
    for (int attempt = 0; attempt < 3 && !init_ok; attempt++) {
        if (attempt > 0) {
            mclog::tagInfo(_tag, "chipInit retry {}", attempt);
            vTaskDelay(pdMS_TO_TICKS(20));
        }
        init_ok = chipInit();
    }

    if (!init_ok) {
        mclog::tagError(_tag, "ST25R3916 chipInit failed after retries");
        return;
    }

    if (!configNfcA()) {
        mclog::tagError(_tag, "ST25R3916 configNfcA failed");
        return;
    }

    mclog::tagInfo(_tag, "ST25R3916 init ok – starting polling task");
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
            if (self->wupa()) {
                RF_VINFO("WUPA ok, attempting to activate card");
                if (self->activateCard()) {
                    RF_VINFO("Card activated, reading NTAG215");
                    std::vector<uint8_t> rawData;
                    if (self->readNtag215(rawData)) {
                        RF_VINFO("Read {} bytes from tag", rawData.size());
                        auto result = TagParser::parse(rawData.data(), rawData.size());
                        if (result.has_value()) {
                            mclog::tagInfo(_tag, "Tag detected – emitting onTagDetected");
                            self->_tag_present  = true;
                            self->_absent_count = 0;
                            self->onTagDetected.emit(*result);
                        } else {
                            mclog::tagInfo(_tag, "Tag parse failed – emitting onTagRawDetected");
                            self->_tag_present  = true;
                            self->_absent_count = 0;
                            self->onTagRawDetected.emit();
                        }
                    } else {
                        RF_VWARN("readNtag215 failed");
                    }
                } else {
                    RF_VWARN("activateCard failed");
                }
                self->haltCard();
            }
            vTaskDelay(pdMS_TO_TICKS(kPollIntervalMs));
        } else {
            // Card present – lightweight WUPA presence poll. Debounce removal: a single
            // missed poll does not mean the tag left, so only emit onTagRemoved after
            // kAbsentThreshold consecutive misses. This avoids re-reading the whole tag
            // on every flaky poll.
            if (self->wupa()) {
                self->_absent_count = 0;
            } else if (++self->_absent_count >= kAbsentThreshold) {
                mclog::tagInfo(_tag, "Tag removed – emitting onTagRemoved");
                self->_tag_present  = false;
                self->_absent_count = 0;
                self->onTagRemoved.emit();
            }
            vTaskDelay(pdMS_TO_TICKS(kTagRemovedIntervalMs));
        }
    }
}

// ---------------------------------------------------------------------------
// NFC-A operations
// ---------------------------------------------------------------------------

bool RfidManager::wupa()
{
    // Anti-collision frame, CRC checking disabled for ATQA (no CRC)
    writeReg(REG_ISO14443A_SET, ISO_ANTCL);
    modifyReg(REG_AUX_DEF, AUX_NO_CRC_RX, 0x00);  // set no_crc_rx

    clearInterrupts();
    directCmd(CMD_CLEAR_FIFO);

    // Chip transmits the WUPA frame (7-bit) automatically
    directCmd(CMD_TX_WUPA);

    auto irq = pollInterrupts(IRQ_RXE | IRQ_RXS | IRQ_COL, 12);
    RF_VINFO("wupa: initial IRQ=0x{:08X}", irq);

    // If start-of-receive arrived but end-of-receive hasn't yet, wait briefly
    if (!(irq & IRQ_RXE) && (irq & IRQ_RXS)) {
        TickType_t deadline = xTaskGetTickCount() + pdMS_TO_TICKS(5);
        uint8_t s1          = 0;
        do {
            vTaskDelay(pdMS_TO_TICKS(1));
            readReg(REG_FIFO_STATUS1, s1);
        } while (s1 < 2 && xTaskGetTickCount() < deadline);
        irq |= (s1 >= 2) ? IRQ_RXE : 0u;
        RF_VINFO("wupa: after RXS wait, IRQ=0x{:08X}", irq);
    }

    if (!(irq & IRQ_RXE)) {
        RF_VWARN("wupa: no IRQ_RXE detected");
        // Restore standard settings before returning
        writeReg(REG_ISO14443A_SET, 0x00);
        modifyReg(REG_AUX_DEF, 0x00, AUX_NO_CRC_RX);
        return false;
    }

    // Consume ATQA (2 bytes) from FIFO
    uint8_t atqa[2] = {};
    size_t actual   = 0;
    bool ok         = (readFifo(atqa, 2, actual) == ESP_OK) && (actual >= 2);

    // Restore standard frame settings
    writeReg(REG_ISO14443A_SET, 0x00);
    modifyReg(REG_AUX_DEF, 0x00, AUX_NO_CRC_RX);
    return ok;
}

bool RfidManager::anticollLevel(uint8_t uid[5], uint8_t selCode)
{
    // Set anti-collision frame format
    esp_err_t err1 = writeReg(REG_ISO14443A_SET, ISO_ANTCL);
    if (err1 != ESP_OK) {
        RF_VWARN("anticollLevel(0x{:02X}): writeReg ISO14443A_SET failed ({})", selCode, err1);
    }

    // CLEAR no_crc_rx for anti-collision response (has BCC checksum that must be verified)
    esp_err_t err2 = modifyReg(REG_AUX_DEF, 0x00, AUX_NO_CRC_RX);
    if (err2 != ESP_OK) {
        RF_VWARN("anticollLevel(0x{:02X}): modifyReg AUX_DEF failed ({})", selCode, err2);
    }

    // Use the same no-response timer as configured for normal operation
    // These timeouts were already set up in configNfcA()

    // NOTE: CMD_STOP_ALL must NOT be called here – it turns off the RF field,
    // resetting the tag to IDLE and preventing any anti-collision response.
    clearInterrupts();
    directCmd(CMD_CLEAR_FIFO);
    directCmd(CMD_RESET_RX_GAIN);  // Reset receiver gain for consistent detection

    const uint8_t frame[2] = {selCode, 0x20};  // SELn, NVB=2 bytes 0 bits
    esp_err_t err3         = writeFifo(frame, 2);
    if (err3 != ESP_OK) {
        RF_VWARN("anticollLevel(0x{:02X}): writeFifo failed ({})", selCode, err3);
    }

    vTaskDelay(pdMS_TO_TICKS(1));
    setTxBytes(2, 0);
    vTaskDelay(pdMS_TO_TICKS(1));

    // Enable RX and TX before transmission
    modifyReg(REG_OP_CTRL, OP_TX_EN | OP_RX_EN, 0x00);
    vTaskDelay(pdMS_TO_TICKS(1));

    esp_err_t err4 = directCmd(CMD_TX_WITHOUT_CRC);
    if (err4 != ESP_OK) {
        RF_VWARN("anticollLevel(0x{:02X}): directCmd(TX_WITHOUT_CRC) failed ({})", selCode, err4);
    }

    auto irq = pollInterrupts(IRQ_RXE | IRQ_COL, 25);
    RF_VINFO("anticollLevel(0x{:02X}): IRQ=0x{:08X}", selCode, irq);
    if (!(irq & IRQ_RXE) && !(irq & IRQ_COL)) {
        RF_VWARN("anticollLevel(0x{:02X}): no IRQ_RXE or IRQ_COL", selCode);
        return false;
    }

    size_t actual  = 0;
    esp_err_t err5 = readFifo(uid, 5, actual);
    bool ok        = (err5 == ESP_OK) && (actual >= 5);
    RF_VINFO("anticollLevel(0x{:02X}): readFifo returned {} bytes (err={})", selCode, actual, err5);
    if (!ok) {
        RF_VWARN("anticollLevel(0x{:02X}): readFifo failed", selCode);
    }

    // Don't restore registers here – selectLevel() will set them up before transmission
    return ok;
}

bool RfidManager::selectLevel(const uint8_t uid[5], uint8_t selCode, uint8_t& sak)
{
    // Prepare for SELECT frame transmission with CRC checking enabled
    writeReg(REG_ISO14443A_SET, 0x00);            // Standard frame format
    modifyReg(REG_AUX_DEF, 0x00, AUX_NO_CRC_RX);  // Enable CRC checking

    clearInterrupts();
    directCmd(CMD_CLEAR_FIFO);

    uint8_t frame[7] = {selCode, 0x70, uid[0], uid[1], uid[2], uid[3], uid[4]};
    esp_err_t err1   = writeFifo(frame, 7);
    if (err1 != ESP_OK) {
        RF_VWARN("selectLevel(0x{:02X}): writeFifo failed ({})", selCode, err1);
    }

    vTaskDelay(pdMS_TO_TICKS(1));  // Short delay after writeFifo
    setTxBytes(7, 0);
    vTaskDelay(pdMS_TO_TICKS(1));  // Short delay after setTxBytes

    // Enable RX and TX before transmission
    modifyReg(REG_OP_CTRL, OP_TX_EN | OP_RX_EN, 0x00);
    vTaskDelay(pdMS_TO_TICKS(1));

    directCmd(CMD_TX_WITH_CRC);  // chip appends 2 CRC bytes automatically

    auto irq = pollInterrupts(IRQ_RXE, 25);  // Increased from 12 to 25ms
    RF_VINFO("selectLevel(0x{:02X}): IRQ=0x{:08X}", selCode, irq);
    if (!(irq & IRQ_RXE)) {
        RF_VWARN("selectLevel(0x{:02X}): no IRQ_RXE", selCode);
        return false;
    }

    uint8_t buf[3] = {};
    size_t actual  = 0;
    esp_err_t err2 = readFifo(buf, 3, actual);
    RF_VINFO("selectLevel(0x{:02X}): readFifo returned {} bytes (err={})", selCode, actual, err2);
    if (err2 != ESP_OK || actual < 1) {
        RF_VWARN("selectLevel(0x{:02X}): readFifo failed or got {} bytes", selCode, actual);
        return false;
    }

    sak = buf[0];
    return true;
}

bool RfidManager::activateCard()
{
    // --- Cascade level 1 (SEL = 0x93) ---
    uint8_t uid1[5] = {};
    if (!anticollLevel(uid1, 0x93)) {
        RF_VWARN("activateCard: cascade level 1 anticoll failed");
        return false;
    }
    RF_VINFO("activateCard: cascade level 1 UID = {:02X}{:02X}{:02X}{:02X}{:02X}", uid1[0], uid1[1],
             uid1[2], uid1[3], uid1[4]);

    uint8_t sak = 0;
    if (!selectLevel(uid1, 0x93, sak)) {
        RF_VWARN("activateCard: cascade level 1 select failed");
        return false;
    }
    RF_VINFO("activateCard: cascade level 1 SAK = 0x{:02X}", sak);

    if (!(sak & 0x04)) {
        RF_VINFO("activateCard: single-level UID, card activated");
        return true;  // No cascade bit → single-level UID, ACTIVE
    }

    // --- Cascade level 2 (SEL = 0x95) – required for NTAG215 (7-byte UID) ---
    uint8_t uid2[5] = {};
    if (!anticollLevel(uid2, 0x95)) {
        RF_VWARN("activateCard: cascade level 2 anticoll failed");
        return false;
    }
    RF_VINFO("activateCard: cascade level 2 UID = {:02X}{:02X}{:02X}{:02X}{:02X}", uid2[0], uid2[1],
             uid2[2], uid2[3], uid2[4]);

    if (!selectLevel(uid2, 0x95, sak)) {
        RF_VWARN("activateCard: cascade level 2 select failed");
        return false;
    }
    RF_VINFO("activateCard: cascade level 2 SAK = 0x{:02X}", sak);

    bool ok = (sak & 0x04) == 0;
    if (ok) {
        RF_VINFO("activateCard: card activated with 7-byte UID");
    } else {
        RF_VWARN("activateCard: cascade bit still set after final SELECT");
    }
    return ok;
}

bool RfidManager::readNtag215(std::vector<uint8_t>& outData)
{
    // NTAG215 user data: pages 4..129 (126 pages × 4 bytes = 504 bytes)
    // Each NFC READ (0x30) returns 16 bytes (4 pages); stride = 4
    outData.clear();
    outData.reserve(504);

    for (uint8_t page = 4; page < 130; page += 4) {
        clearInterrupts();
        directCmd(CMD_CLEAR_FIFO);

        const uint8_t cmd[2] = {0x30, page};
        writeFifo(cmd, 2);
        vTaskDelay(pdMS_TO_TICKS(1));
        setTxBytes(2, 0);
        vTaskDelay(pdMS_TO_TICKS(1));

        modifyReg(REG_OP_CTRL, OP_TX_EN | OP_RX_EN, 0x00);
        vTaskDelay(pdMS_TO_TICKS(1));

        directCmd(CMD_TX_WITH_CRC);

        auto irq = pollInterrupts(IRQ_RXE, 25);  // Increased from 12 to 25ms
        if (!(irq & IRQ_RXE)) {
            RF_VWARN("readNtag215: page {} read timeout (IRQ=0x{:08X})", page, irq);
            return false;
        }

        uint8_t buf[18] = {};  // 16 data + 2 CRC (left in FIFO, ignored)
        size_t actual   = 0;
        if (readFifo(buf, 18, actual) != ESP_OK || actual < 16) return false;

        // Only append pages within the 4..129 range
        for (int i = 0; i < 4 && (page + i) < 130; ++i) {
            outData.insert(outData.end(), buf + i * 4, buf + i * 4 + 4);
        }
    }
    return true;
}

void RfidManager::haltCard()
{
    clearInterrupts();
    directCmd(CMD_CLEAR_FIFO);

    const uint8_t frame[2] = {0x50, 0x00};  // HLTA command
    writeFifo(frame, 2);
    vTaskDelay(pdMS_TO_TICKS(1));
    setTxBytes(2, 0);
    vTaskDelay(pdMS_TO_TICKS(1));

    modifyReg(REG_OP_CTRL, OP_TX_EN, 0x00);
    vTaskDelay(pdMS_TO_TICKS(1));

    directCmd(CMD_TX_WITH_CRC);

    // No response expected from card; just wait for TX to complete
    pollInterrupts(IRQ_TXE, 5);
}

}  // namespace stackchan::rfid
