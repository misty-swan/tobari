# 03. システムアーキテクチャ ＆ セキュリティ設計書

## 1. 全体アーキテクチャ構成

個人〜少人数運用での**「初期固定費ほぼゼロ」「超高速レスポンス」「高セキュリティ（零残存）」**を同時に満たす、Rust × サーバーレス × エッジ構成を採用する。

```text
[Client: PWA (Cloudflare Pages) / iOS & Android (Capacitor)]
      │
      │ HTTPS / REST & SSE (Server-Sent Events)
      ▼
[Backend API: Rust (Axum / Tokio) on Google Cloud Run (asia-northeast1)]
      │
      ├───(1) 軽量メタデータ読み書き───▶ [Turso (libSQL) Tokyo Region]
      │     ※ユーザー、認証トークンハッシュ、課金状態、利用回数＆お試し残数、状態共有のみ
      │
      ├───(2) 画像/本文をメモリ上完結で転送──▶ [Google Gemini API (Paid Tier)]
      │     ・無料 / フェアユース超過時: gemini-3.5-flash-lite（1リクエスト統合）
      │     ・有料 / 初回登録お試し時:
      │         第1段階: gemini-3.5-flash-lite ∥ 第2段階: gemini-4-hydrogen (thinkingLevel: low)
      │
      └───(3) 課金セッション発行 ◀──▶ Webhook 受信 ──▶ [Stripe (Web/PWA) / RevenueCat (iOS/Android)]
```

---

## 2. 技術スタック詳細と選定理由

### 2.1 バックエンド（Rust）
* **言語・フレームワーク**：Rust (`axum 0.8` + `tokio` + `tower-http`)
  * コールドスタートが極めて速く、メモリ消費量が数十 MB オーダーで収まるため、Google Cloud Run の最小スペック（256MiB〜512MiB / 1 vCPU）でも高スループットを発揮。
  * 画像バイト列をメモリ上だけで高速にリサイズ・圧縮し、スコープ終了時に確実にドロップできる安全性が『零残存』設計と極めて相性が良い。
* **主要クレート構成**：
  * `axum` / `axum-extra`：HTTP ルーティング、Multipart 受信（`DefaultBodyLimit::max(10 * 1024 * 1024)`）、SSE (`axum::response::Sse`)
  * `reqwest` (`rustls-tls` + `webpki-roots`)：Gemini API / Apple / Google / Stripe / RevenueCat クライアント（`distroless` コンテナでも外部証明書ストアに依存せず TLS 検証可能）
  * `image`：アップロード画像のメモリ内デコード＆リサイズ。CPU 負荷による Tokio 非同期スレッド阻害を防ぐため **`tokio::task::spawn_blocking`** 上で実行し、長辺最大 1280px・**JPEG 品質 82%** へ再エンコードすることで EXIF（撮影日時・位置情報等）メタデータも自動的に完全破棄する。
  * `libsql`：Turso エッジデータベース接続（※接続確立時に毎回 `PRAGMA foreign_keys = ON;` を必須実行）
  * `serde` / `serde_json`：厳密な型検証と Structured Outputs デシリアライズ
  * `jsonwebtoken` / `sha2` / `hmac` / `subtle`：Apple / Google JWKS 検証、独自セッション JWT 発行・検証、Magic Link／リフレッシュトークン／匿名化 IP のハッシュ化、Stripe・RevenueCat Webhook の定数時間検証（Phase 2 以降で Passkey 本格対応時は `webauthn-rs` を追加）
  * `tokio-util` / `zeroize`：`CancellationToken` によるクライアント切断時の上流タスク即時キャンセル、およびメモリ上の機密文字列（トークン・一時テキスト）の明示ゼロクリア
  * `tracing` / `tracing-subscriber`：構造化 JSON ログ（PII 出力禁止ポリシー適用）
* **インフラ・通信設定**：Google Cloud Run（`asia-northeast1` 東京リージョン・Tier 1 無料枠対象）
  * `min-instances: 0`（初期は固定費ゼロ。ユーザー増加後にコールドスタート対策で `1` へ引き上げ）
  * `timeout: 60s`（SSE 2段階応答に十分な余裕を確保）
  * **SSE ストリーム保護**：レスポンスに `Cache-Control: no-cache, no-transform` および `X-Accel-Buffering: no` を付与し、15秒間隔の keep-alive コメント送信を有効化。
  * **CORS ポリシー**：本番 PWA オリジンに加え、Capacitor ネイティブ WebView からの呼び出しに必要な `capacitor://localhost`（iOS）および `https://localhost`（Android）を許可オリジンに含める。

### 2.2 データベース（Turso / libSQL）
* **採用理由**：SQLite 互換で開発・テスト（インメモリ SQLite での `cargo test`）が爆速かつ無料枠が大きい。Cloud Run から HTTP/hrana プロトコルで低レイテンシ接続可能。
* **保持データ範囲**：ユーザー識別子、認証チャレンジ／リフレッシュトークン（ハッシュ値のみ）、サブスクリプション状態＆Webhook 冪等イベント ID、日次／月次レートリミットカウンタ、ゆるい状態共有（ステータス・バッテリー値・復帰目安・共有トークン・フォロワー）のみ。**メッセージ内容・スクショ・AI 出力履歴は一切格納しない。**

