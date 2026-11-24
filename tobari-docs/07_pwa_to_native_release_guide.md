# 07. PWA公開 〜 iOS / Google Play ストア展開＆審査対策ガイド

## 1. Phase 1：PWA 完成＆公開チェックリスト

「PWA をプロトタイプではなく、そのまま使える完成品」として世に出すための必須設定。

### 1.1 Manifest & Web Share Target API
`manifest.webmanifest` に `icons`（192x192 / 512x512 / maskable）および `share_target` を定義し、Android の共有メニューからスクショを直接『帳』へ渡せるようにする。

```json
{
  "name": "帳 - tobari",
  "short_name": "帳",
  "lang": "ja",
  "start_url": "/",
  "display": "standalone",
  "background_color": "#111317",
  "theme_color": "#111317",
  "icons": [
    { "src": "/icons/icon-192.png", "sizes": "192x192", "type": "image/png" },
    { "src": "/icons/icon-512.png", "sizes": "512x512", "type": "image/png" },
    { "src": "/icons/icon-maskable-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable" }
  ],
  "share_target": {
    "action": "/share-target",
    "method": "POST",
    "enctype": "multipart/form-data",
    "params": {
      "title": "title",
      "text": "text",
      "files": [
        {
          "name": "screenshot",
          "accept": ["image/png", "image/jpeg", "image/webp"]
        }
      ]
    }
  }
}
```
* **Service Worker（Workbox）実装と『零残存』クリーンアップ**：
  * `/share-target` への `POST` を Service Worker でインターセプトし、`formData()` から画像を取得して一時的な Cache Storage へ格納したうえで、**必ず `Response.redirect('/filter?shared=1', 303)`（303 See Other）を返す**（これを行わないとブラウザが POST コンテキストに留まりリロード時に再送信確認が発生する）。
  * リダイレクト先の `/filter` 画面はマウント直後に Cache Storage から画像を読み出し、即座に **`cache.delete()` を実行してブラウザ内の一時コピーも完全に破棄する**。

### 1.2 iOS Safari（PWA）特有の配慮
* `viewport-fit=cover` と `env(safe-area-inset-top / bottom)` を適用し、ノッチやホームバーと「帳を下ろすスワイプ領域」が干渉しないようにする。
* iOS PWA は Web Share Target 非対応のため、ホーム／濾過画面に「クリップボードから貼り付け（1タップ）」「直近のスクショを選ぶ」ボタンを大きく配置して摩擦を最小化する。
* Safari PWA ではバックグラウンド通知の信頼性・スケジュール制限があるため、PWA 版の「お暇タイマー」はアプリ前面表示中の動作であることを画面上で明示し、確実なバックグラウンド起動は Phase 2 ネイティブ版で提供する。

---

## 2. Phase 2：Capacitor による iOS / Android ネイティブ化

PWA とフロントエンドコードベースを **95% 以上共有**しつつ、ネイティブならではの体験を Capacitor プラグインで上乗せする。

### 2.1 導入する主要ネイティブ拡張
| 機能 | プラグイン / 実装方式 | 役割（ユーザー価値 ＆ 審査対策） |
|---|---|---|
| **触覚フィードバック** | `@capacitor/haptics` | 「帳を下ろす」瞬間の静かで上質な振動演出 |
| **ローカル通知** | `@capacitor/local-notifications` | 「お暇タイマー」の確実なバックグラウンド通知発火 |
| **OS 共有拡張（重要）** | iOS Share Extension / Android Intent (`capacitor-share-target` 等) | LINE や Slack のスクショ画面から直接『帳』へ画像を送り、最短2タップで濾過を起動（※iOS Share Extension は約 120MB の厳しいメモリ制限があるため、リサイズせずに App Group 一時領域へ書き出し、メインアプリ読込直後に即物理削除する） |
| **ホーム画面ウィジェット** | Swift (WidgetKit) / Kotlin (Jetpack Glance) | 「結び」に登録した親しい相手の「ただいま帳を下ろしています」状態をアプリを開かずに確認 |
| **ネイティブ認証** | `@capacitor-community/apple-sign-in` 等 | Sign in with Apple / Google Sign-In のネイティブ連携（4.8 対応・`authorization_code` 取得） |
| **アプリ内課金** | `@revenuecat/purchases-capacitor` | StoreKit 2 / Google Play Billing を統一管理し、Web の Stripe 課金とも `users.id` で同期 |

---

## 3. App Store / Google Play 審査リジェクト回避チェックリスト

PWA ベースのアプリがストア審査で最も引っかかりやすい項目を、設計段階から潰しておく。

