/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 * SPDX-FileCopyrightText: 2026 chibi-shin
 *
 * SPDX-License-Identifier: MIT
 */
#include "tag_parser.h"
#include <cstring>
#include <vector>
#include <zlib.h>

namespace stackchan::rfid {

// ---------------------------------------------------------------------------
// NDEF TLV stripper (auto-detect wrapper written by third-party NFC apps)
//
// Handles NDEF messages with an External Type record. Returns a pointer to the
// inner SCT3 payload, or nullptr if the data is not NDEF-wrapped (i.e. it is a
// raw SCT3 payload starting with 'S' – also fine).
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
// parse()
// ---------------------------------------------------------------------------

std::optional<ParsedTag> TagParser::parse(const uint8_t* data, size_t len)
{
    // 0. Auto-detect & strip NDEF wrapper.
    const uint8_t* payload = data;
    size_t payloadLen      = len;
    if (len > 0 && data[0] == 0x03) {
        size_t stripped      = 0;
        const uint8_t* inner = stripNdefWrapper(data, len, &stripped);
        if (inner) {
            payload    = inner;
            payloadLen = stripped;
        }
    }

    // 1. Container header.
    if (!payload || payloadLen < kContainerHeaderSize) return std::nullopt;
    const auto& hdr = *reinterpret_cast<const ContainerHeader*>(payload);
    if (hdr.magic[0] != kMagic0 || hdr.magic[1] != kMagic1 || hdr.magic[2] != kMagic2 ||
        hdr.magic[3] != kMagic3) {
        return std::nullopt;
    }
    if (hdr.layer_count == 0 || hdr.layer_count > kMaxLayers) return std::nullopt;
    if (hdr.canvas_w == 0 || hdr.canvas_w > kCanvasMaxW || hdr.canvas_h == 0 || hdr.canvas_h > kCanvasMaxH) {
        return std::nullopt;
    }

    // 2. Body, decompressing if needed.
    const uint8_t* bodyPtr = payload + kContainerHeaderSize;
    size_t bodyLen         = payloadLen - kContainerHeaderSize;

    std::vector<uint8_t> inflated;
    if (hdr.flags & kCompressionFlag) {
        constexpr size_t kMaxBody = 8192;
        inflated.resize(kMaxBody);
        uLongf outSize = kMaxBody;
        if (uncompress(inflated.data(), &outSize, bodyPtr, bodyLen) != Z_OK) return std::nullopt;
        inflated.resize(outSize);
        bodyPtr = inflated.data();
        bodyLen = inflated.size();
    }

    // 3. Palette (shared across layers).
    size_t off = 0;
    if (off >= bodyLen) return std::nullopt;
    uint8_t palLen = bodyPtr[off++];
    if (palLen > kMaxPalette) return std::nullopt;
    if (off + (size_t)palLen * 3 > bodyLen) return std::nullopt;

    std::vector<overlay::Color> palette;
    palette.reserve(palLen + 1);
    palette.push_back({0, 0, 0, 0});  // index 0 = transparent
    for (uint8_t i = 0; i < palLen; ++i) {
        palette.push_back({bodyPtr[off], bodyPtr[off + 1], bodyPtr[off + 2], 255});
        off += 3;
    }

    // 4. Layers.
    ParsedTag result;
    result.layers.reserve(hdr.layer_count);

    for (uint8_t l = 0; l < hdr.layer_count; ++l) {
        if (off + kLayerHeaderSize > bodyLen) return std::nullopt;
        const auto& lh = *reinterpret_cast<const LayerHeader*>(bodyPtr + off);
        off += kLayerHeaderSize;

        if (lh.w == 0 || lh.w > kCanvasMaxW || lh.h == 0 || lh.h > kCanvasMaxH) return std::nullopt;
        size_t pxBytes = packedPixelBytes(lh.w, lh.h);
        if (off + pxBytes > bodyLen) return std::nullopt;

        TagLayer layer;
        layer.image.width   = lh.w;
        layer.image.height  = lh.h;
        layer.image.format  = overlay::PixelFormat::Index4;
        layer.image.palette = palette;
        layer.image.pixels.assign(bodyPtr + off, bodyPtr + off + pxBytes);
        off += pxBytes;

        layer.config.move     = (lh.move <= static_cast<uint8_t>(overlay::Move::FeedD))
                                    ? static_cast<overlay::Move>(lh.move)
                                    : overlay::Move::None;
        layer.config.fxFlags  = lh.fxflags;
        layer.config.speed    = lh.speed;
        layer.config.origin_x = lh.origin_x;
        layer.config.origin_y = lh.origin_y;
        layer.config.lifetimeMs = overlay::kLifetimeManaged;  // display while tag is present

        result.layers.push_back(std::move(layer));
    }

    // 5. Optional trailing UTF-8 text field.
    if (hdr.flags & kTextFlag) {
        if (off >= bodyLen) return std::nullopt;
        uint8_t textLen = bodyPtr[off++];
        if (off + textLen > bodyLen) return std::nullopt;
        result.text.assign(reinterpret_cast<const char*>(bodyPtr + off), textLen);
        off += textLen;
    }

    // 6. Optional LED-effect block. Length-prefixed so future writers can
    // append fields without breaking this parser (extras are skipped). A
    // malformed block degrades to the default twinkle instead of failing the
    // whole tag — the artwork is still worth showing.
    if (hdr.flags & kLedFlag) {
        if (off < bodyLen) {
            uint8_t ledLen = bodyPtr[off++];
            if (ledLen >= kLedPayloadBytes && off + ledLen <= bodyLen) {
                TagLedEffect led;
                uint8_t pattern = bodyPtr[off];
                led.pattern     = (pattern <= static_cast<uint8_t>(LedPattern::Off))
                                      ? static_cast<LedPattern>(pattern)
                                      : LedPattern::Twinkle;
                led.speed   = bodyPtr[off + 1];
                led.color_l = bodyPtr[off + 2];
                led.color_r = bodyPtr[off + 3];
                result.led  = led;
            }
            off += ledLen;
        }
    }

    return result;
}

}  // namespace stackchan::rfid
