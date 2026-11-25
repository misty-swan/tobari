# 実装・外部手続き進捗管理（STATE）— 帳 - tobari

* **最終更新日**: 2026-11-25
* **現在フェーズ**: Phase 1 — **Week 6.5 (M6.5) UX・ビジュアル磨き込み完了**（外部手続き・AI Studio クレジット補充・GitHub Actions 本番シークレット設定後に一般公開） ／ 次：公開作業 → Phase 2 Week 7 (M7)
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
| | **M6**: 監査・最適化・**PWA 公開** | Week 6 | **監査・最適化完了（外部手続き後に一般公開）** | 零残存セキュリティ監査、Lighthouse 100 達成、Docker / Cloud Run / Pages デプロイ基盤構築 |
| | **M6.5**: UX・ビジュアル磨き込み（公開前改善） | Week 6.5 | **完了** | 降りる帳のデザイン刷新（質感・光影・所作演出・導入第 3 幕統一）、初回〜各タブの使い方導線・サンプル体験改善 |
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
* [x] Frontend 「お暇タイマー」（無料：静かな予定通知／有料『帳・極』：独自デザイン着信風シミュレーション画面・カスタムラベルローカル保存、5分／15分／30分／時刻指定、控えめ Web Audio チャイム、PWA 前面表示待機仕様案内）
* [x] Backend / Frontend 結合・単体検証（モック OIDC/Apple Revoke/Gemini を用いた新規登録 → お試し 3 回 → 状態共有 → `rotate-link` フォロワー失効 → `DELETE /v1/auth/me` 全削除の E2E テスト、`zero_retention_json_logging` 非漏洩検証、Web 20 単体テスト＋ビルド全件パス）

---

## 6. Week 5（M5）完了項目チェックリスト

* [x] Backend Stripe Web 課金実装（`POST /v1/billing/checkout` オープンリダイレクト防止＆`409 ALREADY_SUBSCRIBED`、`POST /v1/billing/portal`、`POST /v1/webhooks/stripe` 定数時間 `Stripe-Signature` HMAC-SHA256 検証・`webhook_events` 冪等性・Stripe/App Store/Play Store 全契約合算による `users.plan_tier` 再計算）
* [x] Backend 定期クリーンアップエンドポイント実装（`POST /internal/cleanup`、`CLEANUP_BEARER_TOKEN` 定数時間認証、過去日 `guest_ip_buckets`・期限切れ／消費済み `auth_challenges`・期限切れ／24h 経過失効済み `refresh_tokens` の物理削除）
* [x] Backend 結合テスト拡充（`tests/billing_and_cleanup_tests.rs`：Checkout/Portal・Webhook ライフサイクル＆重複耐性＆マルチプロバイダ・日次 50 / 月次 500 合算フェアユース切替＆JST 跨ぎリセット・クリーンアップ・零残存ログ非漏洩）
* [x] Frontend Web 課金導線＆有料機能アンロック（`PlusBottomSheet` の月額/年額 Checkout 接続＆Portal 接続、`isWebBillingAllowed()` による Capacitor ネイティブビルド抑止、日次上限・微調整・結び上限の 3 タイミング導線、幕テクスチャ 4 種＆オフライン Web Audio 環境音 3 種）
* [x] Frontend Workbox PWA・Web Share Target 完成（`vite-plugin-pwa` `injectManifest` 構成、`manifest.webmanifest` `lang: "ja"` / 192・512・maskable アイコン / `share_target`、`src/sw.ts` `/share-target` `POST` → `303` リダイレクト＆`/filter?shared=1` 読込時 `cache.delete()` 零残存破棄、オフライン App Shell、iOS `viewport-fit=cover` ＆ `safe-area-inset` 対応、26 単体テスト＋PWA ビルド全件パス）

---

## 7. Week 6（M6）完了項目チェックリスト ＆ 実測監査結果

