# ADR-004: 表示・アニメーション設計

**Status:** Accepted  
**Date:** 2026-05-17

---

## Context

OverlayDisplayDecorator の内部でどのようにアニメーションを実装するかを記録する。

---

## Decision

### 描画方式

**選択: LVGL ARGB8888 raw image descriptor**

パレットインデックス形式の画像を ARGB8888 バッファに展開し、`lv_image_dsc_t` として LVGL に渡す。

```
OverlayImage (indexed) → ARGB8888バッファ → lv_image_dsc_t → lv_image widget
```

展開はコンストラクタで1回のみ実施。アニメーションは `lv_image_set_scale()` / `lv_image_set_rotation()` / `lv_obj_set_style_opa()` で表現する。

**透明色**: インデックス0は alpha=0（完全透明）とする。これにより顔の上に透明背景のドット絵を重ねられる。

### アニメーション実装

`Decorator::_update()` を毎フレーム呼び出し、経過時間 `t` からアニメーション量を計算する。

```
t = (GetHAL().millis() - _start_ms) / 1000.0f  [秒]
freq = config.speed / 128.0f × 0.5f  [Hz]  → 最大1Hz（speed=255）
amp = config.amplitude  [ピクセル または LVGL scale単位]
```

| プリセット | 計算式 | 対象パラメータ |
|-----------|--------|--------------|
| Float | `Δy = amp × sin(2π × freq × t)` | setPos |
| Bounce | `Δy = amp × |sin(2π × freq × t)|` | setPos |
| Spin | `angle = freq × 3600 × t` (mod 3600) | setRotation |
| Pulse | `scale = base ± amp × sin(...)` | lv_image_set_scale |
| Blink | `opa = 127 + 127 × sin(2π × freq × t)` | lv_obj_set_style_opa |
| Orbit | `Δx = amp × cos(...)`, `Δy = (amp/2) × sin(...)` | setPos |
| Shake | 高速ランダムX揺れ | setPos |
| Bob | Float の半速版 | setPos |
| Pendulum | `Δx = amp × sin(2π × freq × t)` | setPos |
| Heartbeat | ダブルパルス式 | lv_image_set_scale |
| SlideIn* | 0〜500ms: オフスクリーン→目標位置にイーズアウト | setPos |
| PopIn | 0〜300ms: scale 0 → 1.0x にイーズアウト | lv_image_set_scale |

### ライフタイム管理

`OverlayConfig::lifetimeMs` の値に応じて動作：

| 値 | 動作 |
|----|------|
| `0` (kLifetimeManaged) | 外部からの `markForRemoval()` / `requestDestroy()` で制御 |
| `0xFFFFFFFF` (kLifetimeForever) | 自動削除なし |
| その他 (ms値) | 指定時間後に自動で `requestDestroy()` |

`kLifetimeManaged` はRFIDタグがかざされている間のみ表示したいケースに使用する。タグが離れたら `AppRfidTag` が `removeDecorator()` を呼ぶ。

### スケールパラメータのマッピング

`OverlayConfig::scale` (uint8, 128=1.0x) → LVGL scale (uint32, 256=1.0x):

```
lvgl_scale = (uint32_t)((float)config.scale / 128.0f * 256.0f)
```

---

## Consequences

- `_update()` 内でアニメーション計算を完結させることで、Modifier を別途作る必要がない
- `lv_image_set_scale` / `lv_image_set_rotation` / `lv_obj_set_style_opa` はLVGL 9 APIに対応
- HeartDecorator 等の既存デコレーターと同じライフサイクルで動作する
