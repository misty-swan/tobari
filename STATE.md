# 実装・外部手続き進捗管理（STATE）— 帳 - tobari

* **最終更新日**: 2026-11-24
* **現在フェーズ**: Phase 1 — **Week 1 (M1) 完了** ／ 次：**Week 2 (M2)**
* **ロードマップ参照**: [tobari-docs/08_implementation_roadmap.md](tobari-docs/08_implementation_roadmap.md)
* **運用ルール**: 各マイルストーン・主要タスク・外部手続きに進捗があった時点で本書を更新し、完了条件と未解決事項を常に最新化する（秘密値・トークン・個人連絡先・請求先 ID は記載しない）。

---

## 1. マイルストーン進捗（Phase 1〜3）

| フェーズ | マイルストーン | 期間目安 | 状態 | 主な到達目標 |
|---|---|---|---|---|
| **Phase 1**<br>PWA 完成＆公開 | **M1**: 基盤・DB・CI/CD | Week 1 | **完了** | モノレポ、OpenAPI 型生成、Turso 初期スキーマ、Cloud Run/Pages 骨格、CI、法務ページ下書き |
| | **M2**: コア AI ＆ クォータ | Week 2 | **次に着手** | Gemini ハイブリッド通信、2段階 SSE、フォールバック、日次／バースト制御 |
| | **M3**: UX コア ＆ 濾過画面 | Week 3 | 未着手 | 導入 3 幕演出、帳スワイプ UI、濾過 2 段階表示、明暗 WCAG AA、同意モーダル |
| | **M4**: 認証・共有・お暇タイマー | Week 4 | 未着手 | 認証＆削除（`/auth/revoke`）、状態共有「結び」、静かな絶縁、お暇タイマー |
| | **M5**: Stripe 課金 ＆ PWA 完成 | Week 5 | 未着手 | Web 決済、フェアユース切替、Workbox オフライン、Web Share Target |
| | **M6**: 監査・最適化・**PWA 公開** | Week 6 | 未着手 | 零残存セキュリティ監査、Lighthouse 95+ 達成、本番デプロイ＆一般公開 |
| **Phase 2**<br>ネイティブ化＆<br>ストア公開 | **M7**: Capacitor ＆ ネイティブ基盤 | Week 7 | 未着手 | iOS/Android 化、Haptics、ローカル通知、Apple / Google ネイティブ認証 |
| | **M8**: 共有拡張 ＆ ウィジェット | Week 8 | 未着手 | Share Extension / Intent、WidgetKit / Glance、Play クローズドテスト開始 |
| | **M9**: RevenueCat ＆ 審査対策完了 | Week 9 | 未着手 | アプリ内課金統合、Web 契約同期、Apple/Google ガイドライン全項目実機検証 |
| | **M10**: テスト完了・**ストア公開** | Week 10 | 未着手 | TestFlight / 14 日間テスト完了、App Store / Google Play 審査通過＆公開 |
| **Phase 3**<br>成長・次期展開 | **M11+**: 事業成長 ＆ 拡張検証 | Week 11〜 | 未着手 | 損益分岐点突破、MRR 目標達成、ローカル文体プロフィール、英語版検証 |

---

## 2. Week 1（M1）完了項目チェックリスト

* [x] モノレポ構成初期化（`pnpm-workspace.yaml`、`package.json`、`pnpm-lock.yaml`）
* [x] Backend 基盤（`apps/api`）：`axum 0.8` / `libsql` / `tower-http` / `tracing`、接続ごとの `PRAGMA foreign_keys = ON;` 強制、埋め込み `001_initial_schema.sql` マイグレーションランナー、`GET /healthz`、CORS（PWA ＋ `capacitor://localhost` / `https://localhost`）、零残存 JSON ログ
* [x] Backend 結合テスト（インメモリ SQLite 全 9 テーブル＆冪等性・外部キー／`ON DELETE CASCADE`・全 `CHECK`/`UNIQUE` 制約、`/healthz`・CORS・JSON ログ非漏洩）
* [x] Frontend 基盤（`apps/web`）：Vite 8 + React 19 + TypeScript (`~5.9.3`) + Tailwind CSS v4 + Zustand + Framer Motion、`openapi-typescript` 自動生成＆差分チェック、明暗カラーパレット（`夜の帳`・`昼の帳`）＆タイポグラフィ、Cloudflare Pages SPA 用 `public/_redirects`
* [x] CI 構築（`.github/workflows/ci.yml`）：`pnpm check` および `cargo fmt --check` / `cargo clippy --all-targets -- -D warnings` / `cargo test`
* [x] 法務ページ下書き（`apps/web/src/pages/legal/`）：`/legal/terms`、`/legal/privacy`、`/legal/tokushoho`、`/legal/account-deletion`（クライアント側ルーティング込み）

---

## 3. 外部手続き・インフラ構築状況（ロードマップ 2.2 節）

