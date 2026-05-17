/**
 * PixelPreview – renders the indexed pixel array as a grid of colored squares.
 * Works for all three formats (Mono / Index2 / Index4).
 */

import React, { useMemo } from "react";
import { View, StyleSheet } from "react-native";
import type { Color } from "../encoder/types";

interface Props {
  indexed:  Uint8Array;  // 0=transparent, 1-N=palette index
  palette:  Color[];     // non-transparent palette entries (palette[0] → index 1)
  width:    number;
  height:   number;
  /** Display size in CSS pixels */
  cellSize?: number;
  /** Background visible through transparent pixels */
  bgColor?: string;
}

function indexToHex(idx: number, palette: Color[]): string {
  if (idx === 0) return "transparent";
  const c = palette[idx - 1];
  if (!c) return "#ff00ff"; // magenta = encoding error
  return `rgb(${c.r},${c.g},${c.b})`;
}

export function PixelPreview({
  indexed,
  palette,
  width,
  height,
  cellSize = 6,
  bgColor = "#1a1a2e",
}: Props) {
  const rows = useMemo(() => {
    const r: string[][] = [];
    for (let y = 0; y < height; y++) {
      const row: string[] = [];
      for (let x = 0; x < width; x++) {
        row.push(indexToHex(indexed[y * width + x], palette));
      }
      r.push(row);
    }
    return r;
  }, [indexed, palette, width, height]);

  return (
    <View style={[styles.container, { backgroundColor: bgColor, width: width * cellSize, height: height * cellSize }]}>
      {rows.map((row, y) => (
        <View key={y} style={styles.row}>
          {row.map((color, x) => (
            <View
              key={x}
              style={{
                width: cellSize,
                height: cellSize,
                backgroundColor: color === "transparent" ? "transparent" : color,
              }}
            />
          ))}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    overflow: "hidden",
  },
  row: {
    flexDirection: "row",
  },
});