* [x] **本番ビルド・コンテナ基盤（`apps/api`）**：`Cargo.toml` に `[profile.release]`（`opt-level = "z"`, `lto = "thin"`, `codegen-units = 1`, `strip = true`, `panic = "abort"`）を追加し、`cargo build --release --locked --bin tobari-api` で **8.9 MB** のバイナリを生成（動的リンクは `libgcc_s.so.1` / `libm.so.6` / `libc.so.6` のみ）。マルチステージ `apps/api/Dockerfile`（`cargo-chef` ＋ `gcr.io/distroless/cc-debian12:nonroot`）と `.dockerignore` を整備。
* [x] **自動デプロイ・定期クリーンアップ基盤**：`.github/workflows/deploy.yml`（`verify` → Cloud Run `asia-northeast1`, `min-instances: 0`, `timeout: 60s`, `GEMINI_PAID_TIER=true`, `/healthz` スモーク検証 → Cloudflare Pages 自動展開、未設定時は push 時に安全スキップ）、`infra/setup-cloud-scheduler.sh`（Secret Manager 秘密鍵生成＆毎日 00:15 JST `/internal/cleanup` Cloud Scheduler ジョブ作成）、`infra/README.md` を構築・構文検証済み。
* [x] **零残存・セキュリティ監査（Backend & Frontend）**：
  * `apps/api/src/telemetry.rs` で全 API レスポンスへ `x-content-type-options: nosniff`・`referrer-policy: no-referrer`・`x-frame-options: DENY`・`cache-control: no-store`（SSE 時は `no-cache, no-transform` を維持）を付与。
  * `apps/api/tests/zero_retention_audit_tests.rs`（4 テスト）を追加し、Rust 全 **48 テスト**（単体 17 ＋ 結合 31）・`cargo fmt --check`・`cargo clippy --all-targets -- -D warnings` が全件通過。
  * `apps/web/public/_headers`（CSP・HSTS・`X-Frame-Options`・`/sw.js` `no-store`・`/share/*` `X-Robots-Tag: noindex, nofollow`）および `apps/web/public/robots.txt` を追加し、`apps/web/tests/releaseAudit.test.ts`（`URL.revokeObjectURL` 即時破棄・法務環境変数解決・ヘッダ検証）を含む Web 全 **29 単体テスト**が通過。
* [x] **フロントエンド性能最適化 ＆ Lighthouse 実測（モバイル 4G スロットリング）**：
  * `framer-motion` を初期チャンクから分離（`OnboardingExperience` / `Toast` / `LegalLayout` の CSS 化、各タブ・法務ページ・認証／課金モーダル／お暇オーバーレイの `React.lazy` 遅延読込）、Google Fonts 非ブロッキング読込（`media="print"` → 起動後 `all` 切替）、`vite build` 初期 JS チャンクを **542 KB → 278.88 KB（gzip 86.60 KB）** へ削減。
  * Headless Chromium による実測 Lighthouse スコア（4G モバイル相当）：
    * `/`（導入・ホーム）：Performance **100** / Accessibility **100** / Best Practices **100** / SEO **100**、**FCP 755 ms**（目標 1.2s 以内）、LCP **755 ms**、TBT **0 ms**、CLS **0.0015**、SI **904 ms**
    * `/legal/terms`（法務ページ）：Performance **100** / Accessibility **100** / Best Practices **100** / SEO **100**、**FCP 752 ms**、LCP **752 ms**、TBT **0 ms**、CLS **0**、SI **1108 ms**
* [x] **リリースバイナリ SSE ＆ Paid Tier 検証**：
  * `apps/api/target/release/tobari-api` を `APP_ENV=production`・`GEMINI_PAID_TIER=true`・`GEMINI_VERIFY_MODELS_ON_STARTUP=true` で起動し、実 Gemini API（`/v1beta/models/gemini-3.5-flash-lite`・`gemini-4-hydrogen`）の起動時モデル検証成功（`startup_gemini_verify_succeeded`）および `/healthz` HTTP 200 を確認。
  * ローカル上流モックを用いたリリースバイナリのエンドツーエンド SSE 計測では、ウォーム時 `event: filter_result` 到着までテキスト **3 ms**・PNG 画像アップロード＋メモリ内 JPEG 再エンコード **47 ms**、`TMPDIR` 生成ファイル数 **0**、JSON ログ内カナリア文字列／秘密値漏洩 **0** を確認。
  * ※ 実 Gemini API `gemini-3.5-flash-lite:generateContent` 呼び出しは Google AI Studio 側のプリペイドクレジット枯渇により **HTTP 402 `RESOURCE_EXHAUSTED`** が返却されたため、クレジット補充後にウォーム時実上流 1.5 秒以内テストを最終再計測する（未解決事項 #1）。
