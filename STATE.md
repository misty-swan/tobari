# 実装・外部手続き進捗管理（STATE）— 帳 - tobari

* **最終更新日**: 2026-11-25
* **現在フェーズ**: Phase 1 — **Week 5 (M5) 実装完了**（Stripe 本番アカウント審査・実機 Android Share Sheet / iOS PWA スタンドアロン確認は外部手続き・実機確認後に実施） ／ 次：**Week 6 (M6)**
* **ロードマップ参照**: [tobari-docs/08_implementation_roadmap.md](tobari-docs/08_implementation_roadmap.md)
* **運用ルール**: 各マイルストーン・主要タスク・外部手続きに進捗があった時点で本書を更新し、完了条件と未解決事項を常に最新化する（秘密値・トークン・個人連絡先・請求先 ID は記載しない）。

---

## 1. マイルストーン進捗（Phase 1〜3）

| フェーズ | マイルストーン | 期間目安 | 状態 | 主な到達目標 |
|---|---|---|---|---|
| **Phase 1**<br>PWA 完成＆公開 | **M1**: 基盤・DB・CI/CD | Week 1 | **完了** | モノレポ、OpenAPI 型生成、Turso 初期スキーマ、Cloud Run/Pages 骨格、CI、法務ページ下書き |
| | **M2**: コア AI ＆ クォータ | Week 2 | **完了** | Gemini ハイブリッド通信、2段階 SSE、フォールバック、日次／バースト制御 |
| | **M3**: UX コア ＆ 濾過画面 | Week 3 | **完了** | 導入 3 幕演出、帳スワイプ UI、濾過 2 段階表示、明暗 WCAG AA、同意モーダル（実機確認は残課題） |
| | **M4**: 認証・共有・お暇タイマー | Week 4 | **完了** | 認証＆削除（`/auth/revoke`）、状態共有「結び」、静かな絶縁、お暇タイマー |
| | **M5**: Stripe 課金 ＆ PWA 完成 | Week 5 | **完了** | Web 決済、フェアユース切替、Workbox オフライン、Web Share Target |
| | **M6**: 監査・最適化・**PWA 公開** | Week 6 | **次に着手** | 零残存セキュリティ監査、Lighthouse 95+ 達成、本番デプロイ＆一般公開 |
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

## 5. Week 4（M4）完了項目チェックリスト

* [x] Backend 認証系実装（`POST /v1/auth/magic-link` 反列挙 `202`・Resend／Dev Noop 送信抽象化、`POST /v1/auth/session` Apple/Google JWKS 検証・Magic Link 消費・初回登録お試し各 3 回付与・Apple `authorization_code` 交換＆AES-256-GCM 暗号化保存、`POST /v1/auth/refresh` トークンローテーション＆再利用検知、`POST /v1/auth/logout`、`DELETE /v1/auth/me` Apple `/auth/revoke` 実行後全テーブル物理削除）
* [x] Backend 状態共有系実装（`GET/PUT /v1/status/me`、`POST /v1/status/me/rotate-link` 単一トランザクション `share_slug` 更新＋既存フォロワー即時絶縁、`GET /v1/status/public/{share_slug}`、`GET/POST /v1/status/following` 無料 1 名／有料 5 名双方向上限検証、`DELETE /v1/status/following/{id}`）
* [x] Frontend 認証・削除 UI（Apple 4.8 同等配置・Google・Magic Link 認証モーダル、`/auth/callback` トークン処理、2 ステップアカウント削除モーダル＆OS 定期購読非自動解約注記、`/legal/account-deletion` Web 即時削除導線）
* [x] Frontend 「結び」状態共有 UI（共有オン／オフ切替・リンク発行／再発行・コピー／共有、`FollowingStatusItem` 一覧・登録／静かな解除、認証不要公開ページ `/share/:slug`、帳開閉状態との自動同期）
* [x] Frontend 「お暇タイマー」（無料：静かな予定通知／有料『帳・極』：独自デザイン着信風シミュレーション画面・カスタムラベルローカル保存、5分／15分／30分／時刻指定、控えめ Web Audio チャイム、PWA 前面待機仕様案内）
* [x] Backend / Frontend 結合・単体検証（モック OIDC/Apple Revoke/Gemini を用いた新規登録 → お試し 3 回 → 状態共有 → `rotate-link` フォロワー失効 → `DELETE /v1/auth/me` 全削除の E2E テスト、`zero_retention_json_logging` 非漏洩検証、Web 20 単体テスト＋ビルド全件パス）

---

## 6. Week 5（M5）完了項目チェックリスト