| 項目 | 状態 | 構築済みリソース / メモ |
|---|---|---|
| **Google Cloud ＆ Gemini API Paid Tier** | **完了** | `tobari-dev-misty`（dev）／ `tobari-prod-misty`（prod）を作成し請求紐付け済み。`run` / `artifactregistry` / `generativelanguage` / `secretmanager` / `apikeys` / `iamcredentials` API 有効化、`asia-northeast1/tobari` Artifact Registry 作成済み。Paid Tier Gemini API キー（`tobari-gemini-paid-key`）で `/v1beta/models` 疎通および `gemini-3.5-flash-lite`・`gemini-4-hydrogen` 利用可否を確認済み。Secret Manager へ `GEMINI_API_KEY`・`TURSO_DATABASE_URL`・`TURSO_AUTH_TOKEN` を格納済み。ローカル開発用 `apps/api/.env`（Git 管理外・mode 600）作成済み。 |
| **Turso (libSQL / Tokyo `aws-ap-northeast-1`)** | **完了** | `default` グループに `tobari-dev` / `tobari-prod` を作成し、`001_initial_schema.sql` を適用・全 9 テーブル＆冪等性確認済み。 |
| **法務ページ作成** | **下書き完了** | 利用規約・プライバシーポリシー・特商法表記・アカウント削除案内を実装済み（公開前プレースホルダー未入力）。 |
| **独自ドメイン ＆ Cloudflare Pages** | **保留** | ドメイン取得・確定後に DNS・TLS・Pages デプロイ・API カスタムドメインを設定予定。 |
| **Magic Link メール配信基盤（推奨: Resend）** | **保留** | 送信ドメイン確定後にアカウント設定・SPF / DKIM / DMARC 認証を実施予定。 |
| **Stripe 本番アカウント審査 ＆ 商品登録** | **未着手** | 手動の本人確認・口座登録後、月額 580 円・年額 4,800 円の商品／価格と Webhook を設定。 |
| **Apple Developer Program** | **未着手** | 手動登録・本人確認（年額 12,980 円 / \$99）。 |
| **Google Play Console** | **未着手** | 手動登録（初回 \$25 買い切り）。個人アカウント要件（テスター 12 名以上・14 日間連続クローズドテスト）のため Week 8 末〜Week 9 初頭までに配信開始が必要。 |

---

## 4. 公開前・既知の未解決事項（Open Items）

1. **特商法・問い合わせ先プレースホルダー入力**：公開前に `apps/web/src/pages/legal/legalData.ts` の 5 箇所の `【公開前要設定：...】`（`operatorName`, `representativeName`, `address`, `phone`, `contactEmail`）を実値へ更新する。
2. **`apps/api/Cargo.toml` の未使用依存警告 3 件**：`image`・`jsonwebtoken`・`reqwest` は Week 2 / Week 4 実装向けにあらかじめ組み込んでいるため現時点で未参照警告が出る（`cargo clippy --all-targets -- -D warnings` および `cargo test` は通過）。Week 2・Week 4 実装完了時に解消される。

---

## 5. 次のアクション（Week 2: M2 — Rust コア AI パイプライン ＆ クォータ制御）

* [ ] `async trait LlmProvider` と `GeminiFlashLiteClient` / `GeminiHydrogenClient` の実装（`thinkingConfig: { thinkingLevel: "low" }`, `maxOutputTokens: 2560`, 起動時 Paid Tier チェック）
* [ ] 4 つの Structured Outputs スキーマ（`gemini_filter_response`, `gemini_reply_response`, `gemini_combined_response`, `gemini_refine_response`）の組み込み、`urgency_label` と固定キー `polite`/`soft`/`hold` 配列化・ラベル付与の決定論的処理、文字数超過検証
* [ ] `DefaultBodyLimit::max(10 * 1024 * 1024)` ＋ `tokio::task::spawn_blocking` によるメモリ内画像リサイズ（長辺最大 1280px・JPEG 品質 82%・EXIF 自動破棄）
* [ ] `POST /v1/tobari/filter`（無料／フェアユース時は `3.5-flash-lite` 1 リクエスト統合、有料／お試し時は `Arc<PreparedInput>` 共有による Task A / Task B 並列先行起動、12 秒タイムアウト時 `fallback: true` 自動切替、`CancellationToken` 切断時 `abort()`、SSE ヘッダ＆15 秒 keep-alive）
* [ ] `POST /v1/tobari/refine`（画像非再送・`3.5-flash-lite` フォールバック対応）および `GET /v1/tobari/quota` の実装
* [ ] レートリミット実装（JST 0:00 リセット、ゲスト UUID 1 日 3 回＋日次ソルト付き HMAC-SHA256 匿名 IP 1 日 15 回、全ユーザー 1 分 10 リクエストバースト制限、上流 AI 成功時のみクォータ減算）
* [ ] モック Gemini サーバーによる Rust 結合テスト（2 段階 SSE 順序、12 秒タイムアウト時フォールバック、クライアント切断時タスク中断、ストリーム前 `429` JSON とストリーム中 `event: error` 未消費分離）
