# 08. 実装ロードマップ（WBS ＆ マイルストーン）— 帳 - tobari

本書は、`01`〜`07` の仕様書および `schemas/` 配下の機械可読スキーマ（`001_initial_schema.sql`・`openapi.yaml`・`gemini_*.schema.json`）を実際のプロダクトへ落とし込むための、**週次タスク分解（WBS）・依存関係・外部手続きリードタイム・Go / No-Go 検証ゲート**を定義する。

---

## 1. 全体タイムライン（マイルストーン一覧）

| フェーズ | マイルストーン | 期間目安 | 主な到達目標 | 主な参照ドキュメント |
|---|---|---|---|---|
| **Phase 1**<br>PWA 完成＆公開 | **M1**: 基盤・DB・CI/CD | Week 1 | モノレポ、OpenAPI 型生成、Turso 初期スキーマ、Cloud Run / Pages 骨格 | `03`, `05`, `07` |
| | **M2**: コア AI ＆ クォータ | Week 2 | Gemini ハイブリッド通信、2段階 SSE、フォールバック、日次／バースト制御 | `03`, `04`, `05` |
| | **M3**: UX コア ＆ 濾過画面 | Week 3 | 導入3幕演出、帳スワイプ UI、濾過 2段階表示、明暗 WCAG AA、同意モーダル | `01`, `02` |
| | **M4**: 認証・共有・お暇タイマー | Week 4 | 認証＆削除（`/auth/revoke`）、状態共有「結び」、静かな絶縁、お暇タイマー | `01`, `02`, `05`, `07` |
| | **M5**: Stripe 課金 ＆ PWA 完成 | Week 5 | Web 決済、フェアユース切替、Workbox オフライン、Web Share Target | `05`, `06`, `07` |
| | **M6**: 監査・最適化・**PWA 公開** | Week 6 | 零残存セキュリティ監査、Lighthouse 95+ 達成、本番デプロイ＆一般公開 | `01`, `03`, `07` |
| | **M6.5**: UX・ビジュアル磨き込み（公開前改善） | Week 6.5 | 降りる帳のデザイン刷新（質感・光影・所作演出）、初回〜各タブの使い方導線・分かりやすさ改善 | `01`, `02` |
| **Phase 2**<br>ネイティブ化＆<br>ストア公開 | **M7**: Capacitor ＆ ネイティブ基盤 | Week 7 | iOS/Android 化、Haptics、ローカル通知、Apple / Google ネイティブ認証 | `02`, `07` |
| | **M8**: 共有拡張 ＆ ウィジェット | Week 8 | Share Extension / Intent、WidgetKit / Glance、Play クローズドテスト開始 | `01`, `03`, `07` |
| | **M9**: RevenueCat ＆ 審査対策完了 | Week 9 | アプリ内課金統合、Web 契約同期、Apple/Google ガイドライン全項目実機検証 | `05`, `06`, `07` |
| | **M10**: テスト完了・**ストア公開** | Week 10 | TestFlight / 14日間テスト完了、App Store / Google Play 審査通過＆公開 | `07` |
| **Phase 3**<br>成長・次期展開 | **M11+**: 事業成長 ＆ 拡張検証 | Week 11〜 | 損益分岐点突破、MRR 目標達成、ローカル文体プロフィール、英語版検証 | `01`, `06` |

---

## 2. クリティカルパス ＆ 外部手続きリードタイム

### 2.1 スキーマ駆動の並列開発フロー（依存関係）
`tobari-docs/schemas/` を **Single Source of Truth（唯一の正）** とし、Week 1 で型・DB スキーマを確定させることで、Week 2 以降はバックエンド（`apps/api`）とフロントエンド（`apps/web`）をブロックせずに並行開発する。

