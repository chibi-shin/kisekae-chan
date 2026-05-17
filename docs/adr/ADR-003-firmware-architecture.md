# ADR-003: ファームウェアアーキテクチャ

**Status:** Accepted  
**Date:** 2026-05-17

---

## Context

StackChanファームウェアに画像オーバーレイ機能を追加する際の設計方針と実装アーキテクチャを記録する。

---

## Decision

### ディレクトリ構造（追加ファイルのみ）

```
firmware/main/
├── stackchan/
│   ├── overlay/                       ← 汎用画像オーバーレイシステム（ESP-IDF依存ゼロ）
│   │   ├── overlay.h                  ← 便利インクルード（overlay_image.h + overlay_config.h）
│   │   ├── overlay_image.h            ← OverlayImage データ構造（pure C++）
│   │   ├── overlay_config.h           ← OverlayConfig, AnimPreset（pure C++）
│   │   ├── overlay_display_decorator.h
│   │   └── overlay_display_decorator.cpp   ← LVGL描画 + アニメーション
│   └── rfid/                          ← RFIDデータソース
│       ├── tag_format.h               ← バイナリフォーマット定数（pure C++）
│       ├── tag_parser.h/cpp           ← バイト列 → ParsedTag（pure C++）
│       ├── rfid_manager.h             ← RfidManager シングルトン
│       └── rfid_manager.cpp           ← WS1850S I2C + NTAG215 + FreeRTOSタスク
└── apps/
    └── app_rfid_tag/
        ├── app_rfid_tag.h
        └── app_rfid_tag.cpp           ← RfidManager → Decorator ブリッジアプリ
```

### クラス関係

```
（既存コード - 変更なし）                （新規コード）
Poolable ←────────── Decorator ←── OverlayDisplayDecorator
Poolable ←─────────────────────       （LVGL描画 + アニメーション）
                        Avatar                 ↑
                          │ addDecorator()     │ 生成
                          │                   │
AppAbility ←──── AppRfidTag ─────────────────┘
                    │
                    │ onTagDetected signal
                    │
              RfidManager ──── TagParser ──── OverlayImage + OverlayConfig
                    │                              ↑
              WS1850S I2C                    TagFormat.h（定数）
```

### 変更対象ファイル（最小限）

| ファイル | 変更内容 |
|---------|---------|
| `firmware/main/apps/apps.h` | `#include "app_rfid_tag/app_rfid_tag.h"` 追加 |
| `firmware/main/main.cpp` | `GetMooncake().installApp(std::make_unique<AppRfidTag>())` 1行追加 |
| `firmware/main/Kconfig.projbuild` | `CONFIG_RFID_TAG_FEATURE` オプション追加 |

**CMakeLists.txtは変更不要**: `file(GLOB_RECURSE ...)` により新規 `.cpp` が自動収集される。

### I2Cバス共有

WS1850S（I2Cアドレス 0x28）は `hal_bridge::board_get_i2c_bus()` で共有バスに接続する。

既存デバイスとのアドレス競合確認：
- AW88298 (音声コーデック): 0x36 → 競合なし
- PY32 I/Oエクスパンダー: 0x20系 → 競合なし
- BMI270 (IMU): 0x69 → 競合なし
- PCF8563 (RTC): 0x51 → 競合なし
- Si12T (タッチ): 別アドレス → 競合なし

### スレッドモデル

| スレッド | 担当 |
|---------|------|
| LVGL タスク | 描画・`Decorator._update()` の呼び出し |
| RFID ポーリングタスク（新規） | WS1850S ポーリング・TagParser・Signal emit |
| Main/Mooncake タスク | App lifecycle |

FreeRTOSタスクからシグナルを emit し、`AppRfidTag` のシグナルハンドラで `LvglLockGuard` を取ってから `addDecorator()` を呼ぶ。

---

## Consequences

- 既存の `hal.h` / `avatar.h` / `stackchan.h` を一切変更しない
- `stackchan/overlay/` はESP-IDF非依存のため、PC上でのユニットテストが可能
- `AppRfidTag` をMooncakeアプリとして実装することで、将来的にランチャーから無効化可能
- `Kconfig` の `CONFIG_RFID_TAG_FEATURE` フラグでRFID機能を条件ビルドから除外可能
