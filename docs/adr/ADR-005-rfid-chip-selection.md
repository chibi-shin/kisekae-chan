# ADR-005: RFIDチップ選定 — WS1850S 不採用・ST25R3916 採用

**Status:** Accepted  
**Date:** 2026-05-27  
**Deciders:** Project team  
**Supersedes:** ADR-001（ハードウェア選定部分のみ）

---

## Context

ADR-001 では RFIDモジュールとして「M5Stack Unit RFID2（WS1850Sチップ、I2C外付け）」を
選定していた。

しかし実装を進める中で、StackChan 本体基板には **ST25R3916** NFC フロントエンドが
**内蔵**されていることが判明した。外付けモジュールを追加しなくても NTAG215 の読み取りが
可能である。

---

## Decision

**WS1850S（M5Stack Unit RFID2）は採用しない。**  
**内蔵 ST25R3916 を使用する。**

---

## Reasons

| 観点 | ST25R3916（採用） | WS1850S（不採用） |
|------|-----------------|-----------------|
| ハードウェア追加 | 不要（本体内蔵） | M5Stack Unit RFID2 モジュールが必要 |
| 接続 | 内部 I2C バス（`hal_bridge::board_get_i2c_bus()`） | 外部 Port A 経由（`board_get_porta_i2c_bus()` — 未実装） |
| コスト | 0円（追加なし） | モジュール代が必要 |
| 外観 | ケーブル不要 | Grove ケーブルが外に出る |
| NTAG215 対応 | ✅ ISO 14443A Type A 対応 | ✅ MFRC522 互換 |
| ドライバ複雑度 | 高（独自レジスタマップ） | 低（MFRC522 互換）|
| 実績 | StackChan 基板設計時点で確認済み | 未検証 |

---

## Consequences

- `rfid_manager.cpp` / `rfid_manager.h` は ST25R3916 ドライバのみを実装する
- ADR-001 の「ハードウェア選定」テーブルの WS1850S 記載は本 ADR で上書きされる
- タグ種別（NTAG215）・フォーマット（SCTagFormat v1）・上位レイヤー設計は ADR-001/002/003/004 のまま変更なし
- `hal_bridge::board_get_porta_i2c_bus()` は実装不要

---

## Rejected Alternative

### WS1850S を外付けで使い続ける

- ドライバが MFRC522 互換で実装が容易という利点はあるが、
  内蔵チップが使える状況で外付けモジュールを追加する理由がない。
- `board_get_porta_i2c_bus()` を `hal_bridge` に追加する実装コストも発生する。
