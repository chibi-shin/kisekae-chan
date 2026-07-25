/*
 * SPDX-FileCopyrightText: 2026 chibi-shin
 * SPDX-License-Identifier: MIT
 */
/**
 * EditorScreen – the SCT3 multi-layer pixel-art editor.
 *
 * The canvas fills the available space (1-finger draw / 2-finger pan, zoom via
 * the toolbar). The palette / layer / message panels are opened one at a time
 * from the bottom toggle bar as a floating sheet, and dismissed by tapping the
 * drawing area or anywhere else outside the sheet — so they're only ever in the
 * way while you actually need them.
 */
import React, { useMemo, useRef, useState } from "react";
import {
  View, Text, TextInput, TouchableOpacity, TouchableWithoutFeedback,
  ScrollView, KeyboardAvoidingView, Keyboard, Platform, Dimensions, StyleSheet,
} from "react-native";
import { useEditorStore } from "../store/useEditorStore";
import { PixelCanvas } from "../components/PixelCanvas";
import { PalettePanel } from "../components/PalettePanel";
import { LayerBar } from "../components/LayerBar";
import { LedPanel } from "../components/LedPanel";
import { TAG_CAPACITY, utf8ByteLength, isDefaultLedEffect } from "../encoder/sct3_encoder";

// The AI server delivers tag text via the wake-word "detect" channel, which
// rejects long strings — keep messages short so the device actually replies.
const MAX_TEXT_CHARS = 30;

type Panel = "palette" | "layers" | "led" | "text";