```text
[tobari-docs/schemas/] (001_initial_schema.sql / openapi.yaml / gemini_*.schema.json)
        │
        ├──▶ [Week 1: M1] モノレポ初期化 + OpenAPI→TS型生成 + Turso 適用 + CI 構築
        │         │
        │         ├──▶ [Week 2: M2] Rust: LlmProvider / SSE 2段階 / クォータ制御
        │         │         │
        │         │         └──▶ [Week 4: M4] 認証・削除・状態共有 API ──▶ [Week 5: M5] Stripe & フェアユース
        │         │                                                                   │
        │         └──▶ [Week 3: M3] Web: 3幕演出・帳スワイプ・濾過 SSE UI ────────────────┴──▶ [Week 6: M6] 監査・デプロイ基盤
        │                                                                                           │
        │                                                                                           ▼
        │                                                                            [Week 6.5: M6.5] 帳デザイン刷新・利用導線改善 ──▶ PWA一般公開
        │
        └──▶ [Week 7〜10: Phase 2] Capacitor → Haptics/通知 → Share/Widget → RevenueCat & 審査対策 → ストア公開
```

### 2.2 Week 1 初動で着手必須の外部アカウント ＆ 審査リードタイム
開発完了後に審査・本人確認待ちで足止めされないよう、**Week 1 のうちに以下のアカウント開設・申請を先行着手する**。

| 対象サービス / 手続き | 想定リードタイム | 着手タイミング | 備考・注意点 |
|---|---|---|---|
| **Google Cloud 請求有効化 ＆ Gemini API Paid Tier** | 即日〜1営業日 | Week 1 初日 | 学習利用オプトアウトのため本番環境は必ず Paid Tier キーを使用 |
| **Turso (Tokyo) / Cloudflare Pages / 独自ドメイン** | 即日 | Week 1 | `tobari.app`（例）と `api.tobari.app` の DNS・TLS 設定 |
| **Magic Link 用メール配信基盤**（Resend / Postmark 等） | 1〜3営業日 | Week 1 | SPF / DKIM / DMARC 認証と送信ドメイン審査 |
| **Stripe 本番アカウント審査 ＆ 商品登録** | 3〜7営業日 | Week 1 | 月額 580円・年額 4,800円の商品／価格定義、特定商取引法に基づく表記の用意 |
| **法務ページ作成**（利用規約・プライバシーポリシー・特商法） | — | Week 1〜2 | 『零残存』と Gemini Paid Tier 一時処理、Google Play Web 削除導線を明記 |
| **Apple Developer Program 登録**（年額 12,980円 / $99） | 2〜7営業日 | Week 1〜2 | 本人確認（DUNS 等・個人の場合は本人確認書類）が必要になる場合あり |
| **Google Play Console 登録**（初回 $25 買い切り） | 2〜7営業日 | Week 1〜2 | **個人アカウントの場合、公開前に「テスター 12名以上・14日間連続オプトイン」のクローズドテストが必須**のため、**Week 8 末〜Week 9 初頭**には初回テストビルドを配信開始する |

---

## 3. Phase 1 詳細 WBS（Week 1〜6：PWA フルスペック公開）

### Week 1（M1）：開発基盤・スキーマ・CI/CD 立ち上げ
* **ゴール**：`apps/api` と `apps/web` が CI 上でビルド・テスト可能になり、スキーマから型が生成される状態にする。
* **Backend (`apps/api`)**：
  * Cargo プロジェクト初期化（`axum 0.8`, `tokio`, `tower-http`, `libsql`, `reqwest`, `image`, `serde`, `jsonwebtoken`, `sha2`, `hmac`, `subtle`, `tokio-util`, `zeroize`, `tracing`）。
  * DB 接続プール初期化時に毎回 `PRAGMA foreign_keys = ON;` を実行するラッパーと、`schemas/001_initial_schema.sql` 適用ランナーを実装。
  * `GET /healthz`（Turso 疎通確認含む）、構造化 JSON ログ（リクエストボディ・認証ヘッダ・`share_slug`・メール出力禁止）、CORS 設定（PWA オリジン＋将来の `capacitor://localhost` / `https://localhost` 許可対応）。
* **Frontend (`apps/web`)**：
  * Vite + React 19 + TypeScript + Tailwind CSS v4 + Zustand + Framer Motion 初期化。
  * `tobari-docs/schemas/openapi.yaml` から TypeScript 型を自動生成するスクリプトを整備。
  * `02_ux_wireframe_and_onboarding.md` 定義の明暗カラーパレット（`夜の帳`・`昼の帳`、緊急度高 `#D48484` / `#9E3F3F` 等）とタイポグラフィ（`Shippori Mincho` / `Noto Sans JP`）を CSS トークン化。
