#!/usr/bin/env python3
"""
Rebuilds rfid_manager.cpp:
  - Keeps lines 1-12 (copyright + includes)
  - Drops lines 13-566 (ST25R3916 block)
  - Keeps lines 567-744 (WS1850S block, was incomplete)
  - Fixes board_get_porta_i2c_bus -> board_get_i2c_bus
  - Appends the missing WS1850S functions
  - Closes the namespace
"""

import os

SRC = os.path.join(os.path.dirname(__file__),
                   "main", "stackchan", "rfid", "rfid_manager.cpp")

with open(SRC, encoding="utf-8") as f:
    lines = f.readlines()

# Sanity check: file should have 744 lines
print(f"Total lines: {len(lines)}")

# Lines 1-12 (0-indexed 0-11): copyright + includes
includes = lines[0:12]

# Lines 567-744 (0-indexed 566-end): WS1850S block
ws1850s_block = lines[566:]

# Fix wrong i2c bus function name
ws1850s_block = [l.replace("board_get_porta_i2c_bus",
                            "board_get_i2c_bus") for l in ws1850s_block]

MISSING = r"""
// ---------------------------------------------------------------------------
// Low-level transceive (send + receive via FIFO)
// ---------------------------------------------------------------------------

bool RfidManager::transceive(const uint8_t* txBuf, uint8_t txLen,
                              uint8_t* rxBuf, uint8_t& rxLen)
{
    writeReg(kCommandReg, kCmd_Idle);
    writeReg(kComIrqReg,  0x7F);   // clear all IRQ bits

    // Flush FIFO
    uint8_t fc = 0;
    readReg(kFIFOLevelReg, fc);
    writeReg(kFIFOLevelReg, fc | 0x80);  // FlushBuffer

    for (uint8_t i = 0; i < txLen; i++) {
        writeReg(kFIFODataReg, txBuf[i]);
    }

    writeReg(kCommandReg, kCmd_Transceive);

    // Set StartSend bit
    uint8_t bf = 0;
    readReg(kBitFramingReg, bf);
    writeReg(kBitFramingReg, bf | 0x80);

    // Poll for Rx or timeout (~25 ms via hardware timer)
    uint8_t irq = 0;
    for (uint16_t i = 0; i < 2000; i++) {
        readReg(kComIrqReg, irq);
        if (irq & 0x31) break;   // RxIRq | IdleIRq | TimerIRq
        vTaskDelay(pdMS_TO_TICKS(1));
    }

    // Clear StartSend
    readReg(kBitFramingReg, bf);
    writeReg(kBitFramingReg, bf & ~0x80);

    if (!(irq & 0x21)) return false;   // timeout

    uint8_t err = 0;
    readReg(kErrorReg, err);
    if (err & 0x13) return false;      // BufferOvfl | ParityErr | ProtocolErr

    uint8_t fifoLen = 0;
    readReg(kFIFOLevelReg, fifoLen);
    rxLen = fifoLen;
    for (uint8_t i = 0; i < fifoLen; i++) {
        readReg(kFIFODataReg, rxBuf[i]);
    }
    return true;
}

// ---------------------------------------------------------------------------
// CRC-A calculation using the chip's hardware CRC engine
// ---------------------------------------------------------------------------

bool RfidManager::calcCRC(const uint8_t* data, uint8_t len,
                           uint8_t& crcH, uint8_t& crcL)
{
    writeReg(kCommandReg, kCmd_Idle);
    writeReg(kDivIrqReg,  0x04);    // clear CRCIRq

    uint8_t fc = 0;
    readReg(kFIFOLevelReg, fc);
    writeReg(kFIFOLevelReg, fc | 0x80);  // FlushBuffer

    for (uint8_t i = 0; i < len; i++) {
        writeReg(kFIFODataReg, data[i]);
    }
    writeReg(kCommandReg, kCmd_CalcCRC);

    for (uint16_t i = 0; i < 5000; i++) {
        uint8_t irq = 0;
        readReg(kDivIrqReg, irq);
        if (irq & 0x04) break;   // CRCIRq
        vTaskDelay(pdMS_TO_TICKS(1));
    }
    writeReg(kCommandReg, kCmd_Idle);
    readReg(kCRCResultRegH, crcH);
    readReg(kCRCResultRegL, crcL);
    return true;
}

// ---------------------------------------------------------------------------
// NFC-A card operations
// ---------------------------------------------------------------------------

bool RfidManager::detectCard()
{
    writeReg(kBitFramingReg, 0x07);   // 7-bit short frame for WUPA

    const uint8_t tx[1] = {kPICC_WUPA};
    uint8_t       rx[2] = {};
    uint8_t       rxLen = 0;

    return transceive(tx, 1, rx, rxLen) && rxLen >= 1;
}

bool RfidManager::selectCard()
{
    writeReg(kBitFramingReg, 0x00);

    // Anti-collision cascade level 1
    const uint8_t anticoll[2] = {kPICC_ANTICOLL, 0x20};
    uint8_t       uid[5]      = {};
    uint8_t       rxLen       = 0;

    if (!transceive(anticoll, 2, uid, rxLen) || rxLen < 5) return false;

    // Select card with full UID + CRC
    uint8_t selFrame[9] = {kPICC_SELECT, 0x70,
                            uid[0], uid[1], uid[2], uid[3], uid[4], 0, 0};
    uint8_t crcH = 0, crcL = 0;
    calcCRC(selFrame, 7, crcH, crcL);
    selFrame[7] = crcH;
    selFrame[8] = crcL;

    uint8_t sak[3] = {};
    if (!transceive(selFrame, 9, sak, rxLen) || rxLen < 1) return false;

    return true;
}

bool RfidManager::readPage(uint8_t page, uint8_t buf[16])
{
    uint8_t tx[4] = {kPICC_READ_PAGE, page, 0, 0};
    uint8_t crcH = 0, crcL = 0;
    calcCRC(tx, 2, crcH, crcL);
    tx[2] = crcH;
    tx[3] = crcL;

    uint8_t rx[18] = {};
    uint8_t rxLen  = 0;

    if (!transceive(tx, 4, rx, rxLen) || rxLen < 16) return false;
    memcpy(buf, rx, 16);
    return true;
}

bool RfidManager::readNtag215(std::vector<uint8_t>& outData)
{
    // NTAG215 user data: pages 4..129 (126 pages x 4 bytes = 504 bytes)
    outData.clear();
    outData.reserve(504);

    for (uint8_t page = 4; page < 130; page += 4) {
        uint8_t buf[16] = {};
        if (!readPage(page, buf)) return false;

        for (int i = 0; i < 4 && (page + i) < 130; i++) {
            outData.insert(outData.end(), buf + i * 4, buf + i * 4 + 4);
        }
    }
    return true;
}

void RfidManager::haltCard()
{
    uint8_t tx[4] = {kPICC_HLTA, 0x00, 0, 0};
    uint8_t crcH = 0, crcL = 0;
    calcCRC(tx, 2, crcH, crcL);
    tx[2] = crcH;
    tx[3] = crcL;

    uint8_t rx[4] = {};
    uint8_t rxLen = 0;
    transceive(tx, 4, rx, rxLen);   // no response expected from HLTA
}

}  // namespace stackchan::rfid
"""

new_content = "".join(includes) + "".join(ws1850s_block) + MISSING

with open(SRC, "w", encoding="utf-8", newline="\n") as f:
    f.write(new_content)

print("Done. New file written.")
with open(SRC, encoding="utf-8") as f:
    new_lines = f.readlines()
print(f"New line count: {len(new_lines)}")