* [x] **法務ページ公開設定対応**：`apps/web/src/pages/legal/legalData.ts` へ `VITE_LEGAL_*` 環境変数オーバーライドと未設定検出ヘルパー（`getMissingLegalMetaKeys`）を追加。実値投入は公開作業時に環境変数または直接編集で確定する。

---

## 7.5 Week 6.5（M6.5）完了項目チェックリスト ＆ 実測結果

* [x] **① 降りる帳のデザイン刷新（ビジュアル・所作演出・導入第 3 幕との統一）**：
  * `apps/web/src/styles/tokens.css`・`index.css`・`lib/contrast.ts` へ幕クラフト用トークン（`--tobari-curtain-hem-bg`・`--tobari-curtain-trim`・`--tobari-curtain-pleat`・`--tobari-curtain-glow`・`--tobari-curtain-shadow`・`--tobari-ease-curtain` `cubic-bezier(0.19, 1, 0.22, 1)`）を追加し、`夜の帳`／`昼の帳` 両モードの WCAG AA（4.5:1 以上）を自動テストで検証済み。
  * `WashiTexture.tsx`（和紙の簀の目・楮繊維／絹織り／宵霞／雨硝子の多層 SVG 表現）および `MoonPhaseIcon.tsx`（天球儀風の補助リングと精緻な月相形状）を刷新。
  * 共通コンポーネント `CurtainVeilSurface.tsx`（`framer-motion` 非依存で初期バンドル肥大化を回避）を新設し、`TobariCurtainController.tsx` の常設軒先バー（モバイル・デスクトップ共通の引き手、ドラッグ閾値ライブヒント、背景減光スクリム、重り裾縁と落ち影、静養の間レイアウト）と `OnboardingExperience.tsx` 第 2・第 3 幕の幕表現を統一。
* [x] **② 利用導線・分かりやすさ改善（初見〜各タブ）**：
  * `BottomNav.tsx` に 3 タブの平易な補助ラベル（`要約・返信案` / `静養・お暇` / `共有・設定`）を追加。
  * `OnboardingExperience.tsx` 第 2 幕に 3 機能の要約カードを、第 3 幕完了時に `ホーム（帳）へ進む` と `さっそく連絡を「濾過」してみる` のクイックスタート導線を追加。
  * `CurtainTab.tsx` 最上部に開閉・再表示可能な初回ガイド（`はじめての方へ — いまの気分に合わせて選べます`）を配置し、`濾過` ショートカットの優先配置・静養時間の統合・月相＆ひとことメモの意味補足を整理。
  * `FilterInputSection.tsx` / `FilterTab.tsx` / `lib/filterData.ts` / `stores/filterStore.ts` に STEP 1→2→3 ガイド、空状態の 2 段階プレビュー、外部送信・回数消費なしの **1 タップサンプル 3 シナリオ**（`上司の急ぎ催促` / `友人の誘いを断る` / `取引先の日程調整`）を実装。
  * `OitomaTimerPanel.tsx`（`お暇` の意味と 3 ステップ案内）および `MusubiTab.tsx`（`「結び」とは？` 3 ステップ図解・テーマ／再再生の補足）を改善。
* [x] **M6.5 検証結果（品質・アクセシビリティ・性能）**：
  * `pnpm check` 全通過：`check:api-types`・`tsc -b`・`eslint .`・Web 単体 **32 テスト**（`tests/contrast.test.ts`・`tests/curtainData.test.ts`・`tests/filterData.test.ts` のサンプル／`URL.revokeObjectURL` 零残存検証含む）・PWA ビルド（初期 JS `295.00 kB` / gzip `91.53 kB`、`framer-motion` 遅延分離維持）。
  * Headless Chromium（モバイル `390×844`）による明暗両モード実描画確認および `axe-core` 全タブ監査（`curtain_dark` / `filter_sample_dark` / `musubi_dark` / `curtain_light`）で違反 **0 件**（閉じた幕への `inert` 付与・`<header>` ランドマーク・ライトモード副テキスト不透明度解消）。
  * Headless Chromium 4G モバイル Lighthouse 再計測（`apps/web/src/main.tsx` の初回描画後フォント適用最適化含む）：
    * `/`（導入・ホーム）：Performance **100** / Accessibility **100** / Best Practices **100** / SEO **100**、**FCP 754 ms**、LCP **754 ms**、TBT **0 ms**、CLS **0.0015**
    * `/filter`（濾過）：Performance **100** / Accessibility **100** / Best Practices **100** / SEO **100**、**FCP 753 ms**、LCP **753 ms**、TBT **0 ms**、CLS **0.0015**

