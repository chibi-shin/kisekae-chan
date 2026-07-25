/*
 * SPDX-FileCopyrightText: 2026 chibi-shin
 * SPDX-License-Identifier: MIT
 */
/**
 * LayerBar – per-layer controls.
 *
 * Each row: select (active dot + name), visibility, a one-line effect summary,
 * and clear. The active layer expands to show its full effect editor:
 *   · 移動 (move): single-select segmented control (none / ← → ↑ ↓)
 *   · 効果 (effects): blink / shake / rotate / scale checkboxes — each composes,
 *     and each carries its own ランダム (random vs periodic) toggle.
 *   · 速度 (speed): shared rate, shown when anything is animated.
 */
import React from "react";
import { View, Text, TouchableOpacity, StyleSheet } from "react-native";
import Slider from "@react-native-community/slider";
import { useEditorStore } from "../store/useEditorStore";
import { Move, MOVE_NAMES, MOVE_ORDER, FX_LIST, FX_RANDOM_SHIFT, fxSummary } from "../encoder/sct3_encoder";

const MOVE_GLYPH: Record<number, string> = {
  [Move.None]: "なし",
  [Move.FeedL]: "←",
  [Move.FeedR]: "→",
  [Move.FeedU]: "↑",
  [Move.FeedD]: "↓",
};

export function LayerBar() {
  const {
    layers, activeLayer, setActiveLayer, toggleVisible,
    setLayerMove, toggleLayerFx, toggleLayerFxRandom, setLayerSpeed, clearLayer,
  } = useEditorStore();

  return (
    <View style={styles.root}>
      {layers.map((layer, i) => {
        const active = i === activeLayer;
        const animated = layer.move !== Move.None || layer.fxFlags !== 0;
        return (
          <View key={i} style={[styles.row, active && styles.rowActive]}>
            <View style={styles.headRow}>
              <TouchableOpacity style={styles.nameBtn} onPress={() => setActiveLayer(i)}>
                <Text style={[styles.name, active && styles.nameActive, !layer.visible && styles.nameHidden]}>
                  {active ? "● " : "○ "}{layer.name}
                </Text>
                <Text style={styles.summary} numberOfLines={1}>{fxSummary(layer.move, layer.fxFlags)}</Text>
              </TouchableOpacity>

              <TouchableOpacity onPress={() => toggleVisible(i)} style={styles.iconBtn}>
                <Text style={styles.icon}>{layer.visible ? "👁" : "🚫"}</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => clearLayer(i)} style={styles.iconBtn}>
                <Text style={styles.icon}>🗑</Text>
              </TouchableOpacity>
            </View>

            {active && (
              <View style={styles.editor}>
                {/* 移動 (single-select) */}
                <View style={styles.fieldRow}>
                  <Text style={styles.fieldLabel}>移動</Text>
                  <View style={styles.segment}>
                    {MOVE_ORDER.map((m) => (
                      <TouchableOpacity
                        key={m}
                        style={[styles.segBtn, layer.move === m && styles.segBtnOn]}
                        onPress={() => setLayerMove(i, m)}
                      >
                        <Text style={[styles.segText, layer.move === m && styles.segTextOn]}>{MOVE_GLYPH[m]}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>

                {/* 効果 (multi-select, each with a random toggle) */}
                <View style={styles.fieldRow}>
                  <Text style={styles.fieldLabel}>効果</Text>
                  <View style={styles.fxWrap}>
                    {FX_LIST.map(({ bit, name }) => {
                      const on = (layer.fxFlags & bit) !== 0;
                      const rnd = (layer.fxFlags & (bit << FX_RANDOM_SHIFT)) !== 0;
                      return (
                        <View key={bit} style={[styles.fxChip, on && styles.fxChipOn]}>
                          <TouchableOpacity style={styles.fxToggle} onPress={() => toggleLayerFx(i, bit)}>
                            <Text style={styles.fxCheck}>{on ? "☑" : "☐"}</Text>
                            <Text style={[styles.fxName, on && styles.fxNameOn]}>{name}</Text>
                          </TouchableOpacity>
                          {on && (
                            <TouchableOpacity
                              style={[styles.rndBtn, rnd && styles.rndBtnOn]}
                              onPress={() => toggleLayerFxRandom(i, bit)}
                            >
                              <Text style={[styles.rndText, rnd && styles.rndTextOn]}>
                                🎲{rnd ? "ランダム" : "周期"}
                              </Text>
                            </TouchableOpacity>
                          )}
                        </View>
                      );
                    })}
                  </View>
                </View>

                {/* 速度 (shown when anything is animated) */}
                {animated && (
                  <View style={styles.fieldRow}>
                    <Text style={styles.fieldLabel}>速度</Text>
                    <Slider
                      style={styles.speedSlider}
                      minimumValue={0}
                      maximumValue={255}
                      step={1}
                      value={layer.speed}
                      minimumTrackTintColor="#4466cc"
                      maximumTrackTintColor="#333"
                      onValueChange={(v) => setLayerSpeed(i, Math.round(v))}
                    />
                  </View>
                )}
              </View>
            )}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { backgroundColor: "#1a1a2e", borderRadius: 12, padding: 8, gap: 6 },
  row: { paddingVertical: 4, paddingHorizontal: 6, borderRadius: 8 },
  rowActive: { backgroundColor: "#23263b" },
  headRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  nameBtn: { flex: 1, minWidth: 90 },
  name: { color: "#888", fontSize: 13 },
  nameActive: { color: "#fff", fontWeight: "700" },
  nameHidden: { textDecorationLine: "line-through", color: "#555" },
  summary: { color: "#7a86a8", fontSize: 10, marginTop: 1 },
  iconBtn: { padding: 4 },
  icon: { fontSize: 15 },

  editor: { gap: 8, marginTop: 8 },
  fieldRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  fieldLabel: { color: "#99a", fontSize: 11, width: 28 },

  segment: { flexDirection: "row", borderRadius: 8, overflow: "hidden", backgroundColor: "#15172a" },
  segBtn: { paddingHorizontal: 10, paddingVertical: 6, minWidth: 34, alignItems: "center" },
  segBtnOn: { backgroundColor: "#4466cc" },
  segText: { color: "#99a", fontSize: 13 },
  segTextOn: { color: "#fff", fontWeight: "700" },

  fxWrap: { flex: 1, flexDirection: "row", flexWrap: "wrap", gap: 6 },
  fxChip: { flexDirection: "row", alignItems: "center", backgroundColor: "#15172a", borderRadius: 8, paddingLeft: 8, paddingRight: 4, paddingVertical: 3, gap: 4 },
  fxChipOn: { backgroundColor: "#1f2742" },
  fxToggle: { flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 2 },
  fxCheck: { color: "#bcd", fontSize: 13 },
  fxName: { color: "#99a", fontSize: 12 },
  fxNameOn: { color: "#dde", fontWeight: "600" },
  rndBtn: { backgroundColor: "#2a2a3a", borderRadius: 6, paddingHorizontal: 6, paddingVertical: 3 },
  rndBtnOn: { backgroundColor: "#3a3158" },
  rndText: { color: "#889", fontSize: 10 },
  rndTextOn: { color: "#cdf" },

  speedSlider: { flex: 1, height: 28 },
});
