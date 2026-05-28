/**
 * ImportScreen – step 1: pick an image, preview quantized result.
 *
 * Uses expo-image-picker to let the user select a photo.
 * Then uses expo-image-manipulator to resize to targetSize and export as
 * raw data URL (JPEG), which we decode pixel-by-pixel via a hidden canvas
 * (Expo web) or via the native Image component tricks.
 *
 * NOTE: For the best cross-platform pixel data extraction in bare Expo,
 * we rely on expo-image-manipulator to resize + export as base64 PNG,
 * then read the RGBA pixels from the PNG. A tiny pure-JS PNG decoder
 * (pngjs or fast-png) is used for this.
 */

import React, { useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Image,
  ScrollView,
  ActivityIndicator,
  Alert,
} from "react-native";
import * as ImagePicker from "expo-image-picker";
import * as ImageManipulator from "expo-image-manipulator";
import { Buffer } from "buffer";
import { PNG } from "pngjs/browser";
import { useTagStore, IMAGE_SIZES, ImageSize } from "../store/useTagStore";
import { PixelPreview } from "../components/PixelPreview";
import { PaletteEditor } from "../components/PaletteEditor";
import { PixelFormat } from "../encoder/types";

// Maps pixel format to a display name
const FORMAT_LABELS: Record<PixelFormat, string> = {
  [PixelFormat.Mono]:   "モノクロ (1bpp)",
  [PixelFormat.Index2]: "3色 (2bpp)",
  [PixelFormat.Index4]: "15色 (4bpp)",
};

const DITHER_LABELS = {
  none:   "なし",
  floyd:  "Floyd-Steinberg",
  bayer2: "Bayer 2×2",
  bayer4: "Bayer 4×4",
  bayer8: "Bayer 8×8",
} as const;

// Scale options (128 = 1.0×)
const SCALE_OPTIONS = [
  { value: 128, label: "1倍" },
  { value: 160, label: "1.25倍" },
  { value: 192, label: "1.5倍" },
  { value: 256, label: "2倍" },
  { value: 320, label: "2.5倍" },
  { value: 384, label: "3倍" },
] as const;

