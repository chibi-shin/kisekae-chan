/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 *
 * SPDX-License-Identifier: MIT
 */
#include "tag_parser.h"
#include <stackchan/vector/vector_renderer.h>
#include <cstring>
#include <vector>
#include <zlib.h>

namespace stackchan::rfid {

// ---------------------------------------------------------------------------
// NDEF TLV stripper (auto-detect wrapper written by third-party NFC apps)
//
// Handles NDEF messages with External Type "stackchan.io:tag".
// Returns pointer to the inner SCTagFormat v1 payload, or nullptr if the
// data is not NDEF-wrapped (i.e. it is raw SCTagFormat v1 – also fine).
//
// Supports:
//   - 1-byte and 3-byte TLV length fields (L < 255 and L >= 255)
//   - Short Record (SR flag) and normal records
//   - ID field (IL flag, skipped)
// ---------------------------------------------------------------------------
static const uint8_t* stripNdefWrapper(const uint8_t* data, size_t len, size_t* outLen)
{
    // Must start with NDEF Message TLV type byte 0x03
    if (!data || len < 3 || data[0] != 0x03) return nullptr;

    size_t i = 1;

    // TLV length
    size_t msgLen;
    if (data[i] == 0xFF) {
        if (len < i + 3) return nullptr;
        msgLen = ((size_t)data[i + 1] << 8) | data[i + 2];
        i += 3;
    } else {
        msgLen = data[i++];
    }
    if (len < i + msgLen) return nullptr;

    // NDEF Record header
    if (i >= len) return nullptr;
    uint8_t hdr = data[i++];
    bool sr     = (hdr >> 4) & 0x01;  // Short Record
    bool il     = (hdr >> 3) & 0x01;  // ID Length present
    // (TNF and type are not validated – firmware accepts any external type)

    if (i >= len) return nullptr;
    uint8_t typeLen = data[i++];

    // Payload length (1 byte if SR, 4 bytes otherwise)
    size_t payloadLen;
    if (sr) {
        if (i >= len) return nullptr;
        payloadLen = data[i++];
    } else {
        if (i + 4 > len) return nullptr;
        payloadLen =
            ((size_t)data[i] << 24) | ((size_t)data[i + 1] << 16) | ((size_t)data[i + 2] << 8) | (size_t)data[i + 3];
        i += 4;
    }

    // Skip ID field
    if (il) {
        if (i >= len) return nullptr;
        uint8_t idLen = data[i++];
        if (i + idLen > len) return nullptr;
        i += idLen;
    }

    // Skip Type field
    if (i + typeLen > len) return nullptr;
    i += typeLen;

    // Payload starts here
    if (i + payloadLen > len) return nullptr;
    *outLen = payloadLen;
    return data + i;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

size_t TagParser::paletteSize(uint8_t fmt)
{
    if (fmt == kFmt4bpp) return 48u;  // 16 colors × 3 bytes (RGB)
    if (fmt == kFmt2bpp) return 12u;  //  4 colors × 3 bytes (RGB)
    return 0u;                        // kFmtMono – no palette bytes
}

size_t TagParser::pixelDataSize(uint8_t w, uint8_t h, uint8_t fmt)
{
    size_t total = (size_t)w * h;
    if (fmt == kFmtMono) return (total + 7) / 8;
    if (fmt == kFmt2bpp) return (total + 3) / 4;
    /* kFmt4bpp */ return (total + 1) / 2;
}

// ---------------------------------------------------------------------------
// parse()
// ---------------------------------------------------------------------------

std::optional<ParsedTag> TagParser::parse(const uint8_t* data, size_t len)
{
    // 0. Auto-detect NDEF wrapper (written by third-party apps like NFC Tools).
    //    If the tag starts with 0x03 (NDEF TLV), strip the wrapper and treat
    //    the inner payload as the raw SCTagFormat v1 binary.
    //    Tags written by our own app start with 'S' (0x53) and skip this step.
    const uint8_t* payload = data;
    size_t payloadLen      = len;
    if (len > 0 && data[0] == 0x03) {
        size_t stripped      = 0;
        const uint8_t* inner = stripNdefWrapper(data, len, &stripped);
        if (inner) {
            payload    = inner;
            payloadLen = stripped;
        }
        // If stripping failed (malformed NDEF), fall through to magic check
        // which will correctly reject the data.
    }

    // 1. Minimum size check
    if (!payload || payloadLen < kHeaderSize) return std::nullopt;

    // 2. Magic check – dispatch to the appropriate sub-parser
    const auto& hdr = *reinterpret_cast<const TagHeader*>(payload);
    if (hdr.magic[0] != kMagic0 || hdr.magic[1] != kMagic1 || hdr.magic[2] != kMagic2) {
        return std::nullopt;
    }

    if (hdr.magic[3] == kMagic3_V2) {
        // SCT2: vector bytecode – rendered entirely in software
        return parseVector(payload, payloadLen);
    }

    if (hdr.magic[3] != kMagic3) {
        return std::nullopt;
    }

    // 3. Dimension check
    if (hdr.width == 0 || hdr.height == 0 || hdr.width > 64 || hdr.height > 64) {
        return std::nullopt;
    }

    // 4. Format check and decompression
    bool isCompressed = (hdr.pixel_format & kCompressionFlag) != 0;
    uint8_t actualFormat = hdr.pixel_format & 0x7F;
    if (actualFormat > kFmt4bpp) return std::nullopt;

    std::vector<uint8_t> decompressed;
    const uint8_t* actualPayload = payload;
    size_t actualPayloadLen       = payloadLen;

    if (isCompressed) {
        const uint8_t* compressedData = payload + kHeaderSize;
        size_t compressedLen           = payloadLen - kHeaderSize;
        size_t maxDecompressed         = 3000;
        decompressed.resize(maxDecompressed);

        uLongf decompressedSize = maxDecompressed;
        int zlibResult          = uncompress(decompressed.data(), &decompressedSize, compressedData, compressedLen);
        if (zlibResult != Z_OK) return std::nullopt;

        decompressed.resize(decompressedSize);
        std::vector<uint8_t> tempPayload(kHeaderSize + decompressedSize);
        std::memcpy(tempPayload.data(), payload, kHeaderSize);
        std::memcpy(tempPayload.data() + kHeaderSize, decompressed.data(), decompressedSize);
        tempPayload[6] = actualFormat;

        decompressed = tempPayload;
        actualPayload = decompressed.data();
        actualPayloadLen = decompressed.size();
    }

    const auto& actualHdr = *reinterpret_cast<const TagHeader*>(actualPayload);

    // 5. Size check: ensure enough bytes for palette + pixel data
    size_t palSize  = paletteSize(actualFormat);
    size_t pxSize   = pixelDataSize(actualHdr.width, actualHdr.height, actualFormat);
    size_t required = kHeaderSize + palSize + pxSize;
    if (actualPayloadLen < required) return std::nullopt;

    // 6. Build OverlayImage
    overlay::OverlayImage img;
    img.width  = actualHdr.width;
    img.height = actualHdr.height;

    switch (actualFormat) {
        case kFmtMono:
            img.format = overlay::PixelFormat::Mono;
            break;
        case kFmt2bpp:
            img.format = overlay::PixelFormat::Index2;
            break;
        default /*4bpp*/:
            img.format = overlay::PixelFormat::Index4;
            break;
    }

    // Palette: each entry is 3 bytes (R, G, B), index 0 = transparent
    const uint8_t* palPtr = actualPayload + kHeaderSize;
    size_t numColors      = palSize / 3;
    img.palette.resize(numColors + 1);

    if (actualFormat == kFmtMono) {
        img.palette[0] = {255, 255, 255, 255};
    } else {
        img.palette[0] = {0, 0, 0, 0};
        for (size_t i = 0; i < numColors; ++i) {
            img.palette[i + 1] = {palPtr[i * 3], palPtr[i * 3 + 1], palPtr[i * 3 + 2], 255};
        }
    }

    // Pixel data
    const uint8_t* pxPtr = actualPayload + kHeaderSize + palSize;
    img.pixels.assign(pxPtr, pxPtr + pxSize);

    // 7. Build OverlayConfig
    overlay::OverlayConfig cfg;

    uint16_t durationRaw = ((uint16_t)actualHdr.duration_hi << 8) | actualHdr.duration_lo;
    if (durationRaw == kDurationForever) {
        cfg.lifetimeMs = overlay::kLifetimeForever;
    } else if (durationRaw == kDurationPresent) {
        cfg.lifetimeMs = overlay::kLifetimeManaged;
    } else {
        cfg.lifetimeMs = (uint32_t)durationRaw;
    }

    if (actualHdr.anim_preset <= 15) {
        cfg.preset = static_cast<overlay::AnimPreset>(actualHdr.anim_preset);
    } else {
        cfg.preset = overlay::AnimPreset::Static;
    }

    cfg.speed     = actualHdr.anim_speed;
    cfg.x         = actualHdr.x_offset;
    cfg.y         = actualHdr.y_offset;
    cfg.amplitude = actualHdr.amplitude;
    cfg.scale     = actualHdr.scale;
    cfg.layer     = (actualHdr.layer == 0) ? 0u : 1u;

    ParsedTag result;
    result.image  = std::move(img);
    result.config = cfg;
    return result;
}

// ---------------------------------------------------------------------------
// SCT2 vector parser
// ---------------------------------------------------------------------------

std::optional<ParsedTag> TagParser::parseVector(const uint8_t* payload, size_t payloadLen)
{
    if (payloadLen < kHeaderSize) return std::nullopt;

    const auto& hdr = *reinterpret_cast<const TagHeader*>(payload);

    // Dimension check (0 is accepted – VectorRenderer defaults to 64×64)
    if (hdr.width > 64 || hdr.height > 64) return std::nullopt;

    // Build OverlayConfig from the 16-byte header (same fields as SCT1)
    overlay::OverlayConfig cfg;
    uint16_t durationRaw = ((uint16_t)hdr.duration_hi << 8) | hdr.duration_lo;
    if (durationRaw == kDurationForever) {
        cfg.lifetimeMs = overlay::kLifetimeForever;
    } else if (durationRaw == kDurationPresent) {
        cfg.lifetimeMs = overlay::kLifetimeManaged;
    } else {
        cfg.lifetimeMs = static_cast<uint32_t>(durationRaw);
    }

    cfg.preset    = (hdr.anim_preset <= 15)
                        ? static_cast<overlay::AnimPreset>(hdr.anim_preset)
                        : overlay::AnimPreset::Static;
    cfg.speed     = hdr.anim_speed;
    cfg.x         = hdr.x_offset;
    cfg.y         = hdr.y_offset;
    cfg.amplitude = hdr.amplitude;
    cfg.scale     = hdr.scale;
    cfg.layer     = (hdr.layer == 0) ? 0u : 1u;

    // Execute bytecode
    const uint8_t* bytecode = payload + kHeaderSize;
    size_t bytecodeLen      = payloadLen - kHeaderSize;

    vector::VectorRenderer renderer;
    auto frames = renderer.render(bytecode, bytecodeLen, hdr.width, hdr.height);

    if (frames.empty()) return std::nullopt;

    ParsedTag result;
    result.config = cfg;
    result.frames = std::move(frames);
    return result;
}

}  // namespace stackchan::rfid