### 2.3 フロントエンド（最適化 PWA → Capacitor）
* **フレームワーク**：Vite + React 19 + TypeScript（パッケージマネージャ：`pnpm`）
* **スタイリング＆演出**：Tailwind CSS v4 + Framer Motion（または軽量な CSS View Transitions + Pointer Events による 60fps スワイプ幕制御）
* **状態管理＆通信**：
  * クライアント状態：Zustand（永続化は `localStorage` / IndexedDB にテーマ・お暇タイマー用カスタムラベルなどユーザー設定のみ。預けた画像・テキスト・AI 結果はメモリ上のみに保持し画面離脱時に破棄）
  * サーバー通信：`fetch` + ReadableStream による SSE パーサ（`EventSource` は POST＋認証ヘッダを送れないため、`fetch` ストリームを採用）
* **PWA 最適化**：`vite-plugin-pwa` (Workbox)
  * App Shell キャッシュ、オフライン動作保証、Web Share Target API（Android PWA で共有メニューから直接画像を受け取る）、ホーム画面追加促進 UX。
* **ホスティング**：Cloudflare Pages（エッジ配信・無料帯域・GitHub 連携プレビュー環境）

---

## 3. 『零残存（Zero-Retention）』プライバシー＆セキュリティ設計

『帳』の最大の信頼資産である「見られたくない画面を安心して預けられる」設計を、以下の5層で担保する。

1. **保存媒体ゼロ（In-Memory Only Processing）**
   * Rust サーバーは `multipart/form-data` で受け取った画像を一時ファイル（`/tmp` 等）へ**書き出さない**。10MB 上限付きでメモリ上の `bytes::Bytes` として受け取り、`spawn_blocking` で長辺 1280px / JPEG 82% へ変換（EXIF 削除）して Gemini API へ送信する。
   * レスポンス生成完了、またはクライアント切断（`CancellationToken` 発火によるタスク `abort()`）と同時に、Rust の所有権モデルおよび `zeroize` によりメモリが即時解放・消去される。
2. **ログ無記録（Zero-Payload Logging）**
   * `tracing` ミドルウェアでは、リクエストボディ、画像データ、テキスト入力、Gemini の応答本文、Authorization ヘッダ、`share_slug`、メールアドレスを**一切ログ出力しない**。記録するのは `request_id`, `user_tier`, `model_used`, `latency_ms`, `input_tokens`, `output_tokens`, `http_status` などのメトリクスのみ。
3. **AI 学習利用の完全オプトアウト**
   * 本番環境（PWA 公開時点から）は必ず **Gemini API Paid Tier**（または Vertex AI）を使用する。無料枠 API キーは開発環境のダミーデータ検証以外では絶対に使用しない。
4. **クライアント側の自動揮発**
   * 画面プレビュー用の Object URL (`URL.createObjectURL`) は、濾過完了または画面離脱時に `URL.revokeObjectURL` で即時破棄する。
   * Android PWA の Web Share Target 経由で Service Worker が一時的に Cache Storage へ保持した画像、および Phase 2 の iOS Share Extension が App Group 一時領域へ受け渡した画像は、アプリ画面でメモリへ読み込んだ直後に `cache.delete()` / ファイル削除を実行し端末上にも残さない。
5. **最小権限のゲスト識別 ＆ 匿名 IP 制御**
   * 未ログインユーザーはクライアント生成のランダム UUID（`X-Tobari-Device-Id`）＋ サーバー側で日次ローテーション秘密ソルト付き `HMAC-SHA256` によりハッシュ化した IP アドレスのみでレート制限を行い、生 IP アドレスを DB に保存しない。`guest_ip_buckets` の旧日付レコードは日次バッチ等で定期物理削除する。

---

## 4. 可用性・フォールバック設計

* **モデル抽象化（`LlmProvider` Trait）**
  * Rust 側で `async trait LlmProvider` を定義し、`GeminiFlashLiteClient` と `GeminiHydrogenClient` を実装。モデル ID は環境変数（`GEMINI_FILTER_MODEL`, `GEMINI_PREMIUM_MODEL`）から注入し、将来のモデル世代交代時にコード変更なしで切替可能にする。
* **自動グレースフル・デグラデーション**
  * 有料（およびお試し）ユーザー向けの `POST /v1/tobari/filter` 第2段階または `POST /v1/tobari/refine` において、`gemini-4-hydrogen` がタイムアウト（12秒超過）または 429/5xx エラーを返した場合、エラー画面で止めず、即座に `gemini-3.5-flash-lite` へ自動フォールバックして返信案を届け、メタデータに `fallback: true` を付与する。
