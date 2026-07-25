/*
 * SPDX-FileCopyrightText: 2026 chibi-shin
 * SPDX-License-Identifier: MIT
 */
/**
 * LedPanel – body-LED effect settings (the SCT3 LED block).
 *
 * Pattern chips (twinkle / alternate / blink / static / breath / off), a speed
 * slider, and per-side color pickers: 自動 (firmware follows the artwork's
 * palette), 消灯 (that side stays dark), or one specific palette color.
 * 「きらめき・自動・速度標準」 is the firmware default and writes no block.
 */
import React from "react";
import { View, Text, TouchableOpacity, StyleSheet } from "react-native";
import Slider from "@react-native-community/slider";
import { useEditorStore } from "../store/useEditorStore";
import {
  LedPattern,
  LED_PATTERN_LIST,
  LED_COLOR_AUTO,
  LED_COLOR_OFF,
  Color,
} from "../encoder/sct3_encoder";

export function LedPanel() {
  const colors = useEditorStore((s) => s.colors);
  const led = useEditorStore((s) => s.led);
  const setLed = useEditorStore((s) => s.setLed);

  const hasMotion = led.pattern !== LedPattern.Static && led.pattern !== LedPattern.Off;
  const hasColor = led.pattern !== LedPattern.Off;

  return (
    <View style={styles.root}>
      <Text style={styles.label}>本体LEDの光り方（かざしている間）</Text>

      <View style={styles.chipWrap}>
        {LED_PATTERN_LIST.map(({ id, name }) => (
          <TouchableOpacity
            key={id}
            style={[styles.chip, led.pattern === id && styles.chipOn]}
            onPress={() => setLed({ pattern: id })}
          >
            <Text style={[styles.chipText, led.pattern === id && styles.chipTextOn]}>{name}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {hasMotion && (
        <View style={styles.fieldRow}>
          <Text style={styles.fieldLabel}>速度</Text>
          <Slider
            style={styles.speedSlider}
            minimumValue={32}
            maximumValue={255}
            step={1}
            value={led.speed}
            minimumTrackTintColor="#4466cc"
            maximumTrackTintColor="#333"
            onValueChange={(v) => setLed({ speed: Math.round(v) })}
          />
          <Text style={styles.speedVal}>{(led.speed / 128).toFixed(1)}×</Text>
        </View>
      )}

      {hasColor && (
        <>
          <SideColorRow label="左" value={led.colorL} colors={colors} onChange={(v) => setLed({ colorL: v })} />
          <SideColorRow label="右" value={led.colorR} colors={colors} onChange={(v) => setLed({ colorR: v })} />
        </>
      )}
    </View>
  );
}

function SideColorRow({
  label, value, colors, onChange,
}: { label: string; value: number; colors: Color[]; onChange: (v: number) => void }) {
  return (
    <View style={styles.fieldRow}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <View style={styles.swatchWrap}>
        <TouchableOpacity
          style={[styles.wordChip, value === LED_COLOR_AUTO && styles.chipOn]}
          onPress={() => onChange(LED_COLOR_AUTO)}
        >
          <Text style={[styles.chipText, value === LED_COLOR_AUTO && styles.chipTextOn]}>自動</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.wordChip, value === LED_COLOR_OFF && styles.chipOn]}
          onPress={() => onChange(LED_COLOR_OFF)}
        >
          <Text style={[styles.chipText, value === LED_COLOR_OFF && styles.chipTextOn]}>消灯</Text>
        </TouchableOpacity>
        {colors.map((c, i) => {
          const idx = i + 1; // palette index (0 = transparent, not offered)
          return (
            <TouchableOpacity
              key={idx}
              style={[
                styles.swatch,
                { backgroundColor: `rgb(${c.r},${c.g},${c.b})` },
                value === idx && styles.swatchOn,
              ]}
              onPress={() => onChange(idx)}
            />
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { backgroundColor: "#15172a", borderRadius: 8, padding: 10, gap: 8 },
  label: { color: "#9ab", fontSize: 12 },

  chipWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: { backgroundColor: "#23263b", borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6, borderWidth: 1, borderColor: "transparent" },
  chipOn: { borderColor: "#4466cc", backgroundColor: "#1f2742" },
  chipText: { color: "#99a", fontSize: 12 },
  chipTextOn: { color: "#dde", fontWeight: "600" },

  fieldRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  fieldLabel: { color: "#99a", fontSize: 11, width: 28 },
  speedSlider: { flex: 1, height: 28 },
  speedVal: { color: "#9cf", fontSize: 11, fontFamily: "monospace", width: 36, textAlign: "right" },

  swatchWrap: { flex: 1, flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 },
  wordChip: { backgroundColor: "#23263b", borderRadius: 8, paddingHorizontal: 8, paddingVertical: 5, borderWidth: 1, borderColor: "transparent" },
  swatch: { width: 26, height: 26, borderRadius: 6, borderWidth: 2, borderColor: "#333" },
  swatchOn: { borderColor: "#fff" },
});
