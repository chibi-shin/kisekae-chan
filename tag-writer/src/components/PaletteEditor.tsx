/**
 * PaletteEditor – shows palette swatches and allows tapping to change colors.
 * Colors are picked via a simple R/G/B slider (no native color picker dep needed).
 */

import React, { useState } from "react";
import {
  View,
  TouchableOpacity,
  Modal,
  Text,
  StyleSheet,
  Slider,
} from "react-native";
import type { Color } from "../encoder/types";
import { rgbToHex } from "../util/imageUtil";

interface Props {
  palette:   Color[];
  onChange:  (idx: number, color: Color) => void;
}

function Swatch({ color, onPress }: { color: Color; onPress: () => void }) {
  return (
    <TouchableOpacity
      onPress={onPress}
      style={[
        styles.swatch,
        { backgroundColor: `rgb(${color.r},${color.g},${color.b})` },
      ]}
    />
  );
}

function RGBSlider({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
}) {
  return (
    <View style={styles.sliderRow}>
      <Text style={styles.sliderLabel}>{label}</Text>
      <Slider
        style={styles.slider}
        minimumValue={0}
        maximumValue={255}
        step={1}
        value={value}
        onValueChange={v => onChange(Math.round(v))}
        minimumTrackTintColor="#5588ff"
        thumbTintColor="#ffffff"
      />
      <Text style={styles.sliderVal}>{value}</Text>
    </View>
  );
}

export function PaletteEditor({ palette, onChange }: Props) {
  const [editIdx, setEditIdx] = useState<number | null>(null);
  const [draft, setDraft] = useState<Color>({ r: 128, g: 128, b: 128 });

  function open(idx: number) {
    setDraft({ ...palette[idx] });
    setEditIdx(idx);
  }

  function close() {
    setEditIdx(null);
  }

  function commit() {
    if (editIdx !== null) onChange(editIdx, draft);
    close();
  }

  return (
    <View style={styles.row}>
      {palette.map((c, i) => (
        <View key={i} style={styles.swatchWrap}>
          <Swatch color={c} onPress={() => open(i)} />
          <Text style={styles.swatchLabel}>{i + 1}</Text>
        </View>
      ))}

      <Modal visible={editIdx !== null} transparent animationType="slide">
        <View style={styles.modalBg}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>
              カラー {editIdx !== null ? editIdx + 1 : ""} を編集
            </Text>
            <View
              style={[
                styles.colorPreview,
                { backgroundColor: `rgb(${draft.r},${draft.g},${draft.b})` },
              ]}
            />
            <Text style={styles.hexLabel}>{rgbToHex(draft.r, draft.g, draft.b)}</Text>
            <RGBSlider label="R" value={draft.r} onChange={v => setDraft(d => ({ ...d, r: v }))} />
            <RGBSlider label="G" value={draft.g} onChange={v => setDraft(d => ({ ...d, g: v }))} />
            <RGBSlider label="B" value={draft.b} onChange={v => setDraft(d => ({ ...d, b: v }))} />
            <View style={styles.btnRow}>
              <TouchableOpacity style={styles.btnCancel} onPress={close}>
                <Text style={styles.btnText}>キャンセル</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.btnOk} onPress={commit}>
                <Text style={styles.btnText}>適用</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  row:         { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  swatchWrap:  { alignItems: "center" },
  swatch:      { width: 36, height: 36, borderRadius: 4, borderWidth: 1, borderColor: "#555" },
  swatchLabel: { color: "#aaa", fontSize: 10, marginTop: 2 },
  modalBg:     { flex: 1, backgroundColor: "#000c", justifyContent: "flex-end" },
  modalCard:   { backgroundColor: "#1e1e2e", borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 24 },
  modalTitle:  { color: "#fff", fontSize: 18, fontWeight: "600", marginBottom: 16 },
  colorPreview:{ height: 60, borderRadius: 8, marginBottom: 8 },
  hexLabel:    { color: "#aaa", fontSize: 13, textAlign: "center", marginBottom: 12, fontFamily: "monospace" },
  sliderRow:   { flexDirection: "row", alignItems: "center", marginVertical: 6 },
  sliderLabel: { color: "#ccc", width: 18, fontSize: 14, fontWeight: "600" },
  slider:      { flex: 1, marginHorizontal: 8 },
  sliderVal:   { color: "#ccc", width: 32, textAlign: "right", fontSize: 12 },
  btnRow:      { flexDirection: "row", gap: 12, marginTop: 20 },
  btnCancel:   { flex: 1, backgroundColor: "#333", padding: 14, borderRadius: 10, alignItems: "center" },
  btnOk:       { flex: 1, backgroundColor: "#4466cc", padding: 14, borderRadius: 10, alignItems: "center" },
  btnText:     { color: "#fff", fontWeight: "600", fontSize: 15 },
});
