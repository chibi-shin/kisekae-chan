/*
 * SPDX-FileCopyrightText: 2026 chibi-shin
 * SPDX-License-Identifier: MIT
 */
/**
 * FaceGuide – a faint reference of the StackChan default face, drawn behind the
 * editor canvas so you can see where on the face you are drawing.
 *
 * Geometry derived from the firmware default skin (screen 320×240, origin =
 * center 160,120), converted to canvas (64×48) coordinates by ÷5:
 *   firmware eyes:  circles ⌀~20 at screen (90,104) & (230,104)
 *   firmware mouth: 90×6 bar at screen (160,146)
 *   → canvas eyes ⌀4 at (18,20.8) & (46,20.8); mouth 18×1.2 at (32,29.2)
 *
 * See firmware/main/stackchan/avatar/skins/default/{eyes,mouth}.cpp.
 */
import React from "react";
import { View } from "react-native";

const COLOR = "#8fa3c8";
const OPACITY = 0.16;

// canvas-pixel coordinates
const EYE_CY = 20.8;
const EYE_R = 2; // radius in canvas px (diameter 4)
const LEFT_EYE_CX = 18;
const RIGHT_EYE_CX = 46;
const MOUTH_CX = 32;
const MOUTH_CY = 29.2;
const MOUTH_W = 18;
const MOUTH_H = 1.4;

export function FaceGuide({ cell }: { cell: number }) {
  const eye = (cx: number) => ({
    position: "absolute" as const,
    left: (cx - EYE_R) * cell,
    top: (EYE_CY - EYE_R) * cell,
    width: EYE_R * 2 * cell,
    height: EYE_R * 2 * cell,
    borderRadius: EYE_R * cell,
    backgroundColor: COLOR,
    opacity: OPACITY,
  });

  return (
    <View pointerEvents="none" style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0 }}>
      <View style={eye(LEFT_EYE_CX)} />
      <View style={eye(RIGHT_EYE_CX)} />
      <View
        style={{
          position: "absolute",
          left: (MOUTH_CX - MOUTH_W / 2) * cell,
          top: (MOUTH_CY - MOUTH_H / 2) * cell,
          width: MOUTH_W * cell,
          height: Math.max(2, MOUTH_H * cell),
          borderRadius: Math.max(1, (MOUTH_H * cell) / 2),
          backgroundColor: COLOR,
          opacity: OPACITY,
        }}
      />
    </View>
  );
}