* **Infra / CI**：`.github/workflows/ci.yml` に `pnpm check` および `cargo fmt --check`・`cargo clippy -- -D warnings`・`cargo test` を構築。
* **完了条件（検証ゲート）**：インメモリ SQLite での `001_initial_schema.sql` 全 9 テーブル作成・`CHECK`・外部キーテストを含む CI が全項目 green であること。

### Week 2（M2）：Rust コア AI パイプライン ＆ クォータ制御
* **ゴール**：画像／テキスト投入から 2 段階 SSE ストリーミング応答およびクォータ制御までをバックエンド単体で完結させる。
* **Backend (`apps/api`)**：
  * `async trait LlmProvider` と `GeminiFlashLiteClient` / `GeminiHydrogenClient` を実装（`thinkingConfig: { thinkingLevel: "low" }`, `maxOutputTokens: 2560`, 起動時 Paid Tier 検証チェック）。
  * 4 つの Structured Outputs スキーマ（`gemini_filter_response.schema.json`, `gemini_reply_response.schema.json`, `gemini_combined_response.schema.json`, `gemini_refine_response.schema.json`）を組み込み、Rust 側で `urgency_label`（`今すぐ確認`/`今日中でOK`/`急ぎではない`）および固定キー `polite`/`soft`/`hold` の配列化・ラベル付与を決定論的に実行、文字数超過検証を実装。
  * `DefaultBodyLimit::max(10 * 1024 * 1024)` と `tokio::task::spawn_blocking` によるメモリ内画像リサイズ（長辺最大 1280px・JPEG 品質 82%・EXIF 自動破棄）。
  * `POST /v1/tobari/filter`：無料・フェアユース時は `3.5-flash-lite` 1 リクエスト統合、有料・お試し時は `Arc<PreparedInput>` を共有して `tokio::spawn` で Task A / Task B を並列先行起動し、Task A 完了即 `event: filter_result` を push、`tokio::time::timeout(12s)` で Task B 待機→タイムアウト／エラー時は `3.5-flash-lite` 自動フォールバック（`fallback: true`）、クライアント切断時は `CancellationToken` で未完了タスクを即座に `abort()`。`Cache-Control: no-cache, no-transform` / `X-Accel-Buffering: no` / 15 秒 keep-alive を設定。
  * `POST /v1/tobari/refine`（有料またはお試し残数あり、画像非再送・`3.5-flash-lite` フォールバック対応）および `GET /v1/tobari/quota` を実装。
  * レートリミット：JST 0:00 リセット（`usage_quotas`）、ゲスト UUID 1日 3回＋日次ローテーション秘密ソルト付き `HMAC-SHA256` 匿名 IP 1日 15回（`guest_ip_buckets`）、全ユーザー 1分間 10リクエストのバースト制限、**上流 AI 成功時のみクォータ減算**。
* **完了条件（検証ゲート）**：モック Gemini サーバーを用いた Rust 結合テストで、①2段階 SSE 順序、②12 秒タイムアウト時の `fallback: true` 自動切替、③クライアント切断時のタスク中断、④ストリーム前 `429` JSON とストリーム中 `event: error`（クォータ未消費）の分離が全件パスすること。

### Week 3（M3）：フロントエンド体験コア ＆ 濾過 UX 完成
* **ゴール**：アカウント登録不要のゲスト状態で、「導入演出 → 帳を下ろす → AI 濾過 → コピー」までの主体験を完成させる。
* **Frontend (`apps/web`)**：
  * 「『帳』とは…」導入 3 幕演出（縦書き／字間明朝、第3幕スワイプ体験、`prefers-reduced-motion: reduce` 時はクロスフェード簡略化、設定画面からの再再生対応）。
  * 最小 3 タブ構成（`濾過` / `帳` / `結び`）＋全画面上端ハンドルからの「帳を下ろす／上げる」60fps Pointer Events スワイプ幕制御（ローカル完結動作・ゲスト／オフライン対応）。
  * 「濾過」タブ：画像選択・クリップボード 1 タップ貼り付け・テキスト入力、初回実行直前の外部 AI 送信・零残存同意モーダル、`fetch` + `ReadableStream` SSE パーサ、関係性 6 チップ（`上司` `同僚` `取引先` `友人` `家族` `知人`）＋自動判定。
  * 第 1 段階（緊急度バッジ・トゲ抜き要約・一言ねぎらい）の即座表示と第 2 段階（`丁寧`・`やわらかめ`・`まずは保留` 3 カード）の滑らかなフェードイン、調整 5 チップ、ワンタップコピー＋`URL.revokeObjectURL` 即時破棄＋静かな完了トースト。
