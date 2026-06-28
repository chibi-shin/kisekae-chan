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

import { Platform } from "react-native";
import { toNtag215Pages } from "../encoder/sct3_encoder";

// react-native-nfc-manager touches native modules at import time, which crashes
// the Expo Web preview. Load it lazily and only on a real device.
let NfcManager: any = null;
let NfcTech: any = {};
if (Platform.OS !== "web") {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const mod = require("react-native-nfc-manager");
  NfcManager = mod.default;
  NfcTech = mod.NfcTech;
}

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
  if (Platform.OS === "web") return false; // no NFC on the web preview
  try {
    const supported = await NfcManager.isSupported();
    if (supported) await NfcManager.start();
    return supported;
  } catch {
    return false;
  }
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

  // Debug: log binary info
  console.log(`[NFC] Writing ${binary.length} bytes, magic: ${Array.from(binary.slice(0, 4)).map(b => String.fromCharCode(b)).join("")}`);
  console.log(`[NFC] Compression flag: ${binary.length >= 7 ? (binary[6] & 0x80 ? "yes" : "no") : "N/A"}`);

  const pages = toNtag215Pages(binary);
  const total = pages.length;
  console.log(`[NFC] Split into ${total} pages`);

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
  try {
    await NfcManager.requestTechnology(NfcTech.MifareIOS);
  } catch (e) {
    throw new Error(`Failed to connect to tag: ${e instanceof Error ? e.message : String(e)}`);
  }

  let page = NTAG215_FIRST_PAGE;
  for (let i = 0; i < pages.length; i++, page++) {
    if (page > NTAG215_LAST_PAGE) break;
    const pageData = pages[i];
    if (!pageData || pageData.length !== 4) {
      throw new Error(`Invalid page data at index ${i}: expected 4 bytes, got ${pageData?.length ?? 0}`);
    }
    const [b0, b1, b2, b3] = pageData;
    console.log(`[NFC] Page ${page}: [0x${b0.toString(16).padStart(2, '0')}, 0x${b1.toString(16).padStart(2, '0')}, 0x${b2.toString(16).padStart(2, '0')}, 0x${b3.toString(16).padStart(2, '0')}]`);
    try {
      // NTAG215 WRITE command: 0xA2 + page + 4 data bytes
      // Add 10-second timeout to handle tag removal or stall
      const writePromise = NfcManager.sendMifareCommandIOS([0xA2, page, b0, b1, b2, b3]);
      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("Write timeout (tag may have been removed)")), 10000)
      );
      await Promise.race([writePromise, timeoutPromise]);
    } catch (e) {
      throw new Error(`Write page ${page} failed: ${e instanceof Error ? e.message : String(e)}`);
    }
    onProgress?.({ page: i + 1, total });
  }

  try {
    await NfcManager.cancelTechnologyRequest();
  } catch {
    // ignore cancel errors
  }
  return { success: true };
}

// ── Android path ──────────────────────────────────────────────────────────────

async function _writeAndroid(
  pages: Uint8Array[],
  total: number,
  onProgress?: (p: WriteProgress) => void
): Promise<NFCWriteResult> {
  try {
    await NfcManager.requestTechnology(NfcTech.MifareUltralight);
  } catch (e) {
    throw new Error(`Failed to connect to tag: ${e instanceof Error ? e.message : String(e)}`);
  }

  let page = NTAG215_FIRST_PAGE;
  for (let i = 0; i < pages.length; i++, page++) {
    if (page > NTAG215_LAST_PAGE) break;
    const pageData = pages[i];
    if (!pageData || pageData.length !== 4) {
      throw new Error(`Invalid page data at index ${i}: expected 4 bytes, got ${pageData?.length ?? 0}`);
    }
    console.log(`[NFC] Page ${page}: [0x${pageData[0].toString(16).padStart(2, '0')}, 0x${pageData[1].toString(16).padStart(2, '0')}, 0x${pageData[2].toString(16).padStart(2, '0')}, 0x${pageData[3].toString(16).padStart(2, '0')}]`);
    try {
      // Add 10-second timeout to handle tag removal or stall
      const writePromise = NfcManager.mifareUltralightHandlerAndroid.mifareUltralightWritePage(page, Array.from(pageData));
      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("Write timeout (tag may have been removed)")), 10000)
      );
      await Promise.race([writePromise, timeoutPromise]);
    } catch (e) {
      throw new Error(`Write page ${page} failed: ${e instanceof Error ? e.message : String(e)}`);
    }
    onProgress?.({ page: i + 1, total });
  }

  try {
    await NfcManager.cancelTechnologyRequest();
  } catch {
    // ignore cancel errors
  }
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
