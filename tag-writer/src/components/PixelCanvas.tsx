/*
 * SPDX-FileCopyrightText: 2026 chibi-shin
 * SPDX-License-Identifier: MIT
 */
/**
 * PixelCanvas – the drawing surface (self-contained viewport).
 *
 * Fills the available space and shows the 64×48 canvas with the faint face
 * guide behind it, each layer as a stacked nearest-neighbor <Image> (active
 * layer at full opacity, the others dimmed), and a grid.
 *
 * Gestures (no ScrollView, so single-finger drag is NOT stolen for scrolling):
 *   · 1 finger  → draw on the active layer (tap or drag)
 *   · 2 fingers → pan + pinch-zoom the canvas
 * The moment a 2nd finger lands the in-progress 1-finger stroke is discarded,
 * so panning/zooming never leaves stray dots behind.
 */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { View, Image, StyleSheet, Platform, PanResponder, Keyboard } from "react-native";
import { useEditorStore } from "../store/useEditorStore";
import { indexedToPngDataUri } from "../encoder/png";
import { FaceGuide } from "./FaceGuide";

const DIM_OPACITY = 0.28;

export function PixelCanvas() {
  const { canvasW, canvasH, layers, activeLayer, colors, zoom, tool, selectedIdx, mirror, applyStroke, bucketFill, setZoom } =
    useEditorStore();
  const cell = zoom;
  const boardW = canvasW * cell;
  const boardH = canvasH * cell;

  const palette = useMemo(() => [{ r: 0, g: 0, b: 0 }, ...colors], [colors]);

  // Live overlay color: selected color for the pen, board background for the
  // eraser (so erasing reads as "clearing" during the stroke).
  const sel = palette[selectedIdx];
  const liveColor = selectedIdx > 0 && sel ? `rgb(${sel.r},${sel.g},${sel.b})` : "#11131c";

  const [vp, setVp] = useState({ w: 0, h: 0 });
  const [pan, setPanState] = useState({ x: 0, y: 0 });
  const panRef = useRef(pan);
  const vpRef = useRef<View>(null);
  const vpOrigin = useRef({ x: 0, y: 0 }); // viewport top-left in window coords
  const pxScale = Math.min(cell, 16); // PNG block size; 1:1 with the board when cell ≤ 16

  // Refs mirror the live values so the PanResponder can be created once and
  // still read current zoom/tool/selection without being recreated mid-gesture
  // (recreating it during a pinch would drop the active touch).
  const cellRef = useRef(cell);
  const toolRef = useRef(tool);
  const selRef = useRef(selectedIdx);
  const mirrorRef = useRef(mirror);
  const dimsRef = useRef({ w: canvasW, h: canvasH });
  const gestureActive = useRef(false);
  cellRef.current = cell;
  toolRef.current = tool;
  selRef.current = selectedIdx;
  mirrorRef.current = mirror;
  dimsRef.current = { w: canvasW, h: canvasH };

  const measure = () => {
    vpRef.current?.measureInWindow((x, y) => {
      vpOrigin.current = { x, y };
    });
  };
  const setPan = (p: { x: number; y: number }) => {
    panRef.current = p;
    setPanState(p);
  };

  // Center the board whenever the viewport / board size changes — but not while
  // a 2-finger gesture is live, so manual pan/pinch isn't yanked back to center.
  useEffect(() => {
    if (vp.w > 0 && !gestureActive.current) {
      setPan({ x: Math.round((vp.w - boardW) / 2), y: Math.round((vp.h - boardH) / 2) });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vp.w, vp.h, boardW, boardH]);

  const gesture = useRef({ mode: null as null | "draw" | "pan" | "bucket" });
  const pinch = useRef({ startDist: 0, startZoom: 5, lastCx: 0, lastCy: 0 });

  // Use absolute page coords minus the viewport origin (locationX is relative to
  // whatever child view received the touch, which causes drawing offset).
  const cellAt = (px: number, py: number) => ({
    bx: Math.floor((px - vpOrigin.current.x - panRef.current.x) / cellRef.current),
    by: Math.floor((py - vpOrigin.current.y - panRef.current.y) / cellRef.current),
  });

  // Live stroke: painted cells accumulate here (cheap overlay) during a pen
  // stroke; committed to the store in one shot on release. This avoids
  // regenerating the layer PNG on every paint event (the main source of lag).
  const [strokeCells, setStrokeCells] = useState<number[]>([]);
  const strokeSet = useRef<Set<number>>(new Set());
  const clearToken = useRef(0); // invalidates pending overlay clears
  const lastCell = useRef<{ bx: number; by: number } | null>(null);

  const addCell = (bx: number, by: number, out: number[]) => {
    const { w, h } = dimsRef.current;
    if (bx < 0 || by < 0 || bx >= w || by >= h) return;
    const push = (p: number) => {
      if (strokeSet.current.has(p)) return;
      strokeSet.current.add(p);
      out.push(p);
    };
    push(by * w + bx);
    if (mirrorRef.current) push(by * w + (w - 1 - bx));
  };

  /** Paint toward (bx,by), Bresenham-interpolating from the previous point so
   * fast finger moves leave a continuous line instead of scattered dots. */
  const paintTo = (bx: number, by: number) => {
    const added: number[] = [];
    const from = lastCell.current;
    if (from && (from.bx !== bx || from.by !== by)) {
      let { bx: x, by: y } = from;
      const dx = Math.abs(bx - x), sx = x < bx ? 1 : -1;
      const dy = -Math.abs(by - y), sy = y < by ? 1 : -1;
      let err = dx + dy;
      while (x !== bx || y !== by) {
        const e2 = 2 * err;
        if (e2 >= dy) { err += dy; x += sx; }
        if (e2 <= dx) { err += dx; y += sy; }
        addCell(x, y, added);
      }
    } else {
      addCell(bx, by, added);
    }
    lastCell.current = { bx, by };
    if (added.length > 0) setStrokeCells((prev) => [...prev, ...added]);
  };

  /** Throw away the in-progress stroke without committing (used when a 2nd
   * finger lands so the gesture becomes a pan/pinch instead of a draw). */
  const discardStroke = () => {
    lastCell.current = null;
    if (strokeSet.current.size === 0 && strokeCells.length === 0) return;
    strokeSet.current = new Set();
    clearToken.current++;
    setStrokeCells([]);
  };

  const commitStroke = () => {
    lastCell.current = null;
    if (strokeSet.current.size === 0) return;
    const v = selRef.current;
    const { w } = dimsRef.current;
    const cells = Array.from(strokeSet.current).map((p) => ({ x: p % w, y: Math.floor(p / w), v }));
    applyStroke(cells);
    strokeSet.current = new Set();
    // Keep the overlay visible for two more frames so the committed layer PNG
    // (regenerated on the next animation frame) has appeared before we remove
    // the overlay — otherwise there is a 1-frame gap where the just-drawn dot
    // vanishes and reappears (the "blink" on finger-up).
    const token = ++clearToken.current;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (clearToken.current === token) setStrokeCells([]);
      })
    );
  };

  const dist = (t: any[]) => Math.hypot(t[0].pageX - t[1].pageX, t[0].pageY - t[1].pageY);
  const centroid = (t: any[]) => ({ x: (t[0].pageX + t[1].pageX) / 2, y: (t[0].pageY + t[1].pageY) / 2 });

  const beginTwoFinger = (touches: any[]) => {
    discardStroke();
    gesture.current.mode = "pan";
    const c = centroid(touches);
    pinch.current = { startDist: dist(touches), startZoom: cellRef.current, lastCx: c.x, lastCy: c.y };
  };

  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (evt) => {
          // Touching the canvas closes the message keyboard if it's open, so the
          // input can be dismissed by tapping the drawing area too.
          Keyboard.dismiss();
          // Refresh the viewport origin so move-event coordinates are accurate.
          // The grant event itself may still use the last known origin, but any
          // drag (which is the common case with a stylus) will be correct.
          measure();
          gestureActive.current = true;
          const touches = evt.nativeEvent.touches;
          if (touches.length >= 2) {
            beginTwoFinger(touches);
            return;
          }
          const { bx, by } = cellAt(evt.nativeEvent.pageX, evt.nativeEvent.pageY);
          if (toolRef.current === "bucket") {
            gesture.current.mode = "bucket";
            bucketFill(bx, by);
          } else {
            gesture.current.mode = "draw";
            strokeSet.current = new Set();
            clearToken.current++;
            lastCell.current = null;
            paintTo(bx, by);
          }
        },
        onPanResponderMove: (evt) => {
          const touches = evt.nativeEvent.touches;
          if (touches.length >= 2) {
            // A 2nd finger arrived (or we're already two-fingered): become a
            // pan/pinch and drop any stray dot from the 1-finger transition.
            if (gesture.current.mode !== "pan") beginTwoFinger(touches);

            const c = centroid(touches);
            const d = dist(touches);
            const p0 = pinch.current;

            // Zoom: scale the cell size by the finger-distance ratio, anchored
            // on the centroid so the canvas grows/shrinks under the fingers.
            let newZoom = p0.startZoom;
            if (p0.startDist > 0) newZoom = Math.round(p0.startZoom * (d / p0.startDist));
            newZoom = Math.max(2, Math.min(20, newZoom));
            if (newZoom !== cellRef.current) {
              const oldCell = cellRef.current;
              const bx = (c.x - vpOrigin.current.x - panRef.current.x) / oldCell;
              const by = (c.y - vpOrigin.current.y - panRef.current.y) / oldCell;
              const nx = c.x - vpOrigin.current.x - bx * newZoom;
              const ny = c.y - vpOrigin.current.y - by * newZoom;
              cellRef.current = newZoom; // reflect immediately for this frame
              setPan({ x: Math.round(nx), y: Math.round(ny) });
              setZoom(newZoom);
            } else {
              // Pan by centroid movement.
              setPan({ x: panRef.current.x + (c.x - p0.lastCx), y: panRef.current.y + (c.y - p0.lastCy) });
            }
            pinch.current.lastCx = c.x;
            pinch.current.lastCy = c.y;
          } else if (gesture.current.mode === "draw") {
            const { bx, by } = cellAt(evt.nativeEvent.pageX, evt.nativeEvent.pageY);
            paintTo(bx, by);
          }
        },
        onPanResponderRelease: () => {
          if (gesture.current.mode === "draw") commitStroke();
          gesture.current.mode = null;
          gestureActive.current = false;
        },
        onPanResponderTerminate: () => {
          if (gesture.current.mode === "draw") commitStroke();
          gesture.current.mode = null;
          gestureActive.current = false;
        },
      }),
    // Created once: all live values are read through refs above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  return (
    <View
      ref={vpRef}
      style={styles.viewport}
      onLayout={(e) => {
        setVp({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height });
        // One RAF lets the native layer finish committing the layout before
        // measureInWindow queries the absolute position.
        requestAnimationFrame(measure);
      }}
      {...responder.panHandlers}
    >
      <View style={[styles.board, { left: pan.x, top: pan.y, width: boardW, height: boardH }]}>
        <FaceGuide cell={cell} />
        {layers.map((layer, i) => (
          <LayerImage
            key={i}
            indexed={layer.indexed}
            visible={layer.visible}
            canvasW={canvasW}
            canvasH={canvasH}
            palette={palette}
            scale={pxScale}
            w={boardW}
            h={boardH}
            active={i === activeLayer}
          />
        ))}
        {strokeCells.length > 0 && (
          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            {strokeCells.map((p) => (
              <StrokeDot key={p} x={p % canvasW} y={Math.floor(p / canvasW)} cell={cell} color={liveColor} />
            ))}
          </View>
        )}
        <Grid w={boardW} h={boardH} cell={cell} cols={canvasW} rows={canvasH} />
        {mirror && (
          <View
            pointerEvents="none"
            style={{ position: "absolute", left: boardW / 2 - 1, top: 0, width: 2, height: boardH, backgroundColor: "#4466cc66" }}
          />
        )}
      </View>
    </View>
  );
}