* **完了条件（検証ゲート）**：iOS Safari / Android Chrome 実機でゲスト初回起動からコピー完了まで登録なしで動作し、明暗両モードのコントラスト比 WCAG AA（4.5:1 以上）を満たすこと。

### Week 4（M4）：認証・アカウント削除・ゆるい状態共有・お暇タイマー
* **ゴール**：アカウント連携・登録お試し特典・状態共有（「結び」）・静かな絶縁・お暇タイマーを実装する。
* **Backend (`apps/api`)**：
  * 認証系：`POST /v1/auth/magic-link`（メール列挙防止のため形式妥当時は常に `202`）、`POST /v1/auth/session`（Apple / Google / Magic Link 検証、初回登録時に `trial_hydrogen_remaining = 3`・`trial_refine_remaining = 3` 付与、Apple `authorization_code` 交換による `apple_refresh_token_enc` 暗号化保存）、`POST /v1/auth/refresh`（トークンローテーション）、`POST /v1/auth/logout`、`DELETE /v1/auth/me`（Sign in with Apple 時は Apple `/auth/revoke` 呼び出し後に全テーブル即時物理削除）。
  * 状態共有系：`GET/PUT /v1/status/me`、`POST /v1/status/me/rotate-link`（単一トランザクションで `share_slug` 更新＋`DELETE FROM status_followers WHERE target_user_id = ?`）、`GET /v1/status/public/{share_slug}`、`GET/POST /v1/status/following`（無料 1名／有料 5名上限チェック）、`DELETE /v1/status/following/{id}`。
* **Frontend (`apps/web`)**：
  * ゲスト時にも設定・零残存ポリシー・アカウント作成へ到達できる「結び」タブ UI、認証画面（Apple / Google / Magic Link）、2 ステップアカウント削除 UI（削除時に OS 定期購読は自動解約されない旨の注記枠含む）。
  * 月相バッテリー（1: 新月〜5: 満月）＆定型一言 5 種選択、共有リンク発行／再発行ボタン、認証不要の公開ステータス閲覧ページ（`/share/:slug`）。
  * 「お暇タイマー」：無料（静かな予定通知）と有料（落ち着いた独自デザインの着信風シミュレーション画面・カスタムラベルローカル保存）の実装、および PWA 前面表示待機仕様の案内表示。
* **完了条件（検証ゲート）**：新規登録→お試し 3 回利用→状態共有リンク発行→別アカウントから「結び」登録→`rotate-link` で既存フォロワー自動失効→`DELETE /v1/auth/me` で全レコード物理削除の一連の E2E フローが通ること。

### Week 5（M5）：Stripe Web 課金・フェアユース・Workbox PWA 完成
* **ゴール**：Web 決済の完動、フェアユース原価防衛、PWA インストール・オフライン・Android 共有シートを完成させる。
* **Backend (`apps/api`)**：
  * `POST /v1/billing/checkout`、`POST /v1/billing/portal`、`POST /v1/webhooks/stripe`（`Stripe-Signature` HMAC 検証、`webhook_events` による冪等性保証、`subscriptions` 全契約状態から `users.plan_tier` を再計算）。
  * 有料プランのフェアユース制御：`filter_count + refine_count` 合算で日次 50回または月次 500回超過時に `filter`（統合モード）および `refine` の双方を裏側で自動的に `gemini-3.5-flash-lite` へサイレント切替。
  * 古い日付の `guest_ip_buckets` / 期限切れ `auth_challenges`・`refresh_tokens` を物理削除する定期クリーンアップエンドポイントまたは Cloud Scheduler ジョブを構築。