export function EditorScreen() {
  const {
    zoom, setZoom, rev, targetCapacity, setTargetCapacity, tool, setTool,
    mirror, toggleMirror, undo, redo, selectedIdx, setSelectedIdx,
  } = useEditorStore();
  const encode = useEditorStore((s) => s.encode);
  const canUndo = useEditorStore((s) => s.past.length > 0);
  const canRedo = useEditorStore((s) => s.future.length > 0);

  // Remember the last real color so toggling pen↔eraser restores it.
  const lastColorIdx = useRef(selectedIdx > 0 ? selectedIdx : 1);
  if (selectedIdx > 0) lastColorIdx.current = selectedIdx;

  const isEraser = tool === "pen" && selectedIdx === 0;
  const isPen = tool === "pen" && selectedIdx > 0;

  const text = useEditorStore((s) => s.text);
  const setText = useEditorStore((s) => s.setText);
  const ledCustomized = useEditorStore((s) => !isDefaultLedEffect(s.led));

  // Only one panel is open at a time; null = everything closed.
  const [openPanel, setOpenPanel] = useState<Panel | null>(null);
  const togglePanel = (p: Panel) => setOpenPanel((cur) => (cur === p ? null : p));
  const closePanel = () => {
    setOpenPanel(null);
    Keyboard.dismiss();
  };

  const textBytes = utf8ByteLength(text);

  // `rev` only bumps on a committed change (stroke end / fill / clear / undo /
  // redo) — i.e. the same moments the undo history records — so the heavy
  // level-9 SCT3 encode runs once per commit, never during a stroke.
  const result = useMemo(() => {
    try { return encode(); } catch { return null; }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rev]);

  const bytes = result?.bytes ?? 0;
  const ratio = Math.min(1, bytes / targetCapacity);
  const over = bytes > targetCapacity;

  return (
    // KeyboardAvoidingView lifts the message sheet above the keyboard so the
    // text you type stays visible.
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <View style={styles.root}>
        {/* fit indicator (top): bar + byte count, with the capacity target it
            is measured against on the same row */}
        <View style={styles.fitWrap}>
          <View style={styles.fitBarBg}>
            <View style={[styles.fitBarFill, { width: `${(ratio * 100).toFixed(1)}%` as any, backgroundColor: over ? "#ff5544" : ratio > 0.85 ? "#ffaa33" : "#44aa66" }]} />
          </View>
          <View style={styles.fitRow}>
            <Text style={[styles.fitText, over && styles.fitOver]}>
              {over ? "⚠ 容量オーバー " : ""}{bytes} / {targetCapacity} B
              {result ? `  ·  ${result.layers.length}層${result.compressed ? " · 圧縮" : ""}` : ""}
            </Text>
            <TouchableOpacity
              style={styles.capBtn}
              onPress={() => setTargetCapacity(targetCapacity === TAG_CAPACITY.NTAG215 ? TAG_CAPACITY.NTAG216 : TAG_CAPACITY.NTAG215)}
            >
              <Text style={styles.capText}>NTAG{targetCapacity === TAG_CAPACITY.NTAG215 ? "215" : "216"}</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* tools: [draw tools] | [undo/redo] ... [zoom] */}
        <View style={styles.toolbar}>
          <IconBtn glyph="✏️" on={isPen} onPress={() => { setTool("pen"); if (selectedIdx === 0) setSelectedIdx(lastColorIdx.current); }} />
          <IconBtn glyph="🧹" on={isEraser} onPress={() => { setTool("pen"); setSelectedIdx(0); }} />
          <IconBtn glyph="🪣" on={tool === "bucket"} onPress={() => setTool("bucket")} />
          <IconBtn glyph="🪞" on={mirror} onPress={toggleMirror} />
          <View style={styles.divider} />
          <IconBtn glyph="↶" disabled={!canUndo} onPress={undo} />
          <IconBtn glyph="↷" disabled={!canRedo} onPress={redo} />
          <View style={{ flex: 1 }} />
          <IconBtn glyph="−" onPress={() => setZoom(zoom - 1)} />
          <Text style={styles.zoomVal}>{zoom}px</Text>
          <IconBtn glyph="＋" onPress={() => setZoom(zoom + 1)} />
        </View>

        {/* canvas fills the space above the toggle bar */}
        <View style={styles.canvasWrap}>
          <PixelCanvas />
        </View>
        <Text style={styles.hint}>1本指=描く / 2本指=移動・ピンチでズーム</Text>
      </View>

      {/* Dim backdrop: tapping the drawing area (or anywhere outside the sheet)
          closes the open panel. Only mounted while a panel is open. */}
      {openPanel && (
        <TouchableWithoutFeedback onPress={closePanel}>
          <View style={styles.backdrop} />
        </TouchableWithoutFeedback>
      )}

      {/* Bottom dock: the open panel as a floating sheet, above the always-
          visible toggle bar. box-none lets taps fall through the empty gaps. */}
      <View style={styles.dock} pointerEvents="box-none">
        {openPanel && (
          <View style={styles.sheet}>
            <ScrollView
              contentContainerStyle={styles.sheetContent}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              {openPanel === "palette" && <PalettePanel />}
              {openPanel === "layers" && <LayerBar />}
              {openPanel === "led" && <LedPanel />}
              {openPanel === "text" && (
                <View style={styles.textPanel}>
                  <Text style={styles.textLabel}>AIに渡すメッセージ（かざすと喋ります）</Text>
                  <TextInput
                    style={styles.textInput}
                    value={text}
                    onChangeText={setText}
                    placeholder="例: サンタ帽。感想は？"
                    placeholderTextColor="#556"
                    maxLength={MAX_TEXT_CHARS}
                  />
                  <Text style={[styles.textCount, text.length >= MAX_TEXT_CHARS && styles.fitOver]}>
                    {text.length} / {MAX_TEXT_CHARS} 文字 · {textBytes} B（AIサーバーの制限のため短め推奨）
                  </Text>
                </View>
              )}
            </ScrollView>
          </View>
        )}

        <View style={styles.toggleRow}>
          <Toggle label="パレット" on={openPanel === "palette"} onPress={() => togglePanel("palette")} />
          <Toggle label="レイヤー" on={openPanel === "layers"} onPress={() => togglePanel("layers")} />
          <Toggle label={ledCustomized ? "LED●" : "LED"} on={openPanel === "led"} onPress={() => togglePanel("led")} />
          <Toggle label={text ? "メッセージ●" : "メッセージ"} on={openPanel === "text"} onPress={() => togglePanel("text")} />
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

/** Square toolbar button. Same visual language as the bottom chips: quiet
 * surface at rest, accent border + tinted fill when active. */
function IconBtn({ glyph, on, disabled, onPress }: { glyph: string; on?: boolean; disabled?: boolean; onPress: () => void }) {
  return (
    <TouchableOpacity
      style={[styles.iconBtn, on && styles.iconBtnOn, disabled && styles.disabled]}
      disabled={disabled}
      onPress={onPress}
    >
      <Text style={styles.iconText}>{glyph}</Text>
    </TouchableOpacity>
  );
}

function Toggle({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <TouchableOpacity style={[styles.toggle, on && styles.toggleOn]} onPress={onPress}>
      <Text style={[styles.toggleText, on && styles.toggleTextOn]}>{label}</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  // paddingBottom reserves room for the docked toggle bar so the canvas isn't
  // hidden behind it.
  root: { flex: 1, backgroundColor: "#0f0f1a", padding: 10, paddingBottom: 48, gap: 8 },
  canvasWrap: { flex: 1, minHeight: 160 },
  toolbar: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" },

  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: "#0008" },
  dock: { position: "absolute", left: 0, right: 0, bottom: 0, paddingHorizontal: 10, paddingBottom: 10, gap: 8 },
  sheet: {
    backgroundColor: "#0d0e1a",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#2a2d44",
    padding: 6,
    maxHeight: Math.round(Dimensions.get("window").height * 0.5),
    // float above the canvas
    elevation: 8,
    shadowColor: "#000",
    shadowOpacity: 0.5,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: -2 },
  },
  sheetContent: { gap: 8, padding: 2 },
  toggleRow: { flexDirection: "row", gap: 8, justifyContent: "center" },

  // Single button primitive: 34×34, radius 8, quiet surface; active state is
  // the shared accent border + tinted fill used across every panel.
  iconBtn: {
    backgroundColor: "#23263b", borderRadius: 8, width: 34, height: 34,
    alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "transparent",
  },
  iconBtnOn: { borderColor: "#4466cc", backgroundColor: "#1f2742" },
  iconText: { color: "#cde", fontSize: 16 },
  divider: { width: 1, height: 22, backgroundColor: "#2a2d44", marginHorizontal: 2 },
  zoomVal: { color: "#9ab", fontSize: 12, fontFamily: "monospace", width: 40, textAlign: "center" },
  disabled: { opacity: 0.35 },
  toggle: {
    backgroundColor: "#23263b", borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8,
    borderWidth: 1, borderColor: "transparent",
  },
  toggleOn: { borderColor: "#4466cc", backgroundColor: "#1f2742" },
  toggleText: { color: "#99a", fontSize: 12 },
  toggleTextOn: { color: "#dde", fontWeight: "600" },
  capBtn: {
    backgroundColor: "#23263b", borderRadius: 8, paddingHorizontal: 10, paddingVertical: 4,
    borderWidth: 1, borderColor: "transparent",
  },
  capText: { color: "#9cf", fontSize: 11, fontFamily: "monospace" },
  fitWrap: { gap: 4 },
  fitRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  fitBarBg: { height: 7, backgroundColor: "#333", borderRadius: 4, overflow: "hidden" },
  fitBarFill: { height: "100%", borderRadius: 4 },
  fitText: { color: "#aaa", fontSize: 11, fontFamily: "monospace" },
  fitOver: { color: "#ff7766", fontWeight: "700" },
  hint: { color: "#667", fontSize: 11, textAlign: "center" },
  textPanel: { backgroundColor: "#15172a", borderRadius: 8, padding: 10, gap: 6 },
  textLabel: { color: "#9ab", fontSize: 12 },
  textInput: { backgroundColor: "#0c0d18", color: "#eee", borderRadius: 6, padding: 8, minHeight: 44, fontSize: 14, textAlignVertical: "top" },
  textCount: { color: "#778", fontSize: 11, fontFamily: "monospace" },
});