### Phase 1 Go / No-Go チェックリスト（ロードマップ第 6 節）

| 判定項目 | 状態 | 根拠・補足 |
|---|---|---|
| ゲスト初回起動から登録なしで「3幕演出 → 帳を下ろす → AI 濾過 → コピー」が完結する | **コード＆結合確認済み**（実機タッチ確認は Open Item #5） | Week 3/4/5 UI・SSE 結合、Week 6 8.9MB リリースバイナリ E2E 確認済み |
| サーバー `/tmp` 非書込・ログ無記録・Gemini Paid Tier 強制・`URL.revokeObjectURL` ＆ `cache.delete()` が検証済み | **完了** | `zero_retention_audit_tests.rs`、リリースバイナリ実行監査、`releaseAudit.test.ts`・`shareTarget.test.ts` 全件パス |
| Stripe Checkout / Portal / Webhook 冪等性、およびフェアユース（日 50 / 月 500 合算）サイレント切替がテスト済み | **ロジック検証済み**（Stripe 本番／実決済疎通は Open Item #4） | `billing_and_cleanup_tests.rs` 全 5 テスト合格 |
| Lighthouse Performance 95+、FCP 1.2 秒以内（4G 相当）、ウォーム SSE 第 1 段階 1.5 秒以内 | **Lighthouse 達成 / 実上流 SSE はクレジット補充待ち** | Lighthouse 100 / FCP 755ms 達成。リリース API 内パイプライン 3〜47ms。実 Gemini 推論は HTTP 402（クレジット補充後に再計測） |
| 利用規約・プライバシーポリシー・特商法表記・アカウント削除導線が公開されている | **ページ実装・監査完了（公開前実値入力待ち）** | `/legal/*` 4 ページ実装済み、`legalData.ts` 環境変数対応済み（Open Item #2） |
| 降りる帳のデザイン品質と利用導線の分かりやすさ（M6.5） | **実装・実ブラウザ明暗／Lighthouse 検証完了**（ユーザー最終確認は公開前チェック） | `CurtainVeilSurface` 刷新、初回〜各タブ導線＆1タップサンプル実装、明暗 `axe-core` 違反 0、Lighthouse 100 / FCP 754 ms |

---

## 8. 外部手続き・インフラ構築状況（ロードマップ 2.2 節）

| 項目 | 状態 | 構築済みリソース / メモ |
|---|---|---|
| **Google Cloud ＆ Gemini API Paid Tier** | **要クレジット補充** | `tobari-dev-misty`（dev）／ `tobari-prod-misty`（prod）を作成し請求紐付け済み。`run` / `artifactregistry` / `generativelanguage` / `secretmanager` / `apikeys` / `iamcredentials` API 有効化、`asia-northeast1/tobari` Artifact Registry 作成済み。Paid Tier キーで `/v1beta/models` 疎通・起動時検証は成功したが、`:generateContent` 実行時に **HTTP 402 `RESOURCE_EXHAUSTED`（AI Studio プリペイドクレジット残高不足）** を確認。Secret Manager へ `GEMINI_API_KEY`・`TURSO_DATABASE_URL`・`TURSO_AUTH_TOKEN` 格納済み。 |
| **Turso (libSQL / Tokyo `aws-ap-northeast-1`)** | **完了** | `default` グループに `tobari-dev` / `tobari-prod` を作成し、`001_initial_schema.sql` を適用・全 9 テーブル＆冪等性確認済み。 |
| **法務ページ作成** | **実装完了・公開前入力待ち** | 利用規約・プライバシーポリシー・特商法表記・アカウント削除案内を実装済み（`VITE_LEGAL_*` 経由での公開時入力にも対応）。 |
| **独自ドメイン ＆ Cloudflare Pages** | **公開待ち** | `.github/workflows/deploy.yml`・`public/_headers`・`public/_redirects`・`public/robots.txt` は準備完了。ドメイン取得・Pages プロジェクト作成・GitHub Variables/Secrets 設定後に展開。 |
| **Magic Link メール配信基盤（推奨: Resend）** | **保留** | 送信ドメイン確定後にアカウント設定・SPF / DKIM / DMARC 認証を実施予定。 |
| **Stripe 本番アカウント審査 ＆ 商品登録** | **未着手** | 手動の本人確認・口座登録後、月額 580 円・年額 4,800 円の商品／価格と Webhook を設定。 |
| **Apple Developer Program** | **未着手** | 手動登録・本人確認（年額 12,980 円 / \$99）。 |
| **Google Play Console** | **未着手** | 手動登録（初回 \$25 買い切り）。個人アカウント要件（テスター 12 名以上・14 日間連続クローズドテスト）のため Week 8 末〜Week 9 初頭までに配信開始が必要。 |

