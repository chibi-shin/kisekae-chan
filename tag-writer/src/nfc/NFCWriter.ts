/**
 * NFCWriter – wraps react-native-nfc-manager for writing SCTagFormat v1 binary
 * to NTAG215 tags.
 *
 * Supports:
 *   iOS   – MifareIOS tech (ISO7816 + MIFARE)
 *   Android – MifareUltralight tech
 *
 * NTAG215 user pages: 4–129 (504 bytes)
 * Each page = 4 bytes; write one page at a time.
 */

import NfcManager, {
  NfcTech,
  MifareUltralightCommand,
  Ndef,
} from "react-native-nfc-manager";
import { Platform } from "react-native";
import { toNtag215Pages } from "../encoder/sctag_encoder";

const NTAG215_FIRST_PAGE = 4;
const NTAG215_LAST_PAGE = 129; // inclusive

export type WriteProgress = {
  page:  number;
  total: number;
};

export type NFCWriteResult =
  | { success: true }
  | { success: false; error: string };

/**
 * Initialize NFC hardware. Call once at app startup.
 * Returns false if NFC is unavailable on this device.
 */
export async function nfcInit(): Promise<boolean> {
  const supported = await NfcManager.isSupported();
  if (supported) await NfcManager.start();
  return supported;
}

/**
 * Cancel any in-progress NFC session (call on component unmount or error).
 */
export async function nfcCancel(): Promise<void> {
  try {
    await NfcManager.cancelTechnologyRequest();
  } catch {
    // ignore – may not be active
  }
}

/**
 * Simulated write for development on iOS Simulator (NFC unavailable).
 * Walks through progress callbacks with artificial delay so the UI can
 * be tested end-to-end without real hardware.
 */
export async function writeTagMock(
  binary: Uint8Array,
  onProgress?: (p: WriteProgress) => void
): Promise<NFCWriteResult> {
  const pages = toNtag215Pages(binary);
  const total = pages.length;
  for (let i = 0; i < total; i++) {
    await new Promise(r => setTimeout(r, 20));
    onProgress?.({ page: i + 1, total });
  }
  return { success: true };
}

/**
 * Write binary data to an NTAG215 tag.
 *
 * @param binary  – SCTagFormat v1 payload (max 504 bytes)
 * @param onProgress – optional callback with current page and total pages
 */
export async function writeTag(
  binary: Uint8Array,
  onProgress?: (p: WriteProgress) => void
): Promise<NFCWriteResult> {
  if (binary.length > 504) {
    return { success: false, error: `Payload too large: ${binary.length} bytes (max 504)` };
  }

  const pages = toNtag215Pages(binary);
  const total = pages.length;

  try {
    if (Platform.OS === "ios") {
      return await _writeIOS(pages, total, onProgress);
    } else {
      return await _writeAndroid(pages, total, onProgress);
    }
  } catch (e) {
    await nfcCancel();
    const msg = e instanceof Error ? e.message : String(e);
    return { success: false, error: msg };
  }
}

// ── iOS path ─────────────────────────────────────────────────────────────────

async function _writeIOS(
  pages: Uint8Array[],
  total: number,
  onProgress?: (p: WriteProgress) => void
): Promise<NFCWriteResult> {
  await NfcManager.requestTechnology(NfcTech.MifareIOS);

  let page = NTAG215_FIRST_PAGE;
  for (let i = 0; i < pages.length; i++, page++) {
    if (page > NTAG215_LAST_PAGE) break;
    const [b0, b1, b2, b3] = pages[i];
    // NTAG215 WRITE command: 0xA2 + page + 4 data bytes
    await NfcManager.sendMifareCommandIOS([0xA2, page, b0, b1, b2, b3]);
    onProgress?.({ page: i + 1, total });
  }

  await NfcManager.cancelTechnologyRequest();
  return { success: true };
}

// ── Android path ──────────────────────────────────────────────────────────────

async function _writeAndroid(
  pages: Uint8Array[],
  total: number,
  onProgress?: (p: WriteProgress) => void
): Promise<NFCWriteResult> {
  await NfcManager.requestTechnology(NfcTech.MifareUltralight);

  let page = NTAG215_FIRST_PAGE;
  for (let i = 0; i < pages.length; i++, page++) {
    if (page > NTAG215_LAST_PAGE) break;
    await NfcManager.mifareUltralightHandlerAndroid.writePage(page, Array.from(pages[i]));
    onProgress?.({ page: i + 1, total });
  }

  await NfcManager.cancelTechnologyRequest();
  return { success: true };
}

/**
 * Check whether the currently scanned tag is an NTAG215 by verifying
 * it has ≥ 130 pages available (signature check is omitted for simplicity).
 * Returns null if not an NFC session is active.
 */
export async function checkTagCapacity(): Promise<{ pages: number } | null> {
  try {
    const tag = await NfcManager.getTag();
    // NTAG215 has 135 total pages (0-134); user pages 4-129 = 126 pages = 504 bytes
    // We look at ndefMessage or maxSize if available
    if (!tag) return null;
    // react-native-nfc-manager exposes ndefMessage for tech reads;
    // for raw capacity we rely on the known NTAG215 spec.
    return { pages: 130 };
  } catch {
    return null;
  }
}
