# 帳 - tobari｜プロダクト＆技術ドキュメント一式

**「誰かを拒まず、静かに自分へ戻る。」**  
外の世界と自分のあいだに、そっと静かな境界線を引く。

『帳 - tobari』は、常時接続・即レス社会の疲労から「社会的バッテリー」を守るための、日本独自の美意識に根ざしたパーソナル境界線アプリです。  
本ディレクトリには、PWA版の初期公開から iOS / Google Play ストア展開（Capacitor ネイティブ化）までを一気通貫で実装するための仕様書・設計書・スキーマファイルを収録しています。

---

## ドキュメント一覧

| ファイル | 役割・内容 |
|---|---|
| `01_product_spec.md` | **プロダクト企画・要件定義書**：コンセプト、ターゲット、機能一覧、競合優位性、フェーズ別ロードマップ |
| `02_ux_wireframe_and_onboarding.md` | **UX導線・画面設計書**：初回導入の「『帳』とは…」3幕演出コピー、画面遷移、最小タブ設計、共有シート／貼り付け導線、明暗カラーパレット |
| `03_system_architecture.md` | **システムアーキテクチャ設計書**：Rust (Axum) × Cloud Run × Turso (libSQL) × Vite/React 19 × Cloudflare Pages、『零残存』セキュリティ設計 |
| `04_llm_and_prompt_design.md` | **Gemini LLM 設計書（ハイブリッド構成）**：`gemini-3.5-flash-lite` × `gemini-4-hydrogen` 役割分担、Thinking Level 罠対策、2段階 SSE フロー、プロンプト設計 |
| `05_database_and_api_spec.md` | **DB＆API 仕様書**：Turso テーブル定義、Rust エンドポイント一覧、SSE イベント仕様、レートリミット＆フェアユース制御 |
| `06_monetization_and_unit_economics.md` | **マネタイズ＆原価設計書**：無料／有料プラン構成、1回あたり AI 原価シミュレーション、消費税・手数料反映後の損益分岐点、課金基盤設計 |
| `07_pwa_to_native_release_guide.md` | **PWA〜ストア展開＆審査対策ガイド**：Workbox PWA 最適化、Capacitor ネイティブ拡張、App Store / Google Play 審査対策、CI/CD 構成 |
| `08_implementation_roadmap.md` | **実装ロードマップ（WBS＆マイルストーン）**：Phase 1〜3 の週別タスク分解、依存関係、外部手続きリードタイム、Go/No-Go 検証ゲート |

## 機械可読スキーマ（`schemas/`）

| ファイル | 用途 |
|---|---|
| `schemas/001_initial_schema.sql` | Turso (libSQL / SQLite) 初期マイグレーション SQL |
| `schemas/gemini_filter_response.schema.json` | Gemini 第1段階（濾過・要約・緊急度判定）用 Structured Outputs JSON Schema |
| `schemas/gemini_reply_response.schema.json` | Gemini 第2段階（返信案3パターン生成）用 Structured Outputs JSON Schema |
| `schemas/gemini_combined_response.schema.json` | Gemini 無料プラン＆フェアユース時（第1＋第2段階統合）用 Structured Outputs JSON Schema |
| `schemas/gemini_refine_response.schema.json` | Gemini トーン微調整（再生成）用 Structured Outputs JSON Schema |
| `schemas/openapi.yaml` | Rust バックエンド API 定義（OpenAPI 3.1 準拠） |

---

## 採用技術スタック早見表

* **Frontend**: Vite + React 19 + TypeScript + Tailwind CSS v4 + Zustand + Framer Motion + Workbox (PWA) → Cloudflare Pages
* **Native Wrapper**: Capacitor（iOS / Android、Share Extension / Intent、WidgetKit / Glance、Haptics、Local Notifications、RevenueCat）
* **Backend**: Rust (`axum`, `tokio`, `reqwest`, `image`, `serde`, `libsql`, `tower-http`, `tracing`) → Google Cloud Run (`asia-northeast1`)
* **Database**: Turso (libSQL) ※メッセージ本文・スクショ・AI出力は**一切保存しない『零残存』設計**
* **AI (LLM)**: Google Gemini API Paid Tier（`gemini-3.5-flash-lite` ＋ `gemini-4-hydrogen` ハイブリッド構成）

---

*最終更新日: 2026年11月24日*