/** One live-stroke cell. Memoized: strokeCells only ever appends during a
 * stroke, so existing dots skip re-rendering on every paint event. */
const StrokeDot = React.memo(function StrokeDot({
  x, y, cell, color,
}: { x: number; y: number; cell: number; color: string }) {
  return (
    <View
      style={{ position: "absolute", left: x * cell, top: y * cell, width: cell, height: cell, backgroundColor: color }}
    />
  );
});

interface LayerImageProps {
  indexed: Uint8Array;
  visible: boolean;
  canvasW: number;
  canvasH: number;
  palette: { r: number; g: number; b: number }[];
  scale: number;
  w: number;
  h: number;
  active: boolean;
}

function LayerImage({ indexed, visible, canvasW, canvasH, palette, scale, w, h, active }: LayerImageProps) {
  const [uri, setUri] = useState("");
  // Coalesce regeneration to at most once per animation frame, always rendering
  // the freshest data. Regenerating the PNG on every paint event is what made
  // drawing stutter on slower phones.
  const latest = useRef({ indexed, canvasW, canvasH, palette, scale });
  latest.current = { indexed, canvasW, canvasH, palette, scale };
  const scheduled = useRef(false);
  useEffect(() => {
    if (scheduled.current) return;
    scheduled.current = true;
    requestAnimationFrame(() => {
      scheduled.current = false;
      const l = latest.current;
      setUri(indexedToPngDataUri(l.indexed, l.canvasW, l.canvasH, l.palette, l.scale));
    });
  }, [indexed, palette, scale, canvasW, canvasH]);

  if (!visible || !uri) return null;
  return (
    <Image
      source={{ uri }}
      style={[
        StyleSheet.absoluteFill,
        { width: w, height: h, opacity: active ? 1 : DIM_OPACITY },
        Platform.OS === "web" ? ({ imageRendering: "pixelated" } as any) : null,
      ]}
      resizeMode="stretch"
      fadeDuration={0}
    />
  );
}

function Grid({ w, h, cell, cols, rows }: { w: number; h: number; cell: number; cols: number; rows: number }) {
  if (cell < 5) return null; // too dense to be useful
  const lines: React.ReactNode[] = [];
  for (let c = 0; c <= cols; c++) {
    lines.push(<View key={`v${c}`} style={{ position: "absolute", left: c * cell, top: 0, width: 1, height: h, backgroundColor: "#ffffff10" }} />);
  }
  for (let r = 0; r <= rows; r++) {
    lines.push(<View key={`h${r}`} style={{ position: "absolute", left: 0, top: r * cell, width: w, height: 1, backgroundColor: "#ffffff10" }} />);
  }
  return <View pointerEvents="none" style={StyleSheet.absoluteFill}>{lines}</View>;
}

const styles = StyleSheet.create({
  viewport: { flex: 1, overflow: "hidden", backgroundColor: "#0c0e15", borderRadius: 8 },
  board: { position: "absolute", backgroundColor: "#11131c" },
});
