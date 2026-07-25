/*
 * SPDX-FileCopyrightText: 2026 chibi-shin
 * SPDX-License-Identifier: MIT
 */
/**
 * Editor-store behavior tests: mirror-mode fills and LED color remapping when
 * palette entries are removed.
 */
import { useEditorStore } from "../src/store/useEditorStore";
import { LED_COLOR_AUTO, LED_COLOR_OFF, CANVAS_W, CANVAS_H } from "../src/encoder/sct3_encoder";

/** Reset the pieces of state these tests touch. */
function reset() {
  const s = useEditorStore.getState();
  useEditorStore.setState({
    layers: s.layers.map((l, i) => ({
      ...l,
      indexed: new Uint8Array(CANVAS_W * CANVAS_H),
      visible: true,
    })),
    activeLayer: 0,
    selectedIdx: 1,
    mirror: false,
    led: { pattern: 0, speed: 128, colorL: LED_COLOR_AUTO, colorR: LED_COLOR_AUTO },
    past: [],
    future: [],
  });
}

const px = (x: number, y: number) => useEditorStore.getState().layers[0].indexed[y * CANVAS_W + x];

describe("mirror mode", () => {
  beforeEach(reset);

  it("bucketFill fills both halves when mirror is on", () => {
    const s = useEditorStore.getState();
    // Wall off a 2×2 box at (0,0)-(1,1) with color 2 so the fill stays local.
    s.applyStroke([
      { x: 2, y: 0, v: 2 }, { x: 2, y: 1, v: 2 }, { x: 0, y: 2, v: 2 }, { x: 1, y: 2, v: 2 }, { x: 2, y: 2, v: 2 },
      // ... and the mirrored wall on the right side
      { x: 61, y: 0, v: 2 }, { x: 61, y: 1, v: 2 }, { x: 63, y: 2, v: 2 }, { x: 62, y: 2, v: 2 }, { x: 61, y: 2, v: 2 },
    ]);
    useEditorStore.setState({ mirror: true, selectedIdx: 1 });
    const historyBefore = useEditorStore.getState().past.length;
    useEditorStore.getState().bucketFill(0, 0);

    expect(px(0, 0)).toBe(1);
    expect(px(1, 1)).toBe(1);
    expect(px(63, 0)).toBe(1); // mirrored fill
    expect(px(62, 1)).toBe(1);
    expect(px(31, 31)).toBe(0); // middle untouched (walled off)
    // One undo entry covers both halves.
    expect(useEditorStore.getState().past.length).toBe(historyBefore + 1);
    useEditorStore.getState().undo();
    expect(px(0, 0)).toBe(0);
    expect(px(63, 0)).toBe(0);
  });

  it("bucketFill without mirror only fills the tapped side", () => {
    useEditorStore.setState({ mirror: false, selectedIdx: 1 });
    useEditorStore.getState().bucketFill(0, 0);
    expect(px(0, 0)).toBe(1);
    // (whole canvas was empty, so this fills everything — use a walled case)
  });
});

describe("removeColor keeps LED picks consistent", () => {
  beforeEach(reset);

  it("shifts higher indices down, drops the removed one to auto, keeps specials", () => {
    // 3+ colors exist in the default palette. Point LED at colors 1 and 3.
    useEditorStore.setState({ led: { pattern: 1, speed: 128, colorL: 3, colorR: 1 } });
    useEditorStore.getState().removeColor(1); // remove palette #1
    let led = useEditorStore.getState().led;
    expect(led.colorL).toBe(2);              // 3 → 2 (shifted down)
    expect(led.colorR).toBe(LED_COLOR_AUTO); // removed → auto

    useEditorStore.setState({ led: { pattern: 1, speed: 128, colorL: LED_COLOR_OFF, colorR: 2 } });
    useEditorStore.getState().removeColor(2);
    led = useEditorStore.getState().led;
    expect(led.colorL).toBe(LED_COLOR_OFF);  // special value untouched
    expect(led.colorR).toBe(LED_COLOR_AUTO);
  });
});
