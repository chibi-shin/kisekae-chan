/*
 * SPDX-FileCopyrightText: 2026 chibi-shin
 * SPDX-License-Identifier: MIT
 */
/**
 * useEditorStore – state for the SCT3 multi-layer pixel-art editor.
 *
 * Canvas is 64×48 logical pixels (→ 320×240 on the StackChan at 5×). Up to 3
 * layers share one palette of ≤15 opaque colors (index 0 = transparent).
 */
import { create } from "zustand";
import {
  encodeSct3,
  expandToCanvas,
  Sct3EncodeResult,
  Sct3Decoded,
  Sct3LedEffect,
  DEFAULT_LED_EFFECT,
  LED_COLOR_AUTO,
  Move,
  FX_RANDOM_SHIFT,
  Color,
  CANVAS_W,
  CANVAS_H,
  MAX_LAYERS,
  MAX_PALETTE,
  TAG_CAPACITY,
} from "../encoder/sct3_encoder";

export interface EditorLayer {
  indexed: Uint8Array; // CANVAS_W*CANVAS_H, 0 = transparent, 1..N = palette
  move: number;        // Move (single travel preset)
  fxFlags: number;     // FxFlag bits (enable low nibble + random high nibble)
  speed: number;       // 0-255
  visible: boolean;
  name: string;
}

/** Default 8-color palette (indices 1..8). */
const DEFAULT_COLORS: Color[] = [
  { r: 0, g: 0, b: 0 },
  { r: 255, g: 255, b: 255 },
  { r: 255, g: 64, b: 64 },
  { r: 255, g: 200, b: 0 },
  { r: 64, g: 220, b: 96 },
  { r: 64, g: 160, b: 255 },
  { r: 180, g: 96, b: 255 },
  { r: 255, g: 128, b: 200 },
];

function makeLayer(name: string): EditorLayer {
  return {
    indexed: new Uint8Array(CANVAS_W * CANVAS_H),
    move: Move.None,
    fxFlags: 0,
    speed: 128,
    visible: true,
    name,
  };
}

const HISTORY_LIMIT = 60;

/** Deep-copy the layer array (pixel buffers included) for the undo history. */
function cloneLayers(layers: EditorLayer[]): EditorLayer[] {
  return layers.map((l) => ({ ...l, indexed: new Uint8Array(l.indexed) }));
}

function pushHistory(stack: EditorLayer[][], snap: EditorLayer[]): EditorLayer[][] {
  const next = stack.length >= HISTORY_LIMIT ? stack.slice(1) : stack.slice();
  next.push(snap);
  return next;
}

export type Tool = "pen" | "bucket";

interface EditorState {
  canvasW: number;
  canvasH: number;

  colors: Color[];          // palette[1..N]; index 0 is transparent (not stored here)
  selectedIdx: number;      // value painted: 0 = eraser, 1..colors.length = color
  setSelectedIdx: (i: number) => void;
  setColor: (idx: number, c: Color) => void; // idx is 1..colors.length
  addColor: () => void;
  removeColor: (idx: number) => void;

  layers: EditorLayer[];
  activeLayer: number;
  setActiveLayer: (i: number) => void;
  toggleVisible: (i: number) => void;
  setLayerMove: (i: number, move: number) => void;
  /** Toggle an effect on/off (enable bit). Clears its random bit when disabled. */
  toggleLayerFx: (i: number, bit: number) => void;
  /** Toggle the random/periodic flag for an (enabled) effect. */
  toggleLayerFxRandom: (i: number, bit: number) => void;
  setLayerSpeed: (i: number, speed: number) => void;
  clearLayer: (i: number) => void;

  /** Commit a whole pen stroke at once: one history entry, one re-render. */
  applyStroke: (cells: { x: number; y: number; v: number }[]) => void;
  /** Flood-fill the connected region at (x,y) on the active layer. */
  bucketFill: (x: number, y: number) => void;

  tool: Tool;
  setTool: (t: Tool) => void;

  /** Mirror mode: strokes/fills are reflected across the vertical center line. */
  mirror: boolean;
  toggleMirror: () => void;

  // ── undo / redo ─────────────────────────────────────────────────────────
  past: EditorLayer[][];
  future: EditorLayer[][];
  undo: () => void;
  redo: () => void;

  zoom: number;             // editor cell size in screen px
  setZoom: (z: number) => void;

  /** Optional message embedded in the tag; the AI agent reacts to it on read. */
  text: string;
  setText: (t: string) => void;

  /** Body-LED effect written to the tag (default twinkle → block omitted). */
  led: Sct3LedEffect;
  setLed: (patch: Partial<Sct3LedEffect>) => void;

  /** Replace the whole editor with a tag decoded from NFC (clears undo history). */
  loadDecoded: (dec: Sct3Decoded) => void;

