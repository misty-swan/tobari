# Production Deployment & Infrastructure Guide — 帳 - tobari

## 1. アーキテクチャ概要

- **Backend (`apps/api`)**: Google Cloud Run (`asia-northeast1`, `min-instances: 0`, `timeout: 60s`, `memory: 512Mi`, `gcr.io/distroless/cc-debian12:nonroot`)
- **Frontend (`apps/web`)**: Cloudflare Pages（静的アセット + Workbox Service Worker + `_headers` / `_redirects` / `robots.txt`）
- **Database**: Turso (libSQL / Tokyo `aws-ap-northeast-1`)
- **定期クリーンアップ**: Google Cloud Scheduler（毎日 00:15 JST / `15 15 * * *` UTC に `POST /internal/cleanup` を実行）

---

## 2. GitHub Actions Variables / Secrets 設定

`.github/workflows/deploy.yml` を有効化するため、リポジトリの **Settings → Secrets and variables → Actions** に以下を設定します。

### Secrets
| 名前 | 用途 |
|---|---|
| `GCP_WORKLOAD_IDENTITY_PROVIDER` | Google Cloud Workload Identity Provider リソース名 |
| `GCP_SERVICE_ACCOUNT` | Cloud Run / Artifact Registry デプロイ用サービスアカウント |
| `CLOUDFLARE_API_TOKEN` | Cloudflare Pages デプロイ用 API トークン |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare アカウント ID |

### Variables
| 名前 | 例 / 説明 |
|---|---|
| `GCP_PROJECT_ID` | `tobari-prod-misty`（未設定時は `deploy-api` が push で自動スキップ） |
| `GCP_REGION` | `asia-northeast1`（省略可） |
| `GAR_REPOSITORY` | `tobari`（省略可） |
| `CLOUD_RUN_SERVICE` | `tobari-api`（省略可） |
| `APP_ENV` | `production` |
| `APP_PUBLIC_URL` | `https://tobari.app` |
| `CORS_ALLOWED_ORIGINS` | `https://tobari.app` |
| `CLOUDFLARE_PAGES_PROJECT` | `tobari-web`（未設定時は `deploy-web` が自動スキップ） |
| `VITE_API_BASE_URL` | `https://api.tobari.app` |
| `VITE_WEB_BILLING_ENABLED` | 無料先行公開時は未設定または `false`、Stripe 本番開通時に `true` |
| `VITE_APPLE_CLIENT_ID` | Web 用 Apple Services ID（設定時） |
| `VITE_GOOGLE_CLIENT_ID` | Web 用 Google OAuth Client ID（設定時） |
| `VITE_LEGAL_EFFECTIVE_DATE` | `2026年11月25日` |
| `VITE_LEGAL_OPERATOR_NAME` | 特定商取引法表記の運営者名 |
| `VITE_LEGAL_REPRESENTATIVE_NAME` | 特定商取引法表記の運営統括責任者名 |
| `VITE_LEGAL_ADDRESS` | 所在地表記 |
| `VITE_LEGAL_PHONE` | 電話番号表記 |
| `VITE_LEGAL_CONTACT_EMAIL` | お問い合わせ窓口メールアドレス |
| `STRIPE_PRICE_ID_MONTHLY` / `STRIPE_PRICE_ID_YEARLY` | Stripe 価格 ID（課金有効化時） |
| `APPLE_CLIENT_IDS` / `APPLE_TEAM_ID` / `APPLE_KEY_ID` / `GOOGLE_CLIENT_IDS` / `MAGIC_LINK_FROM_EMAIL` | 本番認証用変数（設定時） |

---

## 3. 初回セットアップ手順（Secret Manager & Cloud Scheduler）

1. Google AI Studio で **Paid Tier** 請求・プリペイドクレジットが有効であることを確認する。
2. 必須シークレットのうち暗号鍵・クリーンアップトークンおよび毎日 00:15 JST クリーンアップジョブを投入する：

```bash
chmod +x infra/setup-cloud-scheduler.sh
GCP_PROJECT_ID=tobari-prod-misty \
CLOUD_RUN_URL=https://api.tobari.app \
  ./infra/setup-cloud-scheduler.sh
```

3. 外部連携用シークレット（課金・メール・Apple Revoke 有効化時）を Secret Manager へ登録する：
   - `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`
   - `RESEND_API_KEY`
   - `TOKEN_ENCRYPTION_KEY`（任意・32 バイト以上）, `APPLE_PRIVATE_KEY_PEM`
4. GitHub Actions から `Deploy` ワークフローを実行（または `main` へ push）し、Cloud Run `/healthz` と Cloudflare Pages の応答を確認する。
