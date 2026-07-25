/*
 * SPDX-FileCopyrightText: 2026 chibi-shin
 * SPDX-License-Identifier: MIT
 */
/**
 * ColorPicker – a compact full-color HSV picker shown as a modal when a palette
 * swatch is tapped while already selected.
 *
 * Layout: a 2D saturation/value square (X = saturation, Y = brightness) for the
 * current hue, plus a horizontal hue strip below it. Both gradients are drawn as
 * PNG data-URIs (reusing the project's pure-JS PNG encoder) since React Native
 * has no built-in gradient primitive. Picks are live (the swatch and canvas
 * update as you drag).
 */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { View, Text, Modal, Image, Platform, TouchableOpacity, StyleSheet, PanResponder } from "react-native";
import { rgbaToPngDataUri } from "../encoder/png";
import { Color } from "../encoder/sct3_encoder";

const SV_RES = 96;   // SV square render resolution (scaled up by the <Image>)
const HUE_RES = 256; // hue strip render width

export function hsvToRgb(h: number, s: number, v: number): Color {
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  let r = 0, g = 0, b = 0;
  if (h < 60) { r = c; g = x; }
  else if (h < 120) { r = x; g = c; }
  else if (h < 180) { g = c; b = x; }
  else if (h < 240) { g = x; b = c; }
  else if (h < 300) { r = x; b = c; }
  else { r = c; b = x; }
  return { r: Math.round((r + m) * 255), g: Math.round((g + m) * 255), b: Math.round((b + m) * 255) };
}

export function rgbToHsv(c: Color): { h: number; s: number; v: number } {
  const r = c.r / 255, g = c.g / 255, b = c.b / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max === 0 ? 0 : d / max, v: max };
}

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

/** Hue strip is independent of the picked color → generate once. */
function makeHueStripUri(): string {
  const w = HUE_RES, h = 1;
  const rgba = new Uint8Array(w * h * 4);
  for (let x = 0; x < w; x++) {
    const c = hsvToRgb((x / (w - 1)) * 360, 1, 1);
    const o = x * 4;
    rgba[o] = c.r; rgba[o + 1] = c.g; rgba[o + 2] = c.b; rgba[o + 3] = 255;
  }
  return rgbaToPngDataUri(rgba, w, h);
}

function makeSvSquareUri(hue: number): string {
  const w = SV_RES, h = SV_RES;
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const v = 1 - y / (h - 1);
    for (let x = 0; x < w; x++) {
      const s = x / (w - 1);
      const c = hsvToRgb(hue, s, v);
      const o = (y * w + x) * 4;
      rgba[o] = c.r; rgba[o + 1] = c.g; rgba[o + 2] = c.b; rgba[o + 3] = 255;
    }
  }
  return rgbaToPngDataUri(rgba, w, h);
}

interface Props {
  visible: boolean;
  color: Color;
  onChange: (c: Color) => void;
  onClose: () => void;
  onDelete?: () => void;
}

