# 03. システムアーキテクチャ ＆ セキュリティ設計書

## 1. 全体アーキテクチャ構成

個人〜少人数運用での**「初期固定費ほぼゼロ」「超高速レスポンス」「高セキュリティ（零残存）」**を同時に満たす、Rust × サーバーレス × エッジ構成を採用する。

```
[Client: PWA (Cloudflare Pages) / iOS & Android (Capacitor)]
      │
      │ HTTPS / REST & SSE (Server-Sent Events)
      ▼
[Backend API: Rust (Axum / Tokio) on Google Cloud Run (asia-northeast1)]
      │
      ├───(1) 軽量メタデータ読み書き───▶ [Turso (libSQL) Tokyo Region]
      │     ※ユーザー、利用回数、状態共有、課金ステータスのみ
      │
      ├───(2) 画像/本文をメモリ上完結で転送──▶ [Google Gemini API (Paid Tier)]
      │     ・Phase 1 / Free: gemini-3.5-flash-lite
      │     ・Phase 2 / Paid: gemini-4-hydrogen (thinking_level: low)
      │
      └───(3) 課金Webhook受信─────────▶ [Stripe (Web/PWA) / RevenueCat (iOS/Android)]
```

---

## 2. 技術スタック詳細と選定理由

### 2.1 バックエンド（Rust）
* **言語・フレームワーク**：Rust (`axum 0.8` + `tokio` + `tower-http`)
  * コールドスタートが極めて速く、メモリ消費量が数十 MB オーダーで収まるため、Google Cloud Run の最小スペック（256MiB〜512MiB / 1 vCPU）でも高スループットを発揮。
  * 画像バイト列をメモリ上だけで高速にリサイズ・圧縮し、スコープ終了時に確実にドロップできる安全性が『零残存』設計と極めて相性が良い。
* **主要クレート構成**：
  * `axum` / `axum-extra`：HTTP ルーティング、Multipart 受信、SSE (`axum::response::Sse`)
  * `reqwest` (rustls-tls)：Gemini API / RevenueCat / Stripe クライアント
  * `image`：アップロードされたスクショのメモリ内リサイズ（長辺最大 1280px、JPEG/WebP 圧縮によるトークン＆帯域削減）
  * `libsql`：Turso エッジデータベース接続
  * `serde` / `serde_json`：厳密な型検証と Structured Outputs デシリアライズ
  * `jsonwebtoken` / `argon2`：認証トークン（Passkey / Magic Link / Apple・Google Sign-In）検証
  * `tracing` / `tracing-subscriber`：構造化 JSON ログ（PII 出力禁止ポリシー適用）
* **インフラ**：Google Cloud Run（`asia-northeast1` 東京リージョン）
  * `min-instances: 0`（初期は固定費ゼロ。ユーザー増加後にコールドスタート対策で `1` へ引き上げ）
  * `timeout: 60s`（SSE 2段階応答に十分な余裕を確保）

### 2.2 データベース（Turso / libSQL）
* **採用理由**：SQLite 互換で開発・テスト（インメモリ SQLite での `cargo test`）が爆速かつ無料枠が大きい。Cloud Run から HTTP/hrana プロトコルで低レイテンシ接続可能。
* **保持データ範囲**：ユーザー識別子、サブスクリプション状態、日次／月次レートリミットカウンタ、ゆるい状態共有（ステータス・バッテリー値・復帰目安・共有トークン）のみ。**メッセージ内容・スクショ・AI 出力履歴は一切格納しない。**

### 2.3 フロントエンド（最適化 PWA → Capacitor）
* **フレームワーク**：Vite + React 19 + TypeScript（パッケージマネージャ：`pnpm`）
* **スタイリング＆演出**：Tailwind CSS v4 + Framer Motion（または軽量な CSS View Transitions + Pointer Events による 60fps スワイプ幕制御）
* **状態管理＆通信**：
  * クライアント状態：Zustand（永続化は `localStorage` / IndexedDB にユーザー設定とローカル下書きのみ）
  * サーバー通信：`fetch` + ReadableStream による SSE パーサ（`EventSource` は POST＋認証ヘッダを送れないため、`fetch` ストリームを採用）
* **PWA 最適化**：`vite-plugin-pwa` (Workbox)
  * App Shell キャッシュ、オフライン動作保証、Web Share Target API（Android PWA で共有メニューから直接画像を受け取る）、ホーム画面追加促進 UX。
* **ホスティング**：Cloudflare Pages（エッジ配信・無料帯域・GitHub 連携プレビュー環境）

---

## 3. 『零残存（Zero-Retention）』プライバシー＆セキュリティ設計

『帳』の最大の信頼資産である「見られたくない画面を安心して預けられる」設計を、以下の5層で担保する。

1. **保存媒体ゼロ（In-Memory Only Processing）**
   * Rust サーバーは `multipart/form-data` で受け取った画像を一時ファイル（`/tmp` 等）へ**書き出さない**。メモリ上の `bytes::Bytes` として最大サイズ（例：10MB）制限付きで受け取り、そのままメモリ内でリサイズ・Base64 化して Gemini API へ送信する。
   * レスポンス生成完了またはリクエスト中断（クライアント切断）と同時に、Rust の所有権モデルによりメモリが即時解放される。
2. **ログ無記録（Zero-Payload Logging）**
   * `tracing` ミドルウェアでは、リクエストボディ、画像データ、テキスト入力、Gemini の応答本文を**一切ログ出力しない**。記録するのは `request_id`, `user_tier`, `model_used`, `latency_ms`, `input_tokens`, `output_tokens`, `http_status` などのメトリクスのみ。
3. **AI 学習利用の完全オプトアウト**
   * 本番環境（PWA 公開時点から）は必ず **Gemini API Paid Tier**（または Vertex AI）を使用する。無料枠 API キーは開発環境のダミーデータ検証以外では絶対に使用しない。
4. **クライアント側の自動揮発**
   * フロントエンドで表示したスクショの Object URL (`URL.createObjectURL`) は、濾過完了または画面離脱時に `URL.revokeObjectURL` で即時破棄する。ブラウザの履歴やキャッシュに元画像を残さない。
5. **最小権限のゲスト識別**
   * 未ログインユーザーはクライアント生成のランダム UUID（`X-Tobari-Device-Id`）＋ サーバー側でハッシュ化した IP アドレス（日次ローテーションするソルト付き SHA-256）のみでレート制限を行い、生 IP アドレスを DB に保存しない。

---

## 4. 可用性・フォールバック設計

* **モデル抽象化（`LlmProvider` Trait）**
  * Rust 側で `async trait LlmProvider` を定義し、`GeminiFlashLiteClient` と `GeminiHydrogenClient` を実装。モデル ID は環境変数（`GEMINI_FILTER_MODEL`, `GEMINI_PREMIUM_MODEL`）から注入し、将来のモデル世代交代時にコード変更なしで切替可能にする。
* **自動グレースフル・デグラデーション**
  * 有料ユーザー向け第2段階（`gemini-4-hydrogen`）がタイムアウト（例：12秒超過）または 429/5xx エラーを返した場合、エラー画面で止めず、即座に `gemini-3.5-flash-lite` へ自動フォールバックして返信案を届け、SSE メタデータに `fallback: true` を付与する。
