/**
 * NDEF wrapper for SCTagFormat v1 binary.
 *
 * Wraps the raw binary produced by `encode()` in a standard NDEF message so
 * that third-party NFC apps (e.g. NFC Tools Pro) can write it to an NTAG215.
 *
 * The firmware's TagParser::parse() auto-detects the 0x03 TLV header and
 * strips the wrapper before parsing – so raw and NDEF-wrapped tags both work.
 *
 * NDEF record spec used:
 *   TNF = 0x04 (External Type)
 *   Type = "stackchan.io:tag"  (16 bytes, ASCII)
 *   Payload = SCTagFormat v1 binary
 *
 * NTAG215 user memory layout after wrapping:
 *   Page 4+, byte 0  : 0x03  (NDEF Message TLV type)
 *   Page 4+, byte 1  : 0xFF  (3-byte length prefix, used when record ≥ 255 B)
 *   Page 4+, bytes 2-3: big-endian record length
 *   Page 4+, bytes 4+: NDEF Record (header, type len, payload len, type, payload)
 *   Last byte        : 0xFE  (Terminator TLV)
 *
 * Overhead: 1+3 (TLV) + 1+1+4+16 (record meta) + 1 (terminator) = 27 bytes
 * Max usable payload inside NTAG215 (504 - 27 = 477 bytes).
 */

export const NDEF_EXTERNAL_TYPE = "stackchan.io:tag"; // 16 bytes

/** Maximum SCTagFormat v1 payload that fits inside an NDEF-wrapped NTAG215 */
export const NDEF_MAX_PAYLOAD = 477;

/**
 * Wrap a raw SCTagFormat v1 binary in an NDEF External Type record.
 *
 * @throws if payload.length > NDEF_MAX_PAYLOAD
 */
export function wrapAsNdef(payload: Uint8Array): Uint8Array {
  if (payload.length > NDEF_MAX_PAYLOAD) {
    throw new Error(
      `Payload ${payload.length} B exceeds NDEF capacity ${NDEF_MAX_PAYLOAD} B`
    );
  }

  const type = encodeType(NDEF_EXTERNAL_TYPE); // 16 bytes
  const typeLen = type.length;
  const payloadLen = payload.length;

  // Short Record (SR) flag: set when payload < 256 bytes (saves 3 bytes)
  const sr = payloadLen < 256;

  // NDEF Record Header byte:
  //   bit7 MB=1 (Message Begin)
  //   bit6 ME=1 (Message End)
  //   bit5 CF=0 (not Chunked)
  //   bit4 SR=(payloadLen<256)
  //   bit3 IL=0 (no ID)
  //   bits2-0 TNF=4 (External type)
  const recordHeader = 0b11000100 | (sr ? 0b00010000 : 0);

  const plFieldLen = sr ? 1 : 4; // bytes used for payload-length field
  const recordLen = 1 + 1 + plFieldLen + typeLen + payloadLen;

  // TLV length: if recordLen < 255 use 1 byte, else 3 bytes (0xFF hi lo)
  const tlvLenLen = recordLen < 255 ? 1 : 3;
  const total = 1 + tlvLenLen + recordLen + 1; // TLV-type + TLV-len + record + terminator

  const buf = new Uint8Array(total);
  let i = 0;

  // ── NDEF TLV ──────────────────────────────────────────────────────────────
  buf[i++] = 0x03; // NDEF Message TLV type
  if (tlvLenLen === 1) {
    buf[i++] = recordLen;
  } else {
    buf[i++] = 0xff;
    buf[i++] = (recordLen >> 8) & 0xff;
    buf[i++] = recordLen & 0xff;
  }

  // ── NDEF Record ──────────────────────────────────────────────────────────
  buf[i++] = recordHeader;
  buf[i++] = typeLen;
  if (sr) {
    buf[i++] = payloadLen & 0xff;
  } else {
    buf[i++] = (payloadLen >>> 24) & 0xff;
    buf[i++] = (payloadLen >>> 16) & 0xff;
    buf[i++] = (payloadLen >>> 8) & 0xff;
    buf[i++] = payloadLen & 0xff;
  }
  buf.set(type, i);    i += typeLen;
  buf.set(payload, i); i += payloadLen;

  // ── Terminator TLV ───────────────────────────────────────────────────────
  buf[i++] = 0xfe;

  return buf;
}

/** Decode the outermost NDEF wrapper and return the raw payload. */
export function unwrapNdef(data: Uint8Array): Uint8Array | null {
  if (data.length < 3 || data[0] !== 0x03) return null;

  // Parse TLV length
  let i = 1;
  let msgLen: number;
  if (data[i] === 0xff) {
    if (data.length < i + 3) return null;
    msgLen = (data[i + 1] << 8) | data[i + 2];
    i += 3;
  } else {
    msgLen = data[i++];
  }
  if (data.length < i + msgLen) return null;

  // Parse NDEF record header
  const hdr = data[i++];
  const sr  = (hdr >> 4) & 1;
  const il  = (hdr >> 3) & 1;
  const typeLen = data[i++];

  // Payload length
  let payloadLen: number;
  if (sr) {
    payloadLen = data[i++];
  } else {
    payloadLen = (data[i] << 24) | (data[i+1] << 16) | (data[i+2] << 8) | data[i+3];
    i += 4;
  }

  // Skip ID (if IL set)
  if (il) { const idLen = data[i++]; i += idLen; }

  // Skip type
  i += typeLen;

  if (i + payloadLen > data.length) return null;
  return data.slice(i, i + payloadLen);
}

function encodeType(s: string): Uint8Array {
  return new Uint8Array(s.split("").map(c => c.charCodeAt(0)));
}