* [x] Backend Stripe Web 課金実装（`POST /v1/billing/checkout` オープンリダイレクト防止＆`409 ALREADY_SUBSCRIBED`、`POST /v1/billing/portal`、`POST /v1/webhooks/stripe` 定数時間 `Stripe-Signature` HMAC-SHA256 検証・`webhook_events` 冪等性・Stripe/App Store/Play Store 全契約合算による `users.plan_tier` 再計算）
* [x] Backend 定期クリーンアップエンドポイント実装（`POST /internal/cleanup`、`CLEANUP_BEARER_TOKEN` 定数時間認証、過去日 `guest_ip_buckets`・期限切れ／消費済み `auth_challenges`・期限切れ／24h 経過失効済み `refresh_tokens` の物理削除）
* [x] Backend 結合テスト拡充（`tests/billing_and_cleanup_tests.rs`：Checkout/Portal・Webhook ライフサイクル＆重複耐性＆マルチプロバイダ・日次 50 / 月次 500 合算フェアユース切替＆JST 跨ぎリセット・クリーンアップ・零残存ログ非漏洩）
* [x] Frontend Web 課金導線＆有料機能アンロック（`PlusBottomSheet` の月額/年額 Checkout 接続＆Portal 接続、`isWebBillingAllowed()` による Capacitor ネイティブビルド抑止、日次上限・微調整・結び上限の 3 タイミング導線、幕テクスチャ 4 種＆オフライン Web Audio 環境音 3 種）
* [x] Frontend Workbox PWA・Web Share Target 完成（`vite-plugin-pwa` `injectManifest` 構成、`manifest.webmanifest` `lang: "ja"` / 192・512・maskable アイコン / `share_target`、`src/sw.ts` `/share-target` `POST` → `303` リダイレクト＆`/filter?shared=1` 読込時 `cache.delete()` 零残存破棄、オフライン App Shell、iOS `viewport-fit=cover` ＆ `safe-area-inset` 対応、26 単体テスト＋PWA ビルド全件パス）

---

## 7. 外部手続き・インフラ構築状況（ロードマップ 2.2 節）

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

## 8. 公開前・既知の未解決事項（Open Items）

1. **特商法・問い合わせ先プレースホルダー入力**：公開前に `apps/web/src/pages/legal/legalData.ts` の 5 箇所の `【公開前要設定：...】`（`operatorName`, `representativeName`, `address`, `phone`, `contactEmail`）を実値へ更新する。
2. **本番・ステージング暗号シークレット投入**：Cloud Run 展開前（Week 6 まで）に `JWT_SECRET`・`IP_HASH_SECRET`（32 バイト以上）および `STRIPE_SECRET_KEY`・`STRIPE_WEBHOOK_SECRET`・`STRIPE_PRICE_ID_MONTHLY`・`STRIPE_PRICE_ID_YEARLY`・`CLEANUP_BEARER_TOKEN`（任意で `TOKEN_ENCRYPTION_KEY`）を Secret Manager へ登録し、`APP_ENV=production` / `GEMINI_PAID_TIER=true` で起動する。
3. **Stripe 本番／テストアカウント設定**：Stripe 本人確認・月額 580 円／年額 4,800 円の商品／価格 ID 作成・Webhook エンドポイント登録を完了させ実決済を通す。
4. **実機端末でのタッチ・PWA・ブラウザ疎通確認**：Week 3 のスワイプ／クリップボード、Week 4 の「お暇タイマー」「結び」「Magic Link」、および Week 5 の Android 共有シート（`/share-target` 2 タップ起動・Cache Storage 残存ゼロ）・iOS スタンドアロン PWA 安全領域・機内モードオフライン動作の実機確認（ローカル CLI 環境に実機エミュレータが無いため未実施）。
5. **外部 OAuth / メール配信の本番設定**：独自ドメイン確定後に `RESEND_API_KEY`・`APPLE_CLIENT_IDS` / `APPLE_TEAM_ID` / `APPLE_KEY_ID` / `APPLE_PRIVATE_KEY_PEM`・`GOOGLE_CLIENT_IDS` を設定し実プロバイダで疎通確認する。

---

## 9. 次のアクション（Week 6: M6 — 品質監査・負荷確認・PWA 本番公開）

* [ ] Infra / CI/CD：`.github/workflows/deploy.yml` 構築（`apps/web` → Cloudflare Pages、`apps/api` → マルチステージ Dockerfile `cargo-chef` ＋ `distroless` で Google Cloud Run `asia-northeast1` へデプロイ、Cloud Scheduler から `/internal/cleanup` 定期実行）
* [ ] 零残存セキュリティ監査：コンテナ `/tmp` 非書込確認、本番 JSON ログ非漏洩監査、Gemini Paid Tier 本番強制検証
* [ ] 性能計測：4G 回線相当で Lighthouse Performance 95+・FCP 1.2 秒以内、ウォーム時 SSE 開始〜第 1 段階表示 1.5 秒以内を確認
* [ ] 法務ページ確定＆公開準備：`legalData.ts` 実値入力、利用規約・プライバシーポリシー・特商法表記・Web アカウント削除導線の最終確認、Phase 1 Go / No-Go チェックリスト全項目クリアをもって一般公開