1. **Apple ガイドライン 4.2（Minimum Functionality / 単なる Web ラッパー判定の回避）**
   * **対策**：ネイティブ固有機能（**Share Extension / Haptics / Local Notifications / WidgetKit**）を必ず初回提出ビルドに含める。また、ネットワーク切断時にも「帳を下ろす」「お暇タイマー」「保存済み定型フレーズ」がエラー画面にならず美しく動作するオフライン設計を担保する。
2. **Apple ガイドライン 3.1.1 ＆ 3.1.3(b)（アプリ内課金とマルチプラットフォーム同期）**
   * **対策**：iOS / Android ネイティブアプリ内では必ず App Store / Google Play のアプリ内課金（RevenueCat 経由）のみを案内・提供し、外部 Web 決済（Stripe）への誘導リンクや文言をアプリ内に置かない。Web で購入済みのユーザーが同じアカウントでログインした場合の権利自動同期（Reader / Multiplatform App）のみ実装する。
3. **Apple ガイドライン 4.8（Login Services）**
   * **対策**：Google Sign-In 等のサードパーティログインを提供するため、**Sign in with Apple を同等以上の視認性・配置で必ず併設する**。
4. **Apple ガイドライン 5.1.1(v) ＆ Google Play アカウント削除要件**
   * **対策**：
     * 設定画面から 2 ステップで完了する「アカウントの完全削除（`DELETE /v1/auth/me`）」を最初から実装する。
     * Sign in with Apple ユーザーが削除を実行した際は、サーバー側で**必ず Apple トークン失効 API（`POST https://appleid.apple.com/auth/revoke`）を呼び出す**。
     * 削除確認モーダル内に「アカウントを削除しても App Store / Google Play の定期購読は自動解約されない」旨を明記し、OS のサブスクリプション管理画面への導線を表示する。
     * Google Play 提出向けに、アプリをインストールせずに Web 上からアカウント削除を依頼／実行できる公開 URL（PWA のアカウント設定ページ等）を用意する。
5. **Apple ガイドライン 2.3 / 4.0 / 5.2.1（お暇タイマー着信風 UI 対策）**
   * **対策**：CallKit の VoIP 目的外使用や iOS 標準電話画面・通知の模倣は審査リジェクト対象となるため厳禁とする。「お暇タイマー」はあくまで**落ち着いた独自デザインのセルフ・リマインダー／シミュレーション画面**として実装し、メタデータや App Review Notes でも「個人の退席支援リマインダー機能であり実通話ではない」旨と検証手順を明記する。
6. **AI 生成コンテンツ ＆ プライバシー表記（App Privacy / Data Safety）**
   * **対策**：
     * 初回 AI 濾過実行前に、「選択した画像・テキストは応答生成のため外部 AI（Google Gemini Paid Tier）へ一時送信され、当社サーバーおよび AI 学習には一切保存されません」という簡潔な同意モーダルを1度だけ表示する。
     * プライバシーポリシーおよびストアのプライバシーラベルに「ユーザーコンテンツは一時処理のみ（Not Linked to User / Not Stored）」と正確に記載する。

---

## 4. リポジトリ構成 ＆ CI/CD 設計

モノレポ構成で Rust バックエンドと最適化フロントエンドを一元管理し、GitHub Actions で品質を自動担保する。

```text
tobari/
├── tobari-docs/           # 本ドキュメント群
│   └── schemas/           # OpenAPI / SQL / Gemini 共有 JSON Schema（TS/Rust型生成元）
├── apps/
│   ├── web/               # Vite + React 19 + TypeScript + PWA + Capacitor (ios/, android/)
│   └── api/               # Rust (Axum + libsql + reqwest)
└── .github/
    └── workflows/
        ├── ci.yml         # pnpm check (lint/typecheck/build) + cargo test / clippy
        └── deploy.yml     # main マージ時に Cloudflare Pages & Cloud Run へ自動デプロイ
```

### CI ワークフロー要件
* **Frontend**：`pnpm install --frozen-lockfile` → `pnpm check`（TypeScript 型チェック・Lint・ビルド検証）
* **Backend**：`cargo fmt --check` → `cargo clippy -- -D warnings` → `cargo test`（インメモリ SQLite でのマイグレーション＆エンドポイント結合テスト）
* **デプロイ**：
  * `apps/web` → Cloudflare Pages 自動デプロイ
  * `apps/api` → マルチステージ Dockerfile（`cargo-chef` キャッシュ活用、`distroless` イメージで約 20MB 以下の軽量コンテナ。TLS 検証は `reqwest` の `rustls-tls` ＋ `webpki-roots` で自己完結または CA 証明書同梱）をビルドし、Google Cloud Run (`asia-northeast1`) へ自動ロールアウト。