export function ColorPicker({ visible, color, onChange, onClose, onDelete }: Props) {
  const [hsv, setHsv] = useState(() => rgbToHsv(color));
  const hueStrip = useMemo(makeHueStripUri, []);
  const svRef = useRef<View>(null);
  const hueRef = useRef<View>(null);
  const svBox = useRef({ w: 1, h: 1 });
  const hueBox = useRef({ w: 1 });

  // Re-sync from the incoming color whenever the picker is (re)opened.
  useEffect(() => {
    if (visible) setHsv(rgbToHsv(color));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  // Coalesce SV-square regeneration to one per frame while the hue drags.
  const [svUri, setSvUri] = useState("");
  const hueLatest = useRef(hsv.h);
  hueLatest.current = hsv.h;
  const scheduled = useRef(false);
  useEffect(() => {
    if (scheduled.current) return;
    scheduled.current = true;
    requestAnimationFrame(() => {
      scheduled.current = false;
      setSvUri(makeSvSquareUri(hueLatest.current));
    });
  }, [hsv.h]);

  // PanResponders are created once; they must read onChange through a ref so
  // that picking a different swatch (new onChange prop) always edits the right color.
  const applyRef = useRef<(next: { h: number; s: number; v: number }) => void>(() => {});
  applyRef.current = (next) => {
    setHsv(next);
    onChange(hsvToRgb(next.h, next.s, next.v));
  };

  const svResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (e) => pickSv(e.nativeEvent.locationX, e.nativeEvent.locationY),
        onPanResponderMove: (e) => pickSv(e.nativeEvent.locationX, e.nativeEvent.locationY),
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  const hueResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (e) => pickHue(e.nativeEvent.locationX),
        onPanResponderMove: (e) => pickHue(e.nativeEvent.locationX),
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  function pickSv(lx: number, ly: number) {
    const s = clamp01(lx / svBox.current.w);
    const v = 1 - clamp01(ly / svBox.current.h);
    applyRef.current({ ...hsvRef.current, s, v });
  }
  function pickHue(lx: number) {
    const h = clamp01(lx / hueBox.current.w) * 360;
    applyRef.current({ ...hsvRef.current, h });
  }
  // PanResponders are created once, so read the live hsv through a ref.
  const hsvRef = useRef(hsv);
  hsvRef.current = hsv;

  const cur = hsvToRgb(hsv.h, hsv.s, hsv.v);
  const curCss = `rgb(${cur.r},${cur.g},${cur.b})`;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <TouchableOpacity style={styles.backdrop} activeOpacity={1} onPress={onClose}>
        <TouchableOpacity activeOpacity={1} style={styles.card} onPress={() => {}}>
          {/* SV square */}
          <View
            ref={svRef}
            style={styles.svBox}
            onLayout={(e) => (svBox.current = { w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
            {...svResponder.panHandlers}
          >
            {svUri !== "" && <View style={[StyleSheet.absoluteFill, styles.svImg]}>
              <ImageBg uri={svUri} />
            </View>}
            <View
              pointerEvents="none"
              style={[styles.svCursor, { left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%` }]}
            />
          </View>

          {/* hue strip */}
          <View
            ref={hueRef}
            style={styles.hueBox}
            onLayout={(e) => (hueBox.current = { w: e.nativeEvent.layout.width })}
            {...hueResponder.panHandlers}
          >
            <ImageBg uri={hueStrip} />
            <View pointerEvents="none" style={[styles.hueCursor, { left: `${(hsv.h / 360) * 100}%` }]} />
          </View>

          {/* preview + actions */}
          <View style={styles.footer}>
            <View style={[styles.preview, { backgroundColor: curCss }]} />
            <Text style={styles.hex}>
              {`#${cur.r.toString(16).padStart(2, "0")}${cur.g.toString(16).padStart(2, "0")}${cur.b
                .toString(16)
                .padStart(2, "0")}`.toUpperCase()}
            </Text>
            <View style={{ flex: 1 }} />
            {onDelete && (
              <TouchableOpacity style={styles.delBtn} onPress={onDelete}>
                <Text style={styles.delText}>削除</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity style={styles.okBtn} onPress={onClose}>
              <Text style={styles.okText}>完了</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </TouchableOpacity>
    </Modal>
  );
}

/** Fills its parent with the given data-URI image (smoothed gradient). */
function ImageBg({ uri }: { uri: string }) {
  return (
    <Image
      source={{ uri }}
      style={[StyleSheet.absoluteFill, Platform.OS === "web" ? ({ imageRendering: "auto" } as any) : null]}
      resizeMode="stretch"
      fadeDuration={0}
    />
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "#000a", alignItems: "center", justifyContent: "center", padding: 24 },
  card: { backgroundColor: "#1a1a2e", borderRadius: 16, padding: 16, gap: 12, width: "100%", maxWidth: 320 },
  svBox: { width: "100%", aspectRatio: 1.3, borderRadius: 10, overflow: "hidden", backgroundColor: "#000" },
  svImg: { borderRadius: 10, overflow: "hidden" },
  svCursor: {
    position: "absolute", width: 18, height: 18, borderRadius: 9, borderWidth: 2, borderColor: "#fff",
    marginLeft: -9, marginTop: -9, backgroundColor: "#0000",
  },
  hueBox: { width: "100%", height: 26, borderRadius: 8, overflow: "hidden", justifyContent: "center" },
  hueCursor: {
    position: "absolute", top: -2, bottom: -2, width: 6, marginLeft: -3, borderRadius: 3,
    borderWidth: 2, borderColor: "#fff", backgroundColor: "#0000",
  },
  footer: { flexDirection: "row", alignItems: "center", gap: 10 },
  preview: { width: 32, height: 32, borderRadius: 8, borderWidth: 1, borderColor: "#0006" },
  hex: { color: "#ccc", fontFamily: "monospace", fontSize: 13 },
  delBtn: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, backgroundColor: "#3a1f24" },
  delText: { color: "#ff7766", fontSize: 13 },
  okBtn: { paddingHorizontal: 16, paddingVertical: 8, borderRadius: 8, backgroundColor: "#4466cc" },
  okText: { color: "#fff", fontSize: 14, fontWeight: "700" },
});
