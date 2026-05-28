// ---------------------------------------------------------------------------
// Types mirroring firmware tag_format.h / overlay_config.h
// ---------------------------------------------------------------------------

/** Maps to TagHeader::pixel_format */
export const enum PixelFormat {
  Mono   = 0,  // 1 bpp – pixel 0 = transparent, pixel 1 = foreground
  Index2 = 1,  // 2 bpp – index 0 = transparent, indices 1-3 = 3 colors
  Index4 = 2,  // 4 bpp – index 0 = transparent, indices 1-15 = 15 colors
}

/** Compression flag: bit 7 of pixel_format (0x80 = compressed) */
export const COMPRESSION_FLAG = 0x80;

/** Max non-transparent palette entries per format */
export const MAX_COLORS: Record<PixelFormat, number> = {
  [PixelFormat.Mono]:   1,
  [PixelFormat.Index2]: 3,
  [PixelFormat.Index4]: 15,
};

/** Maps to overlay_config.h AnimPreset */
export const enum AnimPreset {
  Static   = 0,
  Float    = 1,
  Bounce   = 2,
  Spin     = 3,
  Pulse    = 4,
  Blink    = 5,
  Orbit    = 6,
  Shake    = 7,
  Bob      = 8,
  Pendulum = 9,
  Heartbeat = 10,
  SlideInL = 11,
  SlideInR = 12,
  SlideInT = 13,
  SlideInB = 14,
  PopIn    = 15,
}

export const ANIM_PRESET_NAMES: Record<AnimPreset, string> = {
  [AnimPreset.Static]:    "Static",
  [AnimPreset.Float]:     "Float",
  [AnimPreset.Bounce]:    "Bounce",
  [AnimPreset.Spin]:      "Spin",
  [AnimPreset.Pulse]:     "Pulse",
  [AnimPreset.Blink]:     "Blink",
  [AnimPreset.Orbit]:     "Orbit",
  [AnimPreset.Shake]:     "Shake",
  [AnimPreset.Bob]:       "Bob",
  [AnimPreset.Pendulum]:  "Pendulum",
  [AnimPreset.Heartbeat]: "Heartbeat",
  [AnimPreset.SlideInL]:  "Slide In ←",
  [AnimPreset.SlideInR]:  "Slide In →",
  [AnimPreset.SlideInT]:  "Slide In ↑",
  [AnimPreset.SlideInB]:  "Slide In ↓",
  [AnimPreset.PopIn]:     "Pop In",
};

/** Maps to overlay_config.h kLifetimeManaged / kLifetimeForever */
export const LIFETIME_MANAGED = 0x0000; // display while tag is present
export const LIFETIME_FOREVER = 0xffff; // never auto-remove

/** RGB color (no alpha – alpha is implicit via index 0 = transparent) */
export interface Color {
  r: number;
  g: number;
  b: number;
}

/** Maps to OverlayConfig */
export interface OverlayConfig {
  preset:    AnimPreset; // default: Static
  speed:     number;     // 0-255, 128 = 1.0×
  x:         number;     // signed int8, pixels from screen center
  y:         number;     // signed int8
  amplitude: number;     // 0-255
  scale:     number;     // 0-255, 128 = 1.0×
  layer:     0 | 1;      // 0 = overlay (front), 1 = underlay (behind face)
  lifetimeMs: number;    // 0 = managed, 0xFFFF = forever, else ms
}

export const DEFAULT_CONFIG: OverlayConfig = {
  preset:    AnimPreset.Static,
  speed:     128,
  x:         0,
  y:         0,
  amplitude: 64,
  scale:     128,
  layer:     0,
  lifetimeMs: LIFETIME_MANAGED,
};

/** Raw RGBA pixel source (width * height * 4 bytes, R G B A order) */
export interface EncodeInput {
  width:   number;       // 1-64
  height:  number;       // 1-64
  rgba:    Uint8Array;   // width * height * 4
  format?: PixelFormat;  // auto-selects if omitted
  config?: Partial<OverlayConfig>;
}

export interface EncodeResult {
  binary:       Uint8Array;  // SCTagFormat v1 ready to write to NTAG215
  palette:      Color[];     // non-transparent palette entries (for preview)
  indexedPixels: Uint8Array; // indexed pixels (0=transparent, 1-N=color idx)
  format:       PixelFormat;
  payloadBytes: number;      // total bytes (should be ≤ 504 for NTAG215)
}

/** Dithering algorithm selection */
export type DitherMode = "none" | "floyd" | "bayer2" | "bayer4" | "bayer8";

/** Palette generation mode */
export type PaletteMode = "auto" | "auto_km" | "fixed";
