# ADR-001: RFID タグ画像オーバーレイシステム - システム概要

**Status:** Accepted  
**Date:** 2026-05-17  
**Deciders:** Project team

---

## Context

StackChan（M5Stack版）ファームウェアにRFIDタグを読み取って顔にドット絵をオーバーレイ表示する機能を追加したい。

以下の要件がある：
- M5Stack Unit RFID2（WS1850S チップ、I2C接続）でNTAG215タグを読み取る
- タグに埋め込んだ小画像（最大16色、ドット絵）を顔に重ねて表示する
- 表示時のアニメーション動作もタグデータで制御できる
- 元のStackChanファームコードへの変更を最小限にとどめる
- 表示・アニメーション機能はRFID以外からも利用できる汎用設計にする

---

## Decision

### システム分割

機能を3層に分ける：

```
Layer 1: Generic Overlay System (stackchan/overlay/)
  - OverlayImage: パレットインデックス方式のビットマップ（依存ゼロ）
  - OverlayConfig: 表示設定・アニメーション設定（依存ゼロ）
  - OverlayDisplayDecorator: LVGL描画デコレーター（Avatar/Decoratorパターン）

Layer 2: RFID Data Source (stackchan/rfid/)
  - TagFormat: バイナリフォーマット定数（依存ゼロ）
  - TagParser: バイト列 → OverlayImage + OverlayConfig（依存ゼロ）
  - RfidManager: WS1850S I2Cドライバ + タグ検出シグナル

Layer 3: Application (apps/app_rfid_tag/)
  - AppRfidTag: RfidManagerのシグナルをDecorator追加に橋渡しするMooncakeアプリ
```

### ハードウェア選定

| 項目 | 選定値 | 理由 |
|------|--------|------|
| RFIDモジュール | M5Stack Unit RFID2（WS1850S） | I2C接続でESP32S3のI2Cバスに直結可能 |
| タグ種別 | NTAG215 | 約492バイト利用可能、入手性良好 |
| 画像フォーマット | 最大16色（4bpp）・最大32×24px | NTAG215容量内に収まる |

---

## Consequences

### Positive
- `stackchan/overlay/` 層はESP-IDF依存なし → PCでの単体テスト・他プロジェクト流用が可能
- 既存の `Decorator` / `Modifier` パターンを継承 → Avatar/StackChanコードを一切変更しない
- `RfidManager` は独立シングルトン → `hal.h` を汚染しない
- CMakeLists.txtは `GLOB_RECURSE` で全 `.cpp` を自動収集 → ビルド設定変更不要

### Negative
- RFID以外のデータソース（Bluetooth、WebSocket等）からOverlayを使う場合は別途連携コードが必要
- NTAG215の容量制限（~492バイト）により大きな画像は格納できない

---

## Related ADRs
- [ADR-002](ADR-002-tag-data-format.md): タグデータバイナリフォーマット
- [ADR-003](ADR-003-firmware-architecture.md): ファームウェアアーキテクチャ詳細
- [ADR-004](ADR-004-display-animation-design.md): 表示・アニメーション設計
