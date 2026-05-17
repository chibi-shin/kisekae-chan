/**
 * useTagStore – Zustand store for the tag writer app state.
 *
 * Flow:
 *   1. User picks an image → setSourceImage  → triggers encode()
 *   2. User adjusts palette / dither / size  → triggers encode()
 *   3. User configures animation params       → triggers encode()
 *   4. WriteScreen reads encodedBinary       → writes via NFCWriter
 */

import { create } from "zustand";
import * as ImagePicker from "expo-image-picker";
import {
  PixelFormat,
  AnimPreset,
  DitherMode,
  PaletteMode,
  OverlayConfig,
  Color,
  DEFAULT_CONFIG,
  LIFETIME_FOREVER,
  EncodeResult,
} from "../encoder/types";
import { encode } from "../encoder/sctag_encoder";
import { generatePalette } from "../encoder/quantize";
import { resizeRgba } from "../util/imageUtil";

export const IMAGE_SIZES = [16, 24, 32, 48, 64] as const;
export type ImageSize = typeof IMAGE_SIZES[number];

/** Source image after picking from library / camera */
export interface SourceImage {
  uri:    string;   // local file URI
  width:  number;   // original width
  height: number;   // original height
  rgba:   Uint8Array; // decoded RGBA, original resolution
}

interface TagState {
  // ── source ────────────────────────────────────────────────────────────────
  source: SourceImage | null;
  setSource: (img: SourceImage | null) => void;

  // ── sizing ────────────────────────────────────────────────────────────────
  targetSize: ImageSize;
  setTargetSize: (s: ImageSize) => void;

  // ── format & palette ──────────────────────────────────────────────────────
  format: PixelFormat;
  setFormat: (f: PixelFormat) => void;

  palette: Color[];
  setPaletteEntry: (idx: number, c: Color) => void;

  paletteMode: PaletteMode;
  setPaletteMode: (m: PaletteMode) => void;

  // ── dithering ─────────────────────────────────────────────────────────────
  dither: DitherMode;
  setDither: (d: DitherMode) => void;

  // ── animation config ──────────────────────────────────────────────────────
  config: OverlayConfig;
  updateConfig: (patch: Partial<OverlayConfig>) => void;

  // ── encoded result ────────────────────────────────────────────────────────
  result: EncodeResult | null;
  isEncoding: boolean;
  encodeError: string | null;

  // ── actions ───────────────────────────────────────────────────────────────
  /** Re-run encoder with current settings */
  runEncode: () => void;
  /** Regenerate palette from current source image */
  regeneratePalette: () => void;
}

export const useTagStore = create<TagState>((set, get) => ({
  // ── source ──────────────────────────────────────────────────────────────
  source: null,
  setSource: (img) => {
    set({ source: img });
    if (img) {
      get().regeneratePalette();
    } else {
      set({ result: null });
    }
  },

  // ── sizing ──────────────────────────────────────────────────────────────
  targetSize: 32,
  setTargetSize: (s) => { set({ targetSize: s }); get().runEncode(); },

  // ── format & palette ────────────────────────────────────────────────────
  format: PixelFormat.Index4,
  setFormat: (f) => {
    set({ format: f });
    get().regeneratePalette();
  },

  palette: [],
  setPaletteEntry: (idx, c) => {
    const palette = [...get().palette];
    palette[idx] = c;
    set({ palette });
    get().runEncode();
  },

  paletteMode: "auto_km",
  setPaletteMode: (m) => { set({ paletteMode: m }); get().regeneratePalette(); },

  // ── dithering ───────────────────────────────────────────────────────────
  dither: "floyd",
  setDither: (d) => { set({ dither: d }); get().runEncode(); },

  // ── animation config ────────────────────────────────────────────────────
  config: { ...DEFAULT_CONFIG },
  updateConfig: (patch) => {
    set(s => ({ config: { ...s.config, ...patch } }));
    get().runEncode();
  },

  // ── result ──────────────────────────────────────────────────────────────
  result:      null,
  isEncoding:  false,
  encodeError: null,

  // ── actions ─────────────────────────────────────────────────────────────
  runEncode: () => {
    const { source, targetSize, format, palette, dither, config } = get();
    if (!source) return;

    set({ isEncoding: true, encodeError: null });
    try {
      const scaled = resizeRgba(source.rgba, source.width, source.height, targetSize, targetSize);
      const result = encode(
        { width: targetSize, height: targetSize, rgba: scaled, format, config },
        dither,
        get().paletteMode
      );
      set({ result, palette: result.palette, isEncoding: false });
    } catch (e) {
      set({ isEncoding: false, encodeError: e instanceof Error ? e.message : String(e) });
    }
  },

  regeneratePalette: () => {
    const { source, targetSize, format, paletteMode } = get();
    if (!source) return;

    try {
      const { MAX_COLORS } = require("../encoder/types");
      const scaled = resizeRgba(source.rgba, source.width, source.height, targetSize, targetSize);
      const numColors = MAX_COLORS[format];
      const palette = generatePalette(scaled, numColors, paletteMode);
      set({ palette });
    } catch { /* ignore */ }
    get().runEncode();
  },
}));
