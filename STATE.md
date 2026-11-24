# 実装・外部手続き進捗管理（STATE）— 帳 - tobari

* **最終更新日**: 2026-11-25
* **現在フェーズ**: Phase 1 — **Week 3 (M3) 実装完了**（iOS Safari / Android Chrome 実機タッチ確認は Open Items 参照） ／ 次：**Week 4 (M4)**
* **ロードマップ参照**: [tobari-docs/08_implementation_roadmap.md](tobari-docs/08_implementation_roadmap.md)
* **運用ルール**: 各マイルストーン・主要タスク・外部手続きに進捗があった時点で本書を更新し、完了条件と未解決事項を常に最新化する（秘密値・トークン・個人連絡先・請求先 ID は記載しない）。

---

## 1. マイルストーン進捗（Phase 1〜3）

| フェーズ | マイルストーン | 期間目安 | 状態 | 主な到達目標 |
|---|---|---|---|---|
| **Phase 1**<br>PWA 完成＆公開 | **M1**: 基盤・DB・CI/CD | Week 1 | **完了** | モノレポ、OpenAPI 型生成、Turso 初期スキーマ、Cloud Run/Pages 骨格、CI、法務ページ下書き |
| | **M2**: コア AI ＆ クォータ | Week 2 | **完了** | Gemini ハイブリッド通信、2段階 SSE、フォールバック、日次／バースト制御 |
| | **M3**: UX コア ＆ 濾過画面 | Week 3 | **完了** | 導入 3 幕演出、帳スワイプ UI、濾過 2 段階表示、明暗 WCAG AA、同意モーダル（実機確認は残課題） |
| | **M4**: 認証・共有・お暇タイマー | Week 4 | **次に着手** | 認証＆削除（`/auth/revoke`）、状態共有「結び」、静かな絶縁、お暇タイマー |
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
* [x] CI 構築（`.github/workflows/ci.yml`）：`pnpm check` および `cargo fmt --check` / `cargo clippy --all-targets -- -D warnings`・`cargo test`
* [x] 法務ページ下書き（`apps/web/src/pages/legal/`）：`/legal/terms`、`/legal/privacy`、`/legal/tokushoho`、`/legal/account-deletion`（クライアント側ルーティング込み）

---

## 3. Week 2（M2）完了項目チェックリスト

* [x] `async trait LlmProvider` と `GeminiFlashLiteClient` / `GeminiHydrogenClient` の実装（`thinkingConfig: { thinkingLevel: "low" }`, `maxOutputTokens: 2560`, 起動時 Paid Tier ポリシー＆モデル検証チェック）
* [x] 4 つの Structured Outputs スキーマ（`gemini_filter_response`, `gemini_reply_response`, `gemini_combined_response`, `gemini_refine_response`）の組み込み、`urgency_label` と固定キー `polite`/`soft`/`hold` 配列化・ラベル付与の決定論的処理、文字数超過検証（穏当超過の自然整形／極端超過の拒否）
* [x] `DefaultBodyLimit::max(10 * 1024 * 1024)` ＋ `tokio::task::spawn_blocking` によるメモリ内画像リサイズ（長辺最大 1280px・JPEG 品質 82%・アルファ白背景合成・EXIF 自動破棄）
* [x] `POST /v1/tobari/filter`（無料／お試し消費後／フェアユース時は `3.5-flash-lite` 1 リクエスト統合、有料／お試し時は `Arc<PreparedInput>` 共有による Task A / Task B 並列先行起動、12 秒タイムアウト／エラー時 `fallback: true` 自動切替、`CancellationToken` ＋ `AbortOnDrop` 切断時即時 `abort()`、SSE ヘッダ＆15 秒 keep-alive）
* [x] `POST /v1/tobari/refine`（Bearer JWT 必須、画像非再送、有料／お試し残数制御、`3.5-flash-lite` フォールバック＆フェアユース切替対応）および `GET /v1/tobari/quota` の実装
* [x] レートリミット実装（JST 0:00 リセット、ゲスト UUID 1 日 3 回＋日次ソルト付き HMAC-SHA256 匿名 IP 1 日 15 回、全ユーザー 1 分 10 リクエストバースト制限、上流 AI 成功時のみクォータ減算）
* [x] モック Gemini サーバーによる Rust 結合テスト（2 段階 SSE 順序、12 秒タイムアウト／5xx／429 時フォールバック、クライアント切断時タスク中断＆未消費、ストリーム前 `429` JSON とストリーム中 `event: error` 未消費分離、画像リサイズ／EXIF 破棄／413 拒否、`/refine` 全分岐、零残存 JSON ログ検証）