* **Frontend (`apps/web`)**：
  * 押し売りしない 3 タイミングの課金導線（登録時お試し・微調整／有料機能タップ時の静かなボトムシート・1日3回到達時案内）、有料機能（環境音・幕テクスチャ・着信風お暇タイマー・結び 5 名）のアンロック制御。
  * `vite-plugin-pwa` (Workbox) 設定：`manifest.webmanifest`（`lang: "ja"`, アイコン 192/512/maskable, `share_target`）、オフライン App Shell、Service Worker での `/share-target` `POST` インターセプト → `Response.redirect('/filter?shared=1', 303)` → 画面読込直後の `cache.delete()` 即時破棄、iOS `viewport-fit=cover` ＆ `safe-area-inset` 調整。
* **完了条件（検証ゲート）**：Stripe テストモードでの加入・更新・解約・重複 Webhook 耐性テスト合格、Android 実機での共有シート 2 タップ起動＆Cache Storage 残存ゼロ確認、オフライン機内モードでの「帳を下ろす」「お暇タイマー（前面）」動作確認。

### Week 6（M6）：品質監査・負荷確認・PWA 本番公開
* **ゴール**：本番インフラへの自動デプロイとセキュリティ・パフォーマンス目標を達成し、Phase 1 PWA を一般公開する。
* **Infra / CI/CD**：
  * `.github/workflows/deploy.yml` 構築：`apps/web` → Cloudflare Pages、`apps/api` → マルチステージ Dockerfile（`cargo-chef` ＋ `distroless` 約 20MB 以下）で Google Cloud Run (`asia-northeast1`, `min-instances: 0`, `timeout: 60s`) へロールアウト。
* **監査 ＆ 計測**：
  * 零残存監査：Cloud Run コンテナ内 `/tmp` 非書込確認、本番ログに画像・本文・JWT・`share_slug`・メールが含まれないことの確認、Gemini Paid Tier 本番キーチェック動作確認。
  * 性能計測：4G 回線相当で Lighthouse Performance 95+・FCP 1.2 秒以内、ウォーム時の SSE 開始〜第 1 段階表示 1.5 秒以内を確認。
  * 法務ページ公開：利用規約・プライバシーポリシー・特商法表記・Web 上のアカウント管理／削除導線の公開。
* **完了条件（検証ゲート）**：第 6 節「Phase 1 Go / No-Go チェックリスト」全項目クリアをもって一般公開。

### Week 6.5（M6.5）：UX・ビジュアル磨き込み（公開前フィードバック反映）
* **ゴール**：実画面確認で挙がった「降りる帳のビジュアル品質」と「使い方の分かりやすさ」の 2 課題を解消し、初見ユーザーが迷わず心地よく使える完成度へ引き上げる。
* **実装タスク**：
  * **① 降りる帳のデザイン刷新（ビジュアル・所作演出）**：
    * 現在の幕 UI（ベタ塗り／チープに見える質感・ハンドル・余白バランス）を見直し、和紙・布の繊細なレイヤー表現、光と影のグラデーション、下端の縁（ふち）やドレープ感、重みのある開閉モーションを再設計する。
    * 帳を下ろした状態（静養画面）のタイポグラフィ・月相アイコン・情報密度・コントラスト（WCAG AA 維持）を整え、「静かに世界を仕切る上質な幕」として成立させる。
    * 導入第 3 幕の体験用カーテンとホーム常設カーテンのデザイン言語を統一する。
  * **② ユーザーが何をどう使うか一目で分かる導線・情報設計の改善**：
    * 初回起動〜導入完了直後のファーストビューで、3 つのコア価値（`濾過`：スクショ／文章を預けて角を落とす、`帳`：休みたい時に幕を下ろす、`結び`：親しい相手に静養中をそっと伝える）と「まず最初にやること」が直感的に伝わる構成・マイクロコピーに整理する。
    * 各タブに目的別の簡潔なガイド・空状態（Empty State）・ワンタップで試せるデモ／サンプル導線（例：サンプル文で AI 濾過の雰囲気を確認できる、または入力ステップ 1→2→3 を明示）、および上端スワイプのアフォーダンス（引く操作の分かりやすい視覚ヒント）を強化する。
    * お暇タイマー・結び・設定項目の配置とラベルを見直し、専門用語や独自語彙（`濾過`・`帳`・`結び`・`お暇`）に短い補助説明を添えて初見でも迷わないようにする。