export function ImportScreen() {
  const {
    source, setSource,
    targetSize, setTargetSize,
    format, setFormat,
    palette, setPaletteEntry,
    dither, setDither,
    config, updateConfig,
    result, isEncoding, encodeError,
  } = useTagStore();

  const [loading, setLoading] = useState(false);

  async function pickImage() {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (perm.status !== "granted") {
      Alert.alert("権限が必要です", "写真ライブラリへのアクセスを許可してください。");
      return;
    }
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true,
      aspect: [1, 1],
      quality: 1,
      base64: false,
    });
    if (picked.canceled) return;

    setLoading(true);
    try {
      await loadImageIntoStore(picked.assets[0].uri, picked.assets[0].width, picked.assets[0].height);
    } catch (e) {
      Alert.alert("エラー", String(e));
    } finally {
      setLoading(false);
    }
  }

  async function loadImageIntoStore(uri: string, origW: number, origH: number) {
    // Resize to a working resolution (max 128px for speed) and get base64 PNG
    const resized = await ImageManipulator.manipulateAsync(
      uri,
      [{ resize: { width: 128, height: 128 } }],
      { format: ImageManipulator.SaveFormat.PNG, base64: true }
    );
    if (!resized.base64) throw new Error("base64 が取得できませんでした");

    // Decode PNG base64 → RGBA using pngjs (CJS, Hermes compatible)
    const pngData = Buffer.from(resized.base64, 'base64');
    const decoded = PNG.sync.read(pngData); // always outputs RGBA
    const rgba = new Uint8Array(decoded.data);

    setSource({ uri, width: decoded.width, height: decoded.height, rgba });
  }

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      {/* ── Source image picker ── */}
      <TouchableOpacity style={styles.pickBtn} onPress={pickImage} disabled={loading}>
        {loading ? (
          <ActivityIndicator color="#fff" />
        ) : source ? (
          <Image source={{ uri: source.uri }} style={styles.thumb} />
        ) : (
          <Text style={styles.pickText}>＋ 画像を選択</Text>
        )}
      </TouchableOpacity>

      {/* ── Target size ── */}
      <Text style={styles.label}>解像度</Text>
      <View style={styles.chipRow}>
        {IMAGE_SIZES.map(s => (
          <TouchableOpacity
            key={s}
            style={[styles.chip, targetSize === s && styles.chipActive]}
            onPress={() => setTargetSize(s as ImageSize)}
          >
            <Text style={[styles.chipText, targetSize === s && styles.chipTextActive]}>
              {s}×{s}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {/* ── Pixel format ── */}
      <Text style={styles.label}>フォーマット</Text>
      <View style={styles.chipRow}>
        {([PixelFormat.Mono, PixelFormat.Index2, PixelFormat.Index4] as PixelFormat[]).map(f => (
          <TouchableOpacity
            key={f}
            style={[styles.chip, format === f && styles.chipActive]}
            onPress={() => setFormat(f)}
          >
            <Text style={[styles.chipText, format === f && styles.chipTextActive]}>
              {FORMAT_LABELS[f]}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {/* ── Dithering ── */}
      <Text style={styles.label}>ディザリング</Text>
      <View style={styles.chipRow}>
        {(Object.keys(DITHER_LABELS) as (keyof typeof DITHER_LABELS)[]).map(d => (
          <TouchableOpacity
            key={d}
            style={[styles.chip, dither === d && styles.chipActive]}
            onPress={() => setDither(d)}
          >
            <Text style={[styles.chipText, dither === d && styles.chipTextActive]}>
              {DITHER_LABELS[d]}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {/* ── Scale ── */}
      <Text style={styles.label}>表示倍率</Text>
      <View style={styles.chipRow}>
        {SCALE_OPTIONS.map(({ value, label }) => (
          <TouchableOpacity
            key={value}
            style={[styles.chip, config.scale === value && styles.chipActive]}
            onPress={() => updateConfig({ scale: value })}
          >
            <Text style={[styles.chipText, config.scale === value && styles.chipTextActive]}>
              {label}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {/* ── Palette editor ── */}
      {palette.length > 0 && (
        <>
          <Text style={styles.label}>パレット（タップで変更）</Text>
          <PaletteEditor palette={palette} onChange={setPaletteEntry} />
        </>
      )}

      {/* ── Preview ── */}
      <Text style={styles.label}>プレビュー</Text>
      {encodeError ? (
        <Text style={styles.error}>{encodeError}</Text>
      ) : isEncoding ? (
        <ActivityIndicator color="#fff" style={{ marginVertical: 16 }} />
      ) : result ? (
        <View style={styles.previewWrap}>
          <PixelPreview
            indexed={result.indexedPixels}
            palette={result.palette}
            width={targetSize}
            height={targetSize}
            cellSize={Math.min(8, Math.floor(240 / targetSize))}
          />
          <Text style={styles.byteCount}>{result.payloadBytes} bytes / 504 bytes max</Text>
        </View>
      ) : (
        <Text style={styles.hint}>画像を選択するとプレビューが表示されます</Text>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root:        { flex: 1, backgroundColor: "#0f0f1a" },
  content:     { padding: 16, paddingBottom: 40 },
  pickBtn:     { height: 160, borderRadius: 12, borderWidth: 2, borderColor: "#4466cc", borderStyle: "dashed", alignItems: "center", justifyContent: "center", marginBottom: 20 },
  pickText:    { color: "#4466cc", fontSize: 18 },
  thumb:       { width: "100%", height: "100%", borderRadius: 10 },
  label:       { color: "#aaa", fontSize: 13, fontWeight: "600", marginTop: 16, marginBottom: 8 },
  chipRow:     { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip:        { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 20, borderWidth: 1, borderColor: "#444", backgroundColor: "#1a1a2e" },
  chipActive:  { backgroundColor: "#4466cc", borderColor: "#4466cc" },
  chipText:    { color: "#aaa", fontSize: 13 },
  chipTextActive: { color: "#fff" },
  previewWrap: { alignItems: "center", marginVertical: 12 },
  byteCount:   { color: "#888", fontSize: 12, marginTop: 8 },
  hint:        { color: "#555", fontSize: 14, marginVertical: 12, textAlign: "center" },
  error:       { color: "#ff6666", fontSize: 13, marginVertical: 12 },
});
