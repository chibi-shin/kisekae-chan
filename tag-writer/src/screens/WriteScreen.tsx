/*
 * SPDX-FileCopyrightText: 2026 chibi-shin
 * SPDX-License-Identifier: MIT
 */
/**
 * WriteScreen – review the encoded SCT3 payload and write it to an NFC tag.
 *
 * Raw-binary only (the StackChan firmware reads the custom SCT3 format
 * directly; NDEF wrapping was dropped). The whole screen scrolls so the write
 * button is always reachable even on short displays / with many layers.
 */
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  View,
  Text,
  Image,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  ActivityIndicator,
  Animated,
  Alert,
  Platform,
} from "react-native";
import { useEditorStore } from "../store/useEditorStore";
import { indexedToPngDataUri } from "../encoder/png";
import { nfcInit, nfcCancel, writeTag, writeTagMock, readTag, readTagMock, WriteProgress } from "../nfc/NFCWriter";
import { fxSummary, decodeSct3 } from "../encoder/sct3_encoder";

type WriteState = "idle" | "waiting" | "writing" | "done" | "error";

export function WriteScreen() {
  const { layers, colors, canvasW, canvasH, rev, targetCapacity, text } = useEditorStore();
  const encode = useEditorStore((s) => s.encode);
  const loadDecoded = useEditorStore((s) => s.loadDecoded);
  const [reading, setReading] = useState(false);

  const result = useMemo(() => {
    try { return encode(); } catch { return null; }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rev]);

  const [writeState, setWriteState] = useState<WriteState>("idle");
  const [nfcReady, setNfcReady]     = useState<boolean | null>(null);
  const [progress, setProgress]     = useState<WriteProgress | null>(null);
  const [errorMsg, setErrorMsg]     = useState("");
  const pulseAnim = useRef(new Animated.Value(0.7)).current;

  useEffect(() => {
    nfcInit().then(setNfcReady);
    return () => { nfcCancel(); };
  }, []);

  useEffect(() => {
    if (writeState === "waiting") {
      Animated.loop(
        Animated.sequence([
          Animated.timing(pulseAnim, { toValue: 1.0, duration: 700, useNativeDriver: true }),
          Animated.timing(pulseAnim, { toValue: 0.7, duration: 700, useNativeDriver: true }),
        ])
      ).start();
    } else {
      pulseAnim.stopAnimation();
      pulseAnim.setValue(0.7);
    }
  }, [writeState]);

  const palette = useMemo(() => [{ r: 0, g: 0, b: 0 }, ...colors], [colors]);

  if (!result || result.layers.length === 0) {
    return (
      <View style={styles.empty}>
        <Text style={styles.emptyText}>「エディタ」タブで絵を描く{"\n"}または既存タグから読み込み</Text>
        <TouchableOpacity style={styles.readBtn} disabled={reading} onPress={() => startRead(nfcReady !== true)}>
          <Text style={styles.readBtnText}>
            {reading ? "読み込み中..." : nfcReady === true ? "📥 タグから読み込む" : "🧪 読み込みをシミュレート"}
          </Text>
        </TouchableOpacity>
      </View>
    );
  }

  const over = result.bytes > targetCapacity;
  const ratio = Math.min(1, result.bytes / targetCapacity);

  async function startWrite(mock = false) {
    if (!result) return;
    setWriteState("waiting");
    setProgress(null);
    setErrorMsg("");
    try {
      const writer = mock ? writeTagMock : writeTag;
      const res = await writer(result.binary, (p) => { setWriteState("writing"); setProgress(p); });
      if (res.success) setWriteState("done");
      else { setWriteState("error"); setErrorMsg(res.error); }
    } catch (e: any) {
      setWriteState("error");
      setErrorMsg(e.message ?? "予期しないエラー");
    }
  }

  const reset = () => { setWriteState("idle"); setProgress(null); setErrorMsg(""); };

  function doRead(mock: boolean) {
    setReading(true);
    const reader = mock ? readTagMock : readTag;
    reader()
      .then((res) => {
        setReading(false);
        if (!res.success) { Alert.alert("読み込み失敗", res.error); return; }
        try {
          const dec = decodeSct3(res.binary);
          loadDecoded(dec);
          Alert.alert("読み込み完了", dec.text ? `メッセージ: ${dec.text}` : "タグの内容をエディタに読み込みました");
        } catch {
          Alert.alert("読み込み失敗", "StackChan のタグではないか、データが壊れています");
        }
      })
      .catch((e) => {
        setReading(false);
        Alert.alert("読み込み失敗", e?.message ?? "予期しないエラー");
      });
  }

  function startRead(mock: boolean) {
    const hasContent = !!result && result.layers.length > 0;
    if (hasContent) {
      Alert.alert("タグから読み込み", "現在の編集内容は上書きされます。よろしいですか？", [
        { text: "キャンセル", style: "cancel" },
        { text: "読み込む", style: "destructive", onPress: () => doRead(mock) },
      ]);
    } else {
      doRead(mock);
    }
  }

  const readLabel = reading ? "読み込み中..." : nfcReady === true ? "📥 タグから読み込む" : "🧪 読み込みをシミュレート";

  // small read-only composite preview
  const previewCell = 4;
  const pw = canvasW * previewCell;
  const ph = canvasH * previewCell;

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <View style={styles.summaryCard}>
        <View style={[styles.preview, { width: pw, height: ph }]}>
          {layers.map((l, i) =>
            l.visible ? (
              <Image
                key={i}
                source={{ uri: indexedToPngDataUri(l.indexed, canvasW, canvasH, palette) }}
                style={[StyleSheet.absoluteFill, { width: pw, height: ph }, Platform.OS === "web" ? ({ imageRendering: "pixelated" } as any) : null]}
                resizeMode="stretch"
                fadeDuration={0}
              />
            ) : null
          )}
        </View>

        {/* Info below the preview so it never stretches into a tall thin column */}
        <View style={styles.summaryInfo}>
          <View style={styles.infoRow}>
            <Info label="レイヤー" value={`${result.layers.length}`} />
            <Info label="パレット" value={`${result.paletteLen} 色`} />
            <Info label="圧縮" value={result.compressed ? "あり" : "なし"} />
            <Info label="サイズ" value={`${result.bytes} / ${targetCapacity} B`} warn={over} />
          </View>
          <View style={styles.layerChips}>
            {result.layers.map((L, i) => (
              <Text key={i} style={styles.layerChip}>
                L{i + 1}: {L.w}×{L.h} @({L.originX},{L.originY}) {fxSummary(L.move, L.fxFlags)}
              </Text>
            ))}
          </View>
          {text ? (
            <Text style={styles.msgLine} numberOfLines={2}>💬 {text}</Text>
          ) : null}
        </View>
      </View>

      <View style={styles.barBg}>
        <View style={[styles.barFill, { width: `${(ratio * 100).toFixed(1)}%` as any, backgroundColor: over ? "#ff5544" : "#4466cc" }]} />
      </View>

      {nfcReady === false && <Text style={styles.nfcError}>⚠ このデバイスはNFC非対応です</Text>}

      {writeState === "idle" && nfcReady && (
        <TouchableOpacity style={[styles.writeBtn, over && styles.writeBtnDisabled]} onPress={() => startWrite(false)} disabled={over}>
          <Text style={styles.writeBtnText}>📡 タグに書き込む</Text>
        </TouchableOpacity>
      )}

      {writeState === "idle" && nfcReady === false && (
        <View style={styles.mockSection}>
          <TouchableOpacity style={[styles.mockBtn, over && styles.writeBtnDisabled]} onPress={() => startWrite(true)} disabled={over}>
            <Text style={styles.mockBtnText}>🧪 書き込みをシミュレート</Text>
          </TouchableOpacity>
        </View>
      )}

      {writeState === "idle" && (
        <TouchableOpacity style={styles.readBtn} disabled={reading} onPress={() => startRead(nfcReady !== true)}>
          <Text style={styles.readBtnText}>{readLabel}</Text>
        </TouchableOpacity>
      )}

      {writeState === "waiting" && (
        <Animated.View style={[styles.waitCard, { opacity: pulseAnim }]}>
          <Text style={styles.waitText}>📲 タグを近づけてください...</Text>
        </Animated.View>
      )}

      {writeState === "writing" && progress && (
        <View style={styles.waitCard}>
          <ActivityIndicator color="#4466cc" />
          <Text style={styles.waitText}>書き込み中 {progress.page} / {progress.total} ページ</Text>
        </View>
      )}

      {writeState === "done" && (
        <View style={styles.doneCard}>
          <Text style={styles.doneText}>✅ 書き込み完了！</Text>
          <TouchableOpacity style={styles.resetBtn} onPress={reset}><Text style={styles.resetBtnText}>もう一度</Text></TouchableOpacity>
        </View>
      )}

      {writeState === "error" && (
        <View style={styles.errorCard}>
          <Text style={styles.errorText}>❌ {errorMsg}</Text>
          <TouchableOpacity style={styles.resetBtn} onPress={reset}><Text style={styles.resetBtnText}>再試行</Text></TouchableOpacity>
        </View>
      )}

      {(writeState === "waiting" || writeState === "writing") && (
        <TouchableOpacity style={styles.cancelBtn} onPress={() => { nfcCancel(); reset(); }}>
          <Text style={styles.cancelBtnText}>キャンセル</Text>
        </TouchableOpacity>
      )}
    </ScrollView>
  );
}

