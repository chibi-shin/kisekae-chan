/*
 * SPDX-FileCopyrightText: 2026 chibi-shin
 * SPDX-License-Identifier: MIT
 */
/**
 * PalettePanel – the shared palette (up to 15 opaque colors).
 *
 * Just a compact row of swatches + an add button, so the panel stays short.
 * Tapping a swatch selects it; tapping the already-selected swatch opens the
 * full-color HSV picker (where the color can also be deleted). The eraser lives
 * in the toolbar, not here.
 */
import React, { useState } from "react";
import { View, Text, TouchableOpacity, StyleSheet } from "react-native";
import { useEditorStore } from "../store/useEditorStore";
import { MAX_PALETTE } from "../encoder/sct3_encoder";
import { ColorPicker } from "./ColorPicker";

function rgbCss(c: { r: number; g: number; b: number }) {
  return `rgb(${c.r},${c.g},${c.b})`;
}

export function PalettePanel() {
  const { colors, selectedIdx, setSelectedIdx, setColor, addColor, removeColor } = useEditorStore();
  const [picking, setPicking] = useState(false);
  const editing = selectedIdx >= 1 && selectedIdx <= colors.length ? colors[selectedIdx - 1] : null;

  return (
    <View style={styles.root}>
      <View style={styles.swatchRow}>
        {colors.map((c, i) => {
          const idx = i + 1;
          return (
            <TouchableOpacity
              key={idx}
              style={[styles.swatch, { backgroundColor: rgbCss(c) }, selectedIdx === idx && styles.selected]}
              onPress={() => {
                if (selectedIdx === idx) setPicking(true); // tap selected → edit
                else setSelectedIdx(idx);
              }}
            />
          );
        })}

        {colors.length < MAX_PALETTE && (
          <TouchableOpacity
            style={[styles.swatch, styles.add]}
            onPress={() => {
              addColor();
              // select & open the picker on the freshly added color
              setSelectedIdx(colors.length + 1);
              setPicking(true);
            }}
          >
            <Text style={styles.addText}>＋</Text>
          </TouchableOpacity>
        )}
      </View>

      <Text style={styles.hint}>色をタップで選択・もう一度タップで編集 ／ {colors.length} / {MAX_PALETTE} 色</Text>

      {editing && (
        <ColorPicker
          visible={picking}
          color={editing}
          onChange={(c) => setColor(selectedIdx, c)}
          onClose={() => setPicking(false)}
          onDelete={
            colors.length > 1
              ? () => {
                  removeColor(selectedIdx);
                  setPicking(false);
                }
              : undefined
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { backgroundColor: "#1a1a2e", borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, gap: 8 },
  swatchRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  swatch: { width: 30, height: 30, borderRadius: 6, borderWidth: 2, borderColor: "transparent" },
  selected: { borderColor: "#fff" },
  add: { backgroundColor: "#2a2a3a", alignItems: "center", justifyContent: "center" },
  addText: { color: "#88aaff", fontSize: 18, fontWeight: "700" },
  hint: { color: "#666", fontSize: 11 },
});