---

## 4. Week 3（M3）完了項目チェックリスト

* [x] 「『帳』とは…」導入 3 幕演出（縦書き／字間明朝、第 3 幕 60fps スワイプ体験、`prefers-reduced-motion: reduce` 簡略化、「結びと設定」画面からの「帳の物語をもう一度見る」再再生対応）
* [x] 最小 3 タブ構成（`濾過` / `帳` / `結び`）＋全画面上端ハンドルからの「帳を下ろす／上げる」60fps Pointer Events（`requestAnimationFrame` + `translate3d`）スワイプ幕制御（ローカル完結・オフライン／ゲスト対応）
* [x] 「濾過」タブ：画像選択（PNG/JPEG/WebP 最大 10MB）・ドラッグ＆ドロップ・クリップボード 1 タップ貼り付け／`paste` イベント・テキスト入力、初回実行直前の外部 AI 一時送信・零残存同意モーダル、`fetch` + `ReadableStream` SSE パーサ（`X-Tobari-Device-Id` 付与）、関係性 6 チップ＋自動判定、スタンス選択
* [x] 第 1 段階（緊急度バッジ・トゲ抜き要約・一言ねぎらい）即座表示 ＋ 第 2 段階（`丁寧` / `やわらかめ` / `まずは保留` 3 カード）フェードイン、調整 5 チップ（ゲスト時『帳・極』案内ボトムシート／認証後 `/v1/tobari/refine` 接続）、ワンタップコピー＋`URL.revokeObjectURL` 即時破棄＋静かな完了トースト
* [x] 明暗両モード（`夜の帳`・`昼の帳`）の WCAG AA（4.5:1 以上）コントラスト比テスト（`tests/contrast.test.ts`）・SSE パーサ＆API クライアント単体テスト（`tests/*.test.ts`）・実 `apps/api` とのライブ SSE 結合スモークテスト

---

## 5. 外部手続き・インフラ構築状況（ロードマップ 2.2 節）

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

## 6. 公開前・既知の未解決事項（Open Items）

1. **特商法・問い合わせ先プレースホルダー入力**：公開前に `apps/web/src/pages/legal/legalData.ts` の 5 箇所の `【公開前要設定：...】`（`operatorName`, `representativeName`, `address`, `phone`, `contactEmail`）を実値へ更新する。
2. **本番・ステージング暗号シークレット投入**：Cloud Run 展開前（Week 6 まで）に `JWT_SECRET`・`IP_HASH_SECRET`（32 バイト以上）を Secret Manager へ登録し、`APP_ENV=production` / `GEMINI_PAID_TIER=true` で起動する。
3. **実機端末でのタッチ・ブラウザ疎通確認**：Week 3 の「導入 3 幕スワイプ」「上端スワイプ幕制御」「クリップボード画像貼り付け／コピー」の iOS Safari / Android Chrome 実機確認（開発環境のローカル CLI 環境には実機エミュレータが無いため未実施）。

---

## 7. 次のアクション（Week 4: M4 — 認証・アカウント削除・ゆるい状態共有・お暇タイマー）

* [ ] Backend 認証系実装（`POST /v1/auth/magic-link`、`POST /v1/auth/session`、`POST /v1/auth/refresh`、`POST /v1/auth/logout`、`DELETE /v1/auth/me` ＆ Apple `/auth/revoke` 失効後物理削除）
* [ ] Backend 状態共有系実装（`GET/PUT /v1/status/me`、`POST /v1/status/me/rotate-link` 単一トランザクション絶縁、`GET /v1/status/public/{share_slug}`、`GET/POST /v1/status/following`、`DELETE /v1/status/following/{id}`）
* [ ] Frontend 認証・削除 UI（Apple / Google / Magic Link ログイン画面、2 ステップアカウント削除 UI と OS 定期購読非自動解約注記）
* [ ] Frontend 「結び」状態共有 UI（共有リンク発行／再発行、公開ステータス閲覧 `/share/:slug`、フォロー登録／静かな解除）
* [ ] Frontend 「お暇タイマー」（無料：静かな予定通知／有料：着信風独自シミュレーション UI・カスタムラベルローカル保存・PWA 前面待機仕様案内）
* [ ] 新規登録 → お試し 3 回 → 状態共有 → `rotate-link` フォロワー失効 → `DELETE /v1/auth/me` 全削除の E2E 結合検証
