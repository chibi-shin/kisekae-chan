/**
 * EditorScreen – the SCT3 multi-layer pixel-art editor.
 *
 * The canvas fills the available space (1-finger draw / 2-finger pan, zoom via
 * the toolbar). The palette and layer panels can be collapsed to give the
 * drawing area more room.
 */
import React, { useMemo, useRef, useState } from "react";
import { View, Text, TextInput, TouchableOpacity, StyleSheet } from "react-native";
import { useEditorStore } from "../store/useEditorStore";
import { PixelCanvas } from "../components/PixelCanvas";
import { PalettePanel } from "../components/PalettePanel";
import { LayerBar } from "../components/LayerBar";
import { TAG_CAPACITY, utf8ByteLength } from "../encoder/sct3_encoder";

// The AI server delivers tag text via the wake-word "detect" channel, which
// rejects long strings — keep messages short so the device actually replies.
const MAX_TEXT_CHARS = 30;

export function EditorScreen() {
  const { zoom, setZoom, rev, targetCapacity, setTargetCapacity, tool, setTool, undo, redo, selectedIdx, setSelectedIdx } =
    useEditorStore();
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

  const [showPalette, setShowPalette] = useState(true);
  const [showLayers, setShowLayers] = useState(true);
  const [showText, setShowText] = useState(false);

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
    <View style={styles.root}>
      {/* fit indicator (top) */}
      <View style={styles.fitWrap}>
        <View style={styles.fitBarBg}>
          <View style={[styles.fitBarFill, { width: `${(ratio * 100).toFixed(1)}%` as any, backgroundColor: over ? "#ff5544" : ratio > 0.85 ? "#ffaa33" : "#44aa66" }]} />
        </View>
        <Text style={[styles.fitText, over && styles.fitOver]}>
          {over ? "⚠ 容量オーバー " : ""}{bytes} / {targetCapacity} B
          {result ? `  ·  ${result.layers.length}層${result.compressed ? " · 圧縮" : ""}` : ""}
        </Text>
      </View>

      {/* tools: between the fit bar and the canvas */}
      <View style={styles.toolbar}>
        <TouchableOpacity style={styles.zoomBtn} onPress={() => setZoom(zoom - 1)}><Text style={styles.zoomText}>−</Text></TouchableOpacity>
        <Text style={styles.zoomVal}>{zoom}px</Text>
        <TouchableOpacity style={styles.zoomBtn} onPress={() => setZoom(zoom + 1)}><Text style={styles.zoomText}>＋</Text></TouchableOpacity>
        <Toggle label="✏️" on={isPen} onPress={() => { setTool("pen"); if (selectedIdx === 0) setSelectedIdx(lastColorIdx.current); }} />
        <Toggle label="🧹" on={isEraser} onPress={() => { setTool("pen"); setSelectedIdx(0); }} />
        <Toggle label="🪣" on={tool === "bucket"} onPress={() => setTool("bucket")} />
        <TouchableOpacity style={[styles.iconBtn, !canUndo && styles.disabled]} disabled={!canUndo} onPress={undo}><Text style={styles.iconText}>↶</Text></TouchableOpacity>
        <TouchableOpacity style={[styles.iconBtn, !canRedo && styles.disabled]} disabled={!canRedo} onPress={redo}><Text style={styles.iconText}>↷</Text></TouchableOpacity>
        <View style={{ flex: 1 }} />
        <TouchableOpacity
          style={styles.capBtn}
          onPress={() => setTargetCapacity(targetCapacity === TAG_CAPACITY.NTAG215 ? TAG_CAPACITY.NTAG216 : TAG_CAPACITY.NTAG215)}
        >
          <Text style={styles.capText}>{targetCapacity === TAG_CAPACITY.NTAG215 ? "215" : "216"}</Text>
        </TouchableOpacity>
      </View>

      {/* canvas fills remaining space */}
      <PixelCanvas />
      <Text style={styles.hint}>1本指=描く / 2本指=移動・ピンチでズーム</Text>

      {/* panel open/close toggles, below the canvas */}
      <View style={styles.toggleRow}>
        <Toggle label="パレット" on={showPalette} onPress={() => setShowPalette((v) => !v)} />
        <Toggle label="レイヤー" on={showLayers} onPress={() => setShowLayers((v) => !v)} />
        <Toggle label={text ? "メッセージ●" : "メッセージ"} on={showText} onPress={() => setShowText((v) => !v)} />
      </View>

      {showPalette && <PalettePanel />}
      {showLayers && <LayerBar />}
      {showText && (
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
    </View>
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
  root: { flex: 1, backgroundColor: "#0f0f1a", padding: 10, gap: 8 },
  toolbar: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" },
  toggleRow: { flexDirection: "row", gap: 8, justifyContent: "center" },
  zoomBtn: { backgroundColor: "#2a2a3a", borderRadius: 6, width: 30, height: 30, alignItems: "center", justifyContent: "center" },
  zoomText: { color: "#fff", fontSize: 17, fontWeight: "700" },
  zoomVal: { color: "#ccc", fontFamily: "monospace", width: 42, textAlign: "center" },
  iconBtn: { backgroundColor: "#2a2a3a", borderRadius: 6, width: 30, height: 30, alignItems: "center", justifyContent: "center" },
  iconText: { color: "#cde", fontSize: 16 },
  disabled: { opacity: 0.35 },
  toggle: { backgroundColor: "#23263b", borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6, borderWidth: 1, borderColor: "transparent" },
  toggleOn: { borderColor: "#4466cc" },
  toggleText: { color: "#889", fontSize: 12 },
  toggleTextOn: { color: "#bcd" },
  capBtn: { backgroundColor: "#23263b", borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 },
  capText: { color: "#9cf", fontSize: 12, fontFamily: "monospace" },
  fitWrap: { gap: 4 },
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