---

## 9. 公開前・既知の未解決事項（Open Items）

1. **AI Studio プリペイドクレジット補充 ＆ 実上流 SSE 1.5 秒計測**：Google AI Studio (`https://ai.studio/projects`) で対象プロジェクトのプリペイドクレジットを補充し、Paid Tier 実 API への `:generateContent` 疎通とウォーム SSE 第 1 段階 1.5 秒以内の最終実測を完了する（現在 HTTP 402 `RESOURCE_EXHAUSTED`）。
2. **特商法・問い合わせ先プレースホルダー入力**：公開前に GitHub Actions Variables (`VITE_LEGAL_*`) または `apps/web/src/pages/legal/legalData.ts` へ `operatorName`, `representativeName`, `address`, `phone`, `contactEmail` の実値を設定する。
3. **本番 Secret Manager ＆ Cloud Scheduler 投入**：`infra/setup-cloud-scheduler.sh` を実行し、`JWT_SECRET`・`IP_HASH_SECRET`・`CLEANUP_BEARER_TOKEN` および毎日 00:15 JST の定期クリーンアップジョブを作成、あわせて GitHub Secrets（WIF / Cloudflare API トークン）を設定して初回の本番デプロイを実施する。
4. **Stripe 本番／テストアカウント設定**：Stripe 本人確認・月額 580 円／年額 4,800 円の商品／価格 ID 作成・Webhook エンドポイント登録を完了させ実決済を通す。
5. **実機端末でのタッチ・PWA・ブラウザ疎通確認**：iOS Safari / Android Chrome 実機で、導入スワイプ、クリップボード貼り付け、「お暇タイマー」「結び」「Magic Link」、Android 共有シート（`/share-target` 2 タップ起動・Cache Storage 残存ゼロ）、iOS スタンドアロン PWA 安全領域、機内モードオフライン動作を確認する。
6. **外部 OAuth / メール配信の本番設定**：独自ドメイン確定後に `RESEND_API_KEY`・`APPLE_CLIENT_IDS` / `APPLE_TEAM_ID` / `APPLE_KEY_ID` / `APPLE_PRIVATE_KEY_PEM`・`GOOGLE_CLIENT_IDS` を設定し実プロバイダで疎通確認する。

---

## 10. 次のアクション

* [x] **M6.5（UX・ビジュアル磨き込み）**：① 降りる帳のデザイン刷新（和紙・布の質感・光影・縁・所作演出・静養画面レイアウト／導入第 3 幕との統一）、② 初見ユーザー向けに各機能（`濾過` / `帳` / `結び` / `お暇タイマー`）の目的・使い方・最初の一歩が直感的に分かる導線＆ガイド UI 改善
* [ ] **Phase 1 一般公開作業（外部手続き）**：AI Studio クレジット補充＆実上流 SSE 再計測、ドメイン・Cloudflare Pages・GitHub Actions Variables/Secrets 設定、`infra/setup-cloud-scheduler.sh` 実行、特商法実値設定、Stripe／OAuth 設定、実機 PWA 確認
* [ ] **Week 7（M7）着手**：Capacitor 基盤（`ios/`, `android/`）、`@capacitor/haptics`、`@capacitor/local-notifications`、Sign in with Apple（4.8 同等配置・`authorization_code` 連携）＋ Google Sign-In ネイティブ認証の実装