* **完了条件（検証ゲート）**：
  * 実ブラウザ画面で降りる帳のデザイン（明暗両モード）と、初見フロー（導入 → 帳を下ろす → 濾過 → 結び／お暇タイマー）の分かりやすさがユーザーレビューで OK となること。
  * `pnpm check`（WCAG AA コントラストテスト含む）および Lighthouse 4G モバイル Performance 95+ / Accessibility 95+ / FCP 1.2 秒以内を維持すること。

---

## 4. Phase 2 詳細 WBS（Week 7〜10：Capacitor ネイティブ化＆ストア展開）

### Week 7（M7）：Capacitor 基盤・ネイティブ認証・Haptics・ローカル通知
* **実装タスク**：
  * `apps/web` に Capacitor（`ios/`, `android/`）を統合し、WebView からの API 通信（`capacitor://localhost` / `https://localhost` CORS）と安全領域レイアウトを確認。
  * `@capacitor/haptics`（帳を下ろすしきい値通過時の繊細な触覚）および `@capacitor/local-notifications`（お暇タイマーの確実なバックグラウンド／スリープ時通知）を組み込み。
  * ネイティブ認証（`@capacitor-community/apple-sign-in` 等による Sign in with Apple ＋ Google Sign-In）を実装し、ガイドライン 4.8 に準拠して両ボタンを同等以上の視認性で配置。
* **検証ゲート**：iOS / Android 実機で Haptics・バックグラウンドお暇タイマー・Apple（`authorization_code` 送信含む）/ Google ログインが正常動作すること。

### Week 8（M8）：OS 共有拡張（Share Extension / Intent）＆ ホーム画面ウィジェット
* **実装タスク**：
  * **iOS Share Extension / Android Intent**：他アプリ（LINE / Slack 等）のスクショ画面から共有シート経由で即座に『帳』の濾過画面を起動。iOS Extension の約 120MB メモリ上限に抵触しないよう、Extension 側で巨大画像デコードは行わず App Group 一時領域へ書き出し、メインアプリが読み込んだ直後に物理削除する。
  * **ホーム画面ウィジェット**：Swift（WidgetKit）および Kotlin（Jetpack Glance）で「結び」登録相手（`GET /v1/status/following`）の静養状態・月相バッテリーを表示。
  * **※重要（Google Play リードタイム対策）**：Google Play 個人アカウントの「12名・14日間連続クローズドテスト」要件を満たすため、**Week 8 末〜Week 9 初頭にテスト配信を開始**する。
* **検証ゲート**：LINE / 写真アプリからの共有起動が最短 2 タップで完了し App Group 一時領域に画像が残らないこと、ウィジェットに相手の状態が反映されること。

### Week 9（M9）：RevenueCat 課金統合 ＆ ストア審査対策総点検
* **実装タスク**：
  * `@revenuecat/purchases-capacitor` を統合（StoreKit 2 / Google Play Billing）し、アプリ内での `app_user_id` を `users.id` と紐付け。
  * `POST /v1/webhooks/revenuecat`（定数時間 Bearer 検証、`webhook_events` 冪等性、`subscriptions` 更新および Web Stripe 契約との統合 `users.plan_tier` 再計算）を本番接続。
  * **審査ガイドライン総点検**：
    * **3.1.1 / 3.1.3(b)**：ネイティブアプリビルド内に Stripe Checkout へのリンク・誘導文言が一切表示されないこと（Web で契約済みの権利同期のみ有効）。
    * **4.2**：機内モード時に帳スワイプ・お暇タイマー（ローカル通知）・定型フレーズがエラー画面なく動作すること。
    * **4.8 / 5.1.1(v)**：Sign in with Apple の同等配置、アカウント削除実行時のサーバー側 Apple `/auth/revoke` 呼び出し確認、サブスク非自動解約注記の表示、Google Play Console への Web アカウント削除 URL 登録。
    * **2.3 / 4.0 / 5.2.1**：お暇タイマー着信風 UI が CallKit や標準電話画面を模倣していない独自デザインである確認、および App Review Notes（デモアカウント・お暇タイマー検証手順・非通話リマインダー説明）作成。
* **検証ゲート**：Sandbox 課金（購入・復元・解約・Web 契約同期）およびアカウント削除（Apple `/auth/revoke` 含む）の実機リハーサル完了。

