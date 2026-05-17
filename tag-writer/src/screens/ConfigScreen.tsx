/**
 * ConfigScreen – step 2: configure animation preset and display parameters.
 */

import React from "react";
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  Switch,
} from "react-native";
import Slider from "@react-native-community/slider";
import { useTagStore } from "../store/useTagStore";
import { AnimPreset, ANIM_PRESET_NAMES, LIFETIME_FOREVER, LIFETIME_MANAGED } from "../encoder/types";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <View style={styles.rowValue}>{children}</View>
    </View>
  );
}

function SliderRow({
  label,
  value,
  min = 0,
  max = 255,
  step = 1,
  onChange,
  display,
}: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onChange: (v: number) => void;
  display?: string;
}) {
  return (
    <View style={styles.sliderBlock}>
      <View style={styles.sliderHeader}>
        <Text style={styles.rowLabel}>{label}</Text>
        <Text style={styles.sliderVal}>{display ?? value}</Text>
      </View>
      <Slider
        style={styles.slider}
        minimumValue={min}
        maximumValue={max}
        step={step}
        value={value}
        onValueChange={v => onChange(Math.round(v))}
        minimumTrackTintColor="#4466cc"
        thumbTintColor="#ffffff"
      />
    </View>
  );
}

const PRESET_LIST = Object.entries(ANIM_PRESET_NAMES) as [string, string][];

export function ConfigScreen() {
  const { config, updateConfig } = useTagStore();

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <Text style={styles.section}>アニメーション</Text>

      {/* Preset picker */}
      <Text style={styles.label}>プリセット</Text>
      <View style={styles.chipRow}>
        {PRESET_LIST.map(([key, name]) => {
          const preset = parseInt(key) as AnimPreset;
          return (
            <TouchableOpacity
              key={key}
              style={[styles.chip, config.preset === preset && styles.chipActive]}
              onPress={() => updateConfig({ preset })}
            >
              <Text style={[styles.chipText, config.preset === preset && styles.chipTextActive]}>
                {name}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <SliderRow
        label="スピード"
        value={config.speed}
        onChange={v => updateConfig({ speed: v })}
        display={`${(config.speed / 128).toFixed(2)}×`}
      />
      <SliderRow
        label="振幅"
        value={config.amplitude}
        onChange={v => updateConfig({ amplitude: v })}
      />

      <Text style={styles.section}>表示位置</Text>
      <SliderRow
        label="X オフセット"
        value={config.x + 128}  // UI: 0=left, 128=center, 255=right
        min={0} max={255}
        onChange={v => updateConfig({ x: v - 128 })}
        display={`${config.x > 0 ? "+" : ""}${config.x}`}
      />
      <SliderRow
        label="Y オフセット"
        value={config.y + 128}
        min={0} max={255}
        onChange={v => updateConfig({ y: v - 128 })}
        display={`${config.y > 0 ? "+" : ""}${config.y}`}
      />
      <SliderRow
        label="スケール"
        value={config.scale}
        onChange={v => updateConfig({ scale: v })}
        display={`${(config.scale / 128).toFixed(2)}×`}
      />

      <Text style={styles.section}>表示設定</Text>
      <Row label="レイヤー">
        <View style={styles.chipRow}>
          {([0, 1] as (0 | 1)[]).map(v => (
            <TouchableOpacity
              key={v}
              style={[styles.chip, config.layer === v && styles.chipActive]}
              onPress={() => updateConfig({ layer: v })}
            >
              <Text style={[styles.chipText, config.layer === v && styles.chipTextActive]}>
                {v === 0 ? "前面 (Overlay)" : "背面 (Underlay)"}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </Row>

      <Row label="表示時間">
        <View style={styles.chipRow}>
          {[
            { label: "タグがある間", value: LIFETIME_MANAGED },
            { label: "永続", value: LIFETIME_FOREVER },
            { label: "3秒", value: 3000 },
            { label: "5秒", value: 5000 },
            { label: "10秒", value: 10000 },
          ].map(opt => (
            <TouchableOpacity
              key={opt.value}
              style={[styles.chip, config.lifetimeMs === opt.value && styles.chipActive]}
              onPress={() => updateConfig({ lifetimeMs: opt.value })}
            >
              <Text style={[styles.chipText, config.lifetimeMs === opt.value && styles.chipTextActive]}>
                {opt.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </Row>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root:          { flex: 1, backgroundColor: "#0f0f1a" },
  content:       { padding: 16, paddingBottom: 40 },
  section:       { color: "#fff", fontSize: 16, fontWeight: "700", marginTop: 24, marginBottom: 12 },
  label:         { color: "#aaa", fontSize: 13, fontWeight: "600", marginBottom: 8 },
  chipRow:       { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip:          { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 20, borderWidth: 1, borderColor: "#444", backgroundColor: "#1a1a2e" },
  chipActive:    { backgroundColor: "#4466cc", borderColor: "#4466cc" },
  chipText:      { color: "#aaa", fontSize: 13 },
  chipTextActive:{ color: "#fff" },
  row:           { marginVertical: 12 },
  rowLabel:      { color: "#ccc", fontSize: 14 },
  rowValue:      { marginTop: 8 },
  sliderBlock:   { marginVertical: 10 },
  sliderHeader:  { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  sliderVal:     { color: "#aaa", fontSize: 13, fontFamily: "monospace" },
  slider:        { width: "100%", marginTop: 4 },
});
