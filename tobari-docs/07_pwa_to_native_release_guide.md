# 07. PWA公開 〜 iOS / Google Play ストア展開＆審査対策ガイド

## 1. Phase 1：PWA 完成＆公開チェックリスト

「PWA をプロトタイプではなく、そのまま使える完成品」として世に出すための必須設定。

### 1.1 Manifest & Web Share Target API
`manifest.webmanifest` に `share_target` を定義し、Android の共有メニューからスクショを直接『帳』へ渡せるようにする。

```json
{
  "name": "帳 - tobari",
  "short_name": "帳",
  "start_url": "/",
  "display": "standalone",
  "background_color": "#111317",
  "theme_color": "#111317",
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
* Service Worker（Workbox）側で `/share-target` の POST をインターセプトし、画像をクライアントメモリ（または一時 Cache Storage 経由で即破棄）へ渡して `/filter` 画面へリダイレクトする。

### 1.2 iOS Safari（PWA）特有の配慮
* `viewport-fit=cover` と `env(safe-area-inset-top / bottom)` を適用し、ノッチやホームバーと「帳を下ろすスワイプ領域」が干渉しないようにする。
* iOS PWA は Web Share Target 非対応のため、ホーム画面に「クリップボードから貼り付け（1タップ）」「直近のスクショを選ぶ」ボタンを大きく配置して摩擦を最小化する。

---

## 2. Phase 2：Capacitor による iOS / Android ネイティブ化

PWA とフロントエンドコードベースを **95% 以上共有**しつつ、ネイティブならではの体験を Capacitor プラグインで上乗せする。

### 2.1 導入する主要ネイティブ拡張
| 機能 | プラグイン / 実装方式 | 役割（ユーザー価値 ＆ 審査対策） |
|---|---|---|
| **触覚フィードバック** | `@capacitor/haptics` | 「帳を下ろす」瞬間の静かで上質な振動演出 |
| **ローカル通知** | `@capacitor/local-notifications` | 「お暇タイマー」の確実なバックグラウンド通知発火 |
| **OS 共有拡張（重要）** | iOS Share Extension / Android Intent (`capacitor-share-target` 等) | LINE や Slack のスクショ画面から直接『帳』へ画像を送り、最短2タップで濾過を起動 |
| **ホーム画面ウィジェット** | Swift (WidgetKit) / Kotlin (Jetpack Glance) | 親しい相手の「ただいま帳を下ろしています」状態をアプリを開かずに確認 |
| **アプリ内課金** | `@revenuecat/purchases-capacitor` | StoreKit 2 / Google Play Billing を統一管理し、Web の Stripe 課金とも `users.id` で同期 |

---

## 3. App Store / Google Play 審査リジェクト回避チェックリスト

PWA ベースのアプリがストア審査で最も引っかかりやすい項目を、設計段階から潰しておく。

1. **Apple ガイドライン 4.2（Minimum Functionality / 単なる Web ラッパー判定の回避）**
   * **対策**：上記4つのネイティブ固有機能（**Share Extension / Haptics / Local Notifications / WidgetKit**）を必ず初回提出ビルドに含める。また、ネットワーク切断時にも「帳を下ろす」「お暇タイマー」がエラー画面にならず美しく動作するオフライン設計を担保する。
2. **Apple ガイドライン 3.1.1（アプリ内課金ルール）**
   * **対策**：iOS / Android ネイティブアプリ内では必ず App Store / Google Play のアプリ内課金（RevenueCat 経由）のみを表示し、外部 Web 決済（Stripe）への誘導リンクをアプリ内に置かない。
3. **Apple ガイドライン 5.1.1(v)（アカウント削除要件）**
   * **対策**：設定画面から 2 ステップで完了する「アカウントの完全削除（`DELETE /v1/auth/me`）」を最初から実装しておく。
4. **AI 生成コンテンツ ＆ プライバシー表記（App Privacy / Data Safety）**
   * **対策**：
     * 初回 AI 濾過実行前に、「選択した画像・テキストは応答生成のため外部 AI（Google Gemini Paid Tier）へ送信され、当社サーバーには一切保存されません」という簡潔な同意モーダルを1度だけ表示する。
     * プライバシーポリシーおよびストアのプライバシーラベルに「ユーザーコンテンツは一時処理のみ（Not Linked to User / Not Stored）」と正確に記載する。

---

## 4. リポジトリ構成 ＆ CI/CD 設計

モノレポ構成で Rust バックエンドと最適化フロントエンドを一元管理し、GitHub Actions で品質を自動担保する。

```text
tobari/
├── docs/                  # 本ドキュメント群
├── apps/
│   ├── web/               # Vite + React 19 + TypeScript + PWA + Capacitor (ios/, android/)
│   └── api/               # Rust (Axum + libsql + reqwest)
├── packages/
│   └── schemas/           # OpenAPI / 共有 JSON Schema（TS型自動生成元）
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
  * `apps/api` → マルチステージ Dockerfile（`cargo-chef` キャッシュ活用、`distroless` イメージで約 20MB 以下の軽量コンテナ）をビルドし、Google Cloud Run (`asia-northeast1`) へ自動ロールアウト。