### Week 10（M10）：ベータテスト完了 → ストア提出 ＆ 一般公開
* **実装タスク**：
  * TestFlight および Google Play クローズドテスト（14日間）のフィードバック・クラッシュ修正を反映。
  * App Store Connect / Google Play Console へ提出（Data Safety / App Privacy へ「ユーザーコンテンツ一時処理・非保存」を正確に記載）。
  * 審査指摘が入った場合の迅速な修正・再提出対応。
* **完了条件（検証ゲート）**：第 6 節「Phase 2 Go / No-Go チェックリスト」全項目クリア後、App Store / Google Play で一般公開。

---

## 5. Phase 3 ロードマップ（Week 11〜：成長・運用・次期展開）

### 5.1 事業 KPI 連動の運用マイルストーン（`06` 準拠）
| 到達ライン | ユーザー規模目安 | 収益・原価目安 | インフラ / 運用アクション |
|---|---|---|---|
| **損益分岐点突破** | 有料 **13〜20 名** | 固定費 1,800〜3,300円/月＋無料ユーザー 300〜500 名分の AI 原価を吸収し黒字化 | `min-instances: 0` で固定費最小維持、ユニットエコノミクス実測値（平均トークン数）を確認 |
| **初期目標** | 有料 **100 名**（MAU 2,000・転換率 5%） | 手取り MRR **約 4.5〜5.0 万円** | コールドスタート体感をなくすため Cloud Run `min-instances: 1` への引き上げを検討 |
| **事業化ライン** | 有料 **600 名**（MAU 1.2 万） | 手取り MRR **約 27〜30 万円**（総売上 約 34.8 万円） | RevenueCat 無料枠（MTR $2,500 ≈ 約 38.8 万円）上限に近づくため、超過後の 1% 課金を予算に計上 |

### 5.2 プロダクト機能拡張候補（バックログ）
1. **自分の口癖・文体プロフィール設定**：一人称・語尾・敬語温度感などをクライアント側ローカル保存（`localStorage` / IndexedDB）優先で保持し、第 2 段階プロンプトへ最小限のコンテキストとして注入（零残存原則を維持）。
2. **Passkey 本格導入**：`webauthn-rs` をバックエンドへ追加し、生体認証によるパスワードレス体験を Web/PWA でも強化。
3. **英語版『Tobari - Quiet Boundary』展開検証**：英語圏の文化的ニュアンスに合わせたトーン設計（Direct / Soft / Gentle Hold）のプロンプト・UI 検証。

---

## 6. フェーズ別 Go / No-Go リリース判定チェックリスト

### Phase 1（PWA 一般公開）判定基準
* [ ] ゲスト初回起動から登録なしで「3幕演出 → 帳を下ろす → AI 濾過 → コピー」が完結する
* [ ] サーバー `/tmp` 非書込・ログ無記録・Gemini Paid Tier 強制・`URL.revokeObjectURL` ＆ `cache.delete()` が検証済み
* [ ] Stripe Checkout / Portal / Webhook 冪等性、およびフェアユース（日 50 / 月 500 合算）サイレント切替がテスト済み
* [ ] Lighthouse Performance 95+、FCP 1.2 秒以内（4G 相当）、ウォーム SSE 第 1 段階 1.5 秒以内
* [ ] 利用規約・プライバシーポリシー・特商法表記・アカウント削除導線が公開されている
* [ ] 降りる帳のデザイン刷新および初見ユーザー向けの利用導線・分かりやすさ改善（M6.5）が実画面レビューで合格している

### Phase 2（iOS / Android ストア提出）判定基準
* [ ] ネイティブ固有機能 4 種（Share Extension / Intent・Haptics・Local Notifications・WidgetKit / Glance）＋オフライン動作が実装済み（Apple 4.2）
* [ ] ネイティブビルド内に Web 決済（Stripe）への外部誘導リンクが存在しない（Apple 3.1.1 / 3.1.3(b)）
* [ ] Sign in with Apple が Google Sign-In と同等以上で配置され、削除時に `/auth/revoke` が動作する（Apple 4.8 / 5.1.1(v)）
* [ ] お暇タイマー UI が CallKit・標準電話画面を模倣しておらず、App Review Notes に検証手順を明記済み（Apple 2.3 / 4.0 / 5.2.1）
* [ ] Google Play 用 Web アカウント削除 URL 設定、Data Safety / App Privacy 記載、14日間クローズドテストが完了している
