/**
 * WriteScreen – step 3: review payload and write to NTAG215 tag.
 */

import React, { useEffect, useRef, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  Animated,
} from "react-native";
import { useTagStore } from "../store/useTagStore";
import { PixelPreview } from "../components/PixelPreview";
import { nfcInit, nfcCancel, writeTag, writeTagMock, WriteProgress } from "../nfc/NFCWriter";
import { PixelFormat } from "../encoder/types";
import { NTAG215_USER_BYTES } from "../encoder/sctag_encoder";
import { wrapAsNdef, NDEF_MAX_PAYLOAD } from "../encoder/ndef_wrapper";

const FORMAT_LABELS: Record<PixelFormat, string> = {
  [PixelFormat.Mono]:   "モノクロ",
  [PixelFormat.Index2]: "4色",
  [PixelFormat.Index4]: "16色",
};

type WriteState = "idle" | "waiting" | "writing" | "done" | "error";

export function WriteScreen() {
  const { result, targetSize, source } = useTagStore();

  const [writeState, setWriteState]   = useState<WriteState>("idle");
  const [nfcReady, setNfcReady]       = useState<boolean | null>(null);
  const [progress, setProgress]       = useState<WriteProgress | null>(null);
  const [errorMsg, setErrorMsg]       = useState("");
  const [useNdef, setUseNdef]         = useState(false);
  const pulseAnim = useRef(new Animated.Value(0.7)).current;

  // Initialize NFC on mount
  useEffect(() => {
    nfcInit().then(ok => setNfcReady(ok));
    return () => { nfcCancel(); };
  }, []);

  // Pulse animation when waiting for tag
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

  async function startWrite(mock = false) {
    if (!result) return;
    setWriteState("waiting");
    setProgress(null);
    setErrorMsg("");

    let binary = result.binary;
    if (useNdef) {
      try { binary = wrapAsNdef(binary); } catch (e: any) {
        setWriteState("error");
        setErrorMsg(e.message ?? "NDEF変換失敗");
        return;
      }
    }

    const writer = mock ? writeTagMock : writeTag;
    const res = await writer(binary, p => {
      setWriteState("writing");
      setProgress(p);
    });

    if (res.success) {
      setWriteState("done");
    } else {
      setWriteState("error");
      setErrorMsg(res.error);
    }
  }

  function reset() {
    setWriteState("idle");
    setProgress(null);
    setErrorMsg("");
  }

  if (!source || !result) {
    return (
      <View style={styles.empty}>
        <Text style={styles.emptyText}>「インポート」タブで画像を選択してください</Text>
      </View>
    );
  }

  const ndefOverhead = result.payloadBytes <= NDEF_MAX_PAYLOAD
    ? (result.payloadBytes < 256 ? 22 : 27)
    : null;
  const activeBytes = useNdef && ndefOverhead != null
    ? result.payloadBytes + ndefOverhead
    : result.payloadBytes;
  const ndefOverCapacity = useNdef && ndefOverhead == null;
  const fillRatio = activeBytes / NTAG215_USER_BYTES;

  return (
    <View style={styles.root}>
      {/* ── Summary ── */}
      <View style={styles.summaryCard}>
        <PixelPreview
          indexed={result.indexedPixels}
          palette={result.palette}
          width={targetSize}
          height={targetSize}
          cellSize={Math.min(6, Math.floor(140 / targetSize))}
        />
        <View style={styles.summaryInfo}>
          <Text style={styles.summaryItem}>
            サイズ: <Text style={styles.val}>{targetSize}×{targetSize}</Text>
          </Text>
          <Text style={styles.summaryItem}>
            フォーマット: <Text style={styles.val}>{FORMAT_LABELS[result.format]}</Text>
          </Text>
          <Text style={styles.summaryItem}>
            ペイロード: <Text style={[styles.val, fillRatio > 0.9 && styles.warn]}>
              {activeBytes} / {NTAG215_USER_BYTES} bytes
              {useNdef && ndefOverhead != null ? ` (+${ndefOverhead}B NDEF)` : ""}
            </Text>
          </Text>
          <Text style={styles.summaryItem}>
            パレット: <Text style={styles.val}>{result.palette.length} 色</Text>
          </Text>
        </View>
      </View>

      {/* ── Byte usage bar ── */}
      <View style={styles.barBg}>
        <View style={[styles.barFill, { width: `${Math.min(100, fillRatio * 100).toFixed(1)}%` as any, backgroundColor: fillRatio > 0.9 ? "#ff6644" : "#4466cc" }]} />
      </View>

      {/* ── NDEF toggle ── */}
      <TouchableOpacity
        style={styles.ndefToggle}
        onPress={() => setUseNdef(v => !v)}
        disabled={writeState !== "idle"}
      >
        <View style={[styles.ndefCheckbox, useNdef && styles.ndefCheckboxOn]}>
          {useNdef && <Text style={styles.ndefCheck}>✓</Text>}
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.ndefLabel}>NDEF形式で書き込む</Text>
          <Text style={styles.ndefSub}>
            {useNdef
              ? ndefOverCapacity
                ? "⚠ ペイロードが大きすぎます"
                : "NFC Tools など汎用アプリでも読み取り可能"
              : "自作アプリ専用の生バイナリ（推奨）"}
          </Text>
        </View>
      </TouchableOpacity>

      {/* ── NFC status ── */}
      {nfcReady === false && (
        <Text style={styles.nfcError}>⚠ このデバイスはNFCに対応していません</Text>
      )}

      {/* ── Write button / status ── */}
      {writeState === "idle" && nfcReady && (
        <TouchableOpacity
          style={[styles.writeBtn, ndefOverCapacity && styles.writeBtnDisabled]}
          onPress={() => startWrite(false)}
          disabled={ndefOverCapacity}
        >
          <Text style={styles.writeBtnText}>📡 タグに書き込む</Text>
        </TouchableOpacity>
      )}

      {writeState === "idle" && nfcReady === false && (
        <View style={styles.mockSection}>
          <Text style={styles.nfcError}>⚠ NFCはシミュレータ非対応です</Text>
          <TouchableOpacity style={styles.mockBtn} onPress={() => startWrite(true)}>
            <Text style={styles.mockBtnText}>🧪 書き込みをシミュレート</Text>
          </TouchableOpacity>
          <Text style={styles.mockNote}>
            実機 + Apple Developer Account で本番書き込みができます
          </Text>
        </View>
      )}

      {writeState === "waiting" && (
        <Animated.View style={[styles.waitCard, { opacity: pulseAnim }]}>
          <Text style={styles.waitText}>📲 タグを近づけてください...</Text>
        </Animated.View>
      )}

      {writeState === "writing" && progress && (
        <View style={styles.waitCard}>
          <ActivityIndicator color="#4466cc" />
          <Text style={styles.waitText}>
            書き込み中 {progress.page} / {progress.total} ページ
          </Text>
          <View style={styles.barBg}>
            <View style={[styles.barFill, { width: `${(progress.page / progress.total * 100).toFixed(1)}%` as any }]} />
          </View>
        </View>
      )}

      {writeState === "done" && (
        <View style={styles.doneCard}>
          <Text style={styles.doneText}>✅ 書き込み完了！</Text>
          <TouchableOpacity style={styles.resetBtn} onPress={reset}>
            <Text style={styles.resetBtnText}>もう一度書き込む</Text>
          </TouchableOpacity>
        </View>
      )}

      {writeState === "error" && (
        <View style={styles.errorCard}>
          <Text style={styles.errorText}>❌ エラー: {errorMsg}</Text>
          <TouchableOpacity style={styles.resetBtn} onPress={reset}>
            <Text style={styles.resetBtnText}>再試行</Text>
          </TouchableOpacity>
        </View>
      )}

      {(writeState === "waiting" || writeState === "writing") && (
        <TouchableOpacity style={styles.cancelBtn} onPress={() => { nfcCancel(); reset(); }}>
          <Text style={styles.cancelBtnText}>キャンセル</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root:          { flex: 1, backgroundColor: "#0f0f1a", padding: 16 },
  empty:         { flex: 1, alignItems: "center", justifyContent: "center" },
  emptyText:     { color: "#555", fontSize: 15 },
  summaryCard:   { flexDirection: "row", gap: 16, backgroundColor: "#1a1a2e", borderRadius: 12, padding: 16, marginBottom: 16 },
  summaryInfo:   { flex: 1, justifyContent: "center" },
  summaryItem:   { color: "#aaa", fontSize: 13, marginVertical: 3 },
  val:           { color: "#fff", fontFamily: "monospace" },
  warn:          { color: "#ff8844" },
  barBg:         { height: 8, backgroundColor: "#333", borderRadius: 4, overflow: "hidden", marginBottom: 20 },
  barFill:       { height: "100%", borderRadius: 4 },
  nfcError:      { color: "#ff6644", fontSize: 14, textAlign: "center", marginBottom: 16 },
  ndefToggle:    { flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: "#1a1a2e", borderRadius: 12, padding: 14, marginBottom: 16 },
  ndefCheckbox:  { width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: "#4466cc", alignItems: "center", justifyContent: "center" },
  ndefCheckboxOn:{ backgroundColor: "#4466cc" },
  ndefCheck:     { color: "#fff", fontSize: 13, fontWeight: "700" },
  ndefLabel:     { color: "#ddd", fontSize: 14, fontWeight: "600" },
  ndefSub:       { color: "#777", fontSize: 11, marginTop: 2 },
  writeBtn:      { backgroundColor: "#4466cc", borderRadius: 14, padding: 18, alignItems: "center", marginTop: 8 },
  writeBtnDisabled: { backgroundColor: "#333", opacity: 0.5 },
  writeBtnText:  { color: "#fff", fontSize: 17, fontWeight: "700" },
  waitCard:      { backgroundColor: "#1a1a2e", borderRadius: 12, padding: 20, alignItems: "center", gap: 12 },
  waitText:      { color: "#ccc", fontSize: 15 },
  doneCard:      { backgroundColor: "#1a2e1a", borderRadius: 12, padding: 20, alignItems: "center", gap: 16 },
  doneText:      { color: "#88ff88", fontSize: 18, fontWeight: "700" },
  errorCard:     { backgroundColor: "#2e1a1a", borderRadius: 12, padding: 20, alignItems: "center", gap: 16 },
  errorText:     { color: "#ff8888", fontSize: 14 },
  resetBtn:      { backgroundColor: "#333", borderRadius: 10, paddingHorizontal: 24, paddingVertical: 12 },
  resetBtnText:  { color: "#ccc", fontSize: 14 },
  cancelBtn:     { marginTop: 16, padding: 12, alignItems: "center" },
  cancelBtnText: { color: "#ff6644", fontSize: 14 },
  mockSection:   { gap: 12, alignItems: "center" },
  mockBtn:       { backgroundColor: "#2a2a1e", borderWidth: 1, borderColor: "#aa8822", borderRadius: 14, padding: 18, alignItems: "center", width: "100%" },
  mockBtnText:   { color: "#ffcc44", fontSize: 16, fontWeight: "700" },
  mockNote:      { color: "#666", fontSize: 12, textAlign: "center" },
});