  targetCapacity: number;   // bytes; drives the fit indicator
  setTargetCapacity: (bytes: number) => void;

  /** Bumped on every pixel/palette/layer mutation so views re-render. */
  rev: number;

  /** Encode current state to SCT3 (recomputed on demand). */
  encode: () => Sct3EncodeResult;
}

export const useEditorStore = create<EditorState>((set, get) => ({
  canvasW: CANVAS_W,
  canvasH: CANVAS_H,

  colors: DEFAULT_COLORS.slice(1), // drop the leading black-as-placeholder; keep real colors
  selectedIdx: 1,
  setSelectedIdx: (i) => set({ selectedIdx: i }),
  setColor: (idx, c) =>
    set((s) => {
      const colors = [...s.colors];
      colors[idx - 1] = c;
      return { colors, rev: s.rev + 1 };
    }),
  addColor: () =>
    set((s) => {
      if (s.colors.length >= MAX_PALETTE) return s;
      return { colors: [...s.colors, { r: 200, g: 200, b: 200 }], rev: s.rev + 1 };
    }),
  removeColor: (idx) =>
    set((s) => {
      if (s.colors.length <= 1) return s;
      const colors = s.colors.filter((_, i) => i !== idx - 1);
      // Re-map pixels: remove deleted index, shift higher indices down.
      const layers = s.layers.map((l) => {
        const next = new Uint8Array(l.indexed);
        for (let p = 0; p < next.length; p++) {
          if (next[p] === idx) next[p] = 0;
          else if (next[p] > idx) next[p] -= 1;
        }
        return { ...l, indexed: next };
      });
      const selectedIdx = Math.min(s.selectedIdx, colors.length);
      // LED color picks reference palette indices too: drop → auto, shift down.
      const remapLed = (v: number) =>
        v >= 1 && v <= MAX_PALETTE ? (v === idx ? LED_COLOR_AUTO : v > idx ? v - 1 : v) : v;
      const led = { ...s.led, colorL: remapLed(s.led.colorL), colorR: remapLed(s.led.colorR) };
      return { colors, layers, selectedIdx, led, rev: s.rev + 1 };
    }),

  layers: [makeLayer("レイヤー1"), makeLayer("レイヤー2"), makeLayer("レイヤー3")],
  activeLayer: 0,
  setActiveLayer: (i) => set({ activeLayer: i }),
  toggleVisible: (i) =>
    set((s) => {
      const layers = [...s.layers];
      layers[i] = { ...layers[i], visible: !layers[i].visible };
      return { layers, rev: s.rev + 1 };
    }),
  setLayerMove: (i, move) =>
    set((s) => {
      const layers = [...s.layers];
      layers[i] = { ...layers[i], move };
      return { layers, rev: s.rev + 1 };
    }),
  toggleLayerFx: (i, bit) =>
    set((s) => {
      const layers = [...s.layers];
      const cur = layers[i].fxFlags;
      const on = (cur & bit) !== 0;
      // toggle enable; when turning off, also drop its random bit
      const next = on ? cur & ~bit & ~(bit << FX_RANDOM_SHIFT) : cur | bit;
      layers[i] = { ...layers[i], fxFlags: next };
      return { layers, rev: s.rev + 1 };
    }),
  toggleLayerFxRandom: (i, bit) =>
    set((s) => {
      const layers = [...s.layers];
      const cur = layers[i].fxFlags;
      if (!(cur & bit)) return s; // only meaningful when the effect is enabled
      layers[i] = { ...layers[i], fxFlags: cur ^ (bit << FX_RANDOM_SHIFT) };
      return { layers, rev: s.rev + 1 };
    }),
  setLayerSpeed: (i, speed) =>
    set((s) => {
      const layers = [...s.layers];
      layers[i] = { ...layers[i], speed };
      return { layers, rev: s.rev + 1 };
    }),
  clearLayer: (i) =>
    set((s) => {
      const layers = [...s.layers];
      layers[i] = { ...layers[i], indexed: new Uint8Array(s.canvasW * s.canvasH) };
      return { layers, rev: s.rev + 1, past: pushHistory(s.past, cloneLayers(s.layers)), future: [] };
    }),

  applyStroke: (cells) =>
    set((s) => {
      if (cells.length === 0) return s;
      const layer = s.layers[s.activeLayer];
      if (!layer.visible) return s;
      const w = s.canvasW, h = s.canvasH;
      const next = new Uint8Array(layer.indexed);
      let changed = false;
      for (const { x, y, v } of cells) {
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const p = y * w + x;
        if (next[p] !== v) {
          next[p] = v;
          changed = true;
        }
      }
      if (!changed) return s;
      const snapshot = cloneLayers(s.layers); // pre-stroke state for undo
      const layers = [...s.layers];
      layers[s.activeLayer] = { ...layer, indexed: next };
      return { layers, rev: s.rev + 1, past: pushHistory(s.past, snapshot), future: [] };
    }),

  bucketFill: (x, y) =>
    set((s) => {
      const { canvasW: w, canvasH: h } = s;
      if (x < 0 || y < 0 || x >= w || y >= h) return s;
      const layer = s.layers[s.activeLayer];
      if (!layer.visible) return s;
      const repl = s.selectedIdx;

      const next = new Uint8Array(layer.indexed);
      const fillAt = (sx: number, sy: number) => {
        const target = next[sy * w + sx];
        if (target === repl) return false; // no-op
        const stack: number[] = [sx, sy]; // flat [x0,y0, x1,y1, ...]
        while (stack.length) {
          const cy = stack.pop()!;
          const cx = stack.pop()!;
          if (cx < 0 || cy < 0 || cx >= w || cy >= h) continue;
          const idx = cy * w + cx;
          if (next[idx] !== target) continue;
          next[idx] = repl;
          stack.push(cx + 1, cy, cx - 1, cy, cx, cy + 1, cx, cy - 1);
        }
        return true;
      };

      let changed = fillAt(x, y);
      // Mirror mode: also fill the reflected region (same undo entry). Runs on
      // the already-filled buffer, so overlapping regions fill exactly once.
      if (s.mirror) changed = fillAt(w - 1 - x, y) || changed;
      if (!changed) return s;

      const snapshot = cloneLayers(s.layers); // pre-fill state for undo
      const layers = [...s.layers];
      layers[s.activeLayer] = { ...layer, indexed: next };
      return { layers, rev: s.rev + 1, past: pushHistory(s.past, snapshot), future: [] };
    }),

  tool: "pen",
  setTool: (t) => set({ tool: t }),

  mirror: false,
  toggleMirror: () => set((s) => ({ mirror: !s.mirror })),

  past: [],
  future: [],
  undo: () =>
    set((s) => {
      if (s.past.length === 0) return s;
      const prev = s.past[s.past.length - 1];
      return {
        layers: prev,
        past: s.past.slice(0, -1),
        future: pushHistory(s.future, cloneLayers(s.layers)),
        rev: s.rev + 1,
      };
    }),
  redo: () =>
    set((s) => {
      if (s.future.length === 0) return s;
      const nextLayers = s.future[s.future.length - 1];
      return {
        layers: nextLayers,
        future: s.future.slice(0, -1),
        past: pushHistory(s.past, cloneLayers(s.layers)),
        rev: s.rev + 1,
      };
    }),

  zoom: 5,
  setZoom: (z) => set({ zoom: Math.max(2, Math.min(20, z)) }),

  text: "",
  setText: (t) => set((s) => ({ text: t, rev: s.rev + 1 })),

  led: { ...DEFAULT_LED_EFFECT },
  setLed: (patch) => set((s) => ({ led: { ...s.led, ...patch }, rev: s.rev + 1 })),

  loadDecoded: (dec) =>
    set((s) => {
      const canvasW = dec.canvasW || CANVAS_W;
      const canvasH = dec.canvasH || CANVAS_H;
      // dec.palette[0] is the transparent placeholder; real colors start at [1].
      const colors = dec.palette.slice(1).map((c) => ({ r: c.r, g: c.g, b: c.b }));
      const layers: EditorLayer[] = dec.layers.map((L, i) => ({
        indexed: expandToCanvas(L, canvasW, canvasH),
        move: L.move,
        fxFlags: L.fxFlags,
        speed: L.speed,
        visible: true,
        name: `レイヤー${i + 1}`,
      }));
      while (layers.length < MAX_LAYERS) layers.push(makeLayer(`レイヤー${layers.length + 1}`));
      return {
        canvasW,
        canvasH,
        colors: colors.length ? colors : DEFAULT_COLORS.slice(1),
        selectedIdx: 1,
        layers,
        activeLayer: 0,
        text: dec.text ?? "",
        led: dec.led ? { ...dec.led } : { ...DEFAULT_LED_EFFECT },
        past: [],
        future: [],
        rev: s.rev + 1,
      };
    }),

  targetCapacity: TAG_CAPACITY.NTAG215,
  setTargetCapacity: (bytes) => set({ targetCapacity: bytes }),

  rev: 0,

  encode: () => {
    const s = get();
    return encodeSct3({
      canvasW: s.canvasW,
      canvasH: s.canvasH,
      palette: s.colors,
      layers: s.layers
        .filter((l) => l.visible)
        .map((l) => ({ indexed: l.indexed, move: l.move, fxFlags: l.fxFlags, speed: l.speed })),
      text: s.text,
      led: s.led,
      compress: true,
    });
  },
}));