function Info({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <View style={styles.infoItem}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={[styles.infoValue, warn && styles.warn]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#0f0f1a" },
  content: { padding: 16, paddingBottom: 40 },
  empty: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: "#0f0f1a" },
  emptyText: { color: "#555", fontSize: 15 },
  summaryCard: { backgroundColor: "#1a1a2e", borderRadius: 12, padding: 16, marginBottom: 16, alignItems: "center", gap: 14 },
  preview: { backgroundColor: "#0c0e15", borderRadius: 6, overflow: "hidden" },
  summaryInfo: { width: "100%", gap: 10 },
  infoRow: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", gap: 8 },
  infoItem: { alignItems: "center", minWidth: 64, flexGrow: 1 },
  infoLabel: { color: "#778", fontSize: 11 },
  infoValue: { color: "#fff", fontSize: 14, fontFamily: "monospace", marginTop: 2 },
  warn: { color: "#ff8844" },
  layerChips: { flexDirection: "row", flexWrap: "wrap", gap: 6, justifyContent: "center" },
  layerChip: { color: "#9ab", fontSize: 11, fontFamily: "monospace", backgroundColor: "#23263b", borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3 },
  msgLine: { color: "#cde", fontSize: 12, textAlign: "center", marginTop: 2 },
  barBg: { height: 8, backgroundColor: "#333", borderRadius: 4, overflow: "hidden", marginBottom: 20 },
  barFill: { height: "100%", borderRadius: 4 },
  nfcError: { color: "#ff6644", fontSize: 14, textAlign: "center", marginBottom: 16 },
  writeBtn: { backgroundColor: "#4466cc", borderRadius: 14, padding: 18, alignItems: "center", marginTop: 8 },
  writeBtnDisabled: { backgroundColor: "#333", opacity: 0.5 },
  writeBtnText: { color: "#fff", fontSize: 17, fontWeight: "700" },
  waitCard: { backgroundColor: "#1a1a2e", borderRadius: 12, padding: 20, alignItems: "center", gap: 12 },
  waitText: { color: "#ccc", fontSize: 15 },
  doneCard: { backgroundColor: "#1a2e1a", borderRadius: 12, padding: 20, alignItems: "center", gap: 16 },
  doneText: { color: "#88ff88", fontSize: 18, fontWeight: "700" },
  errorCard: { backgroundColor: "#2e1a1a", borderRadius: 12, padding: 20, alignItems: "center", gap: 16 },
  errorText: { color: "#ff8888", fontSize: 14 },
  resetBtn: { backgroundColor: "#333", borderRadius: 10, paddingHorizontal: 24, paddingVertical: 12 },
  resetBtnText: { color: "#ccc", fontSize: 14 },
  cancelBtn: { marginTop: 16, padding: 12, alignItems: "center" },
  cancelBtnText: { color: "#ff6644", fontSize: 14 },
  mockSection: { gap: 12, alignItems: "center" },
  mockBtn: { backgroundColor: "#2a2a1e", borderWidth: 1, borderColor: "#aa8822", borderRadius: 14, padding: 18, alignItems: "center", width: "100%" },
  mockBtnText: { color: "#ffcc44", fontSize: 16, fontWeight: "700" },
  readBtn: { backgroundColor: "#1c2436", borderWidth: 1, borderColor: "#4466cc", borderRadius: 14, padding: 16, alignItems: "center", marginTop: 12 },
  readBtnText: { color: "#9cf", fontSize: 16, fontWeight: "700" },
});
