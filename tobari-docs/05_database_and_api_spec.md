# 05. データベース設計（Turso）＆ Rust API 仕様書

> 完全な SQL マイグレーションは `schemas/001_initial_schema.sql`、API の詳細定義は `schemas/openapi.yaml`、AI 出力スキーマは `schemas/gemini_*.schema.json` を参照してください。

---

## 1. データベース設計（Turso / libSQL）

『零残存』原則に基づき、DB に保存するのは**「アカウント・課金状態・利用回数制限・ゆるい状態共有」**の4領域のみとする。メッセージ本文、スクショ画像、AI の生成結果はテーブル自体を作らない。

### 1.1 テーブル一覧と役割

| テーブル名 | 主な役割 | 保持データの性質 |
|---|---|---|
| `users` | 認証済みユーザーの基本情報 | 内部 UUID、認証プロバイダ ID、表示名（任意）、プラン種別（`free` / `plus`）、作成・更新日時 |
| `subscriptions` | Stripe / RevenueCat 課金状態 | 外部顧客 ID、ストア種別（`stripe` / `app_store` / `play_store`）、ステータス、有効期限 |
| `usage_quotas` | 日次・月次レートリミット管理 | 主体キー（`user:<id>` または `guest:<device_id>`）、期間キー（`YYYY-MM-DD` / `YYYY-MM`）、実行回数 |
| `guest_ip_buckets` | ゲスト不正連打防止（匿名化済） | 日次ソルト付きハッシュ化 IP、当日カウント（翌日バッチまたは TTL で物理削除） |
| `tobari_statuses` | 「帳を下ろす」静養状態＆ゆるい共有 | ユーザー ID、帳の開閉状態（`open` / `lowered`）、バッテリー水準（1〜5）、一言メッセージ（定型選択式）、復帰予定時刻、公開用ランダムトークン（`share_slug`） |
| `status_followers` | 親しい人との状態共有リンク登録 | 閲覧者ユーザー ID、対象 `tobari_status` ID、ニックネーム（閲覧者側メモ） |

### 1.2 「ゆるい状態共有」のプライバシー配慮
* `tobari_statuses.share_slug` は 128bit 以上の暗号論的ランダム文字列（URL-safe Base64）とし、推測を不可能にする。
* ユーザーはいつでも「共有リンクを再発行（失効）」でき、人間関係が変わった際も静かに接続を切れる。

---

## 2. Rust (Axum) API エンドポイント一覧

ベース URL 例：`https://api.tobari.app/v1`

### 2.1 AI 濾過・返信案生成（コア API）

| Method | Path | 認証 | 概要 |
|---|---|---|---|
| `POST` | `/v1/tobari/filter` | ゲスト可（`X-Tobari-Device-Id` 必須）or Bearer | スクショ画像（Multipart）またはテキストを受け取り、SSE で2段階応答（濾過→返信案）を配信。画像はメモリ上処理後に即破棄。 |
| `POST` | `/v1/tobari/refine` | 有料プラン（Bearer 必須） | 要約テキストと選択済み返信案をもとに、`gemini-4-hydrogen` でトーン微調整（短く・断る・丁寧に等）を行う。 |
| `GET` | `/v1/tobari/quota` | ゲスト可 or Bearer | 現在のプラン、本日の残り濾過回数、ソフト上限状態を返す。 |

### 2.2 帳（静養モード）＆ ゆるい状態共有 API

| Method | Path | 認証 | 概要 |
|---|---|---|---|
| `GET` | `/v1/status/me` | Bearer 必須 | 自身の現在の帳状態・バッテリー・共有リンク情報を取得。 |
| `PUT` | `/v1/status/me` | Bearer 必須 | 帳を下ろす／上げる、バッテリー水準、復帰目安を更新。 |
| `POST` | `/v1/status/me/rotate-link` | Bearer 必須 | 共有リンク（`share_slug`）を再発行し、旧リンクを即時無効化。 |
| `GET` | `/v1/status/public/{share_slug}` | 不要（リンク保持者のみ） | 親しい相手の静養状態を閲覧（PWA 共有ページ＆ネイティブウィジェット用）。 |

### 2.3 認証・アカウント・課金 API

| Method | Path | 認証 | 概要 |
|---|---|---|---|
| `POST` | `/v1/auth/session` | 不要 | Passkey / Apple / Google / Magic Link トークンを検証し、セッション JWT を発行（ゲスト時の利用履歴引き継ぎは不要、即切替）。 |
| `DELETE` | `/v1/auth/me` | Bearer 必須 | アカウントと全関連レコードを即時物理削除（App Store 審査必須要件）。 |
| `POST` | `/v1/billing/checkout` | Bearer 必須 | PWA（Web）ユーザー向け Stripe Checkout セッション生成。 |
| `POST` | `/v1/webhooks/stripe` | 署名検証 | Stripe サブスクリプション状態同期。 |
| `POST` | `/v1/webhooks/revenuecat` | Bearer 検証 | iOS / Android（App Store / Play Store）課金状態同期。 |
| `GET` | `/healthz` | 不要 | Cloud Run ヘルスチェック（Turso 接続確認含む）。 |

---

## 3. SSE（Server-Sent Events）イベント仕様（`POST /v1/tobari/filter`）

クライアントは `fetch` でレスポンスストリームを読み取り、以下のイベント順に UI を更新する。

1. `event: meta`
   ```json
   {"request_id": "req_01J...", "tier": "plus", "remaining_today": null}
   ```
2. `event: filter_result`（第1段階：`gemini-3.5-flash-lite` 完了直後に即送信）
   ```json
   {
     "urgency": "low",
     "urgency_label": "急ぎではない",
     "summary": "来週の食事会の日程候補を金曜までに教えてほしいという連絡です。",
     "detected_relationship": "friend",
     "comfort_note": "今すぐ答えを出さなくても大丈夫です。ひと息ついてからで構いません。"
   }
   ```
3. `event: reply_result`（第2段階：無料は即時、有料は `gemini-4-hydrogen` 完了後に送信）
   ```json
   {
     "model_tier": "hydrogen",
     "fallback": false,
     "replies": [
       {"style": "polite", "label": "丁寧", "text": "ご連絡ありがとうございます。予定を確認して、木曜の夜までにお返事しますね。", "note": "期限を先に伝えることで安心感を与えます"},
       {"style": "soft", "label": "やわらかめ", "text": "連絡ありがとう！ちょっと予定確認してから、明日か明後日にまた返事するね。", "note": "温度感を保ちつつ即答を避けられます"},
       {"style": "hold", "label": "まずは保留", "text": "メッセージ確認しました！少しバタバタしているので、落ち着いたら改めて連絡しますね。", "note": "既読スルーを防ぎ、自分の時間を確保します"}
     ]
   }
   ```
4. `event: done`
   ```json
   {"status": "ok", "zero_retention_verified": true}
   ```
5. `event: error`（異常時）
   ```json
   {"code": "QUOTA_EXCEEDED", "message": "本日の無料濾過回数（3回）に達しました。"}
   ```

---

## 4. レートリミット ＆ フェアユース制御仕様

| 対象 | 制限ルール | 超過時の挙動 |
|---|---|---|
| **ゲスト / 無料プラン** | 1日 **3回** まで（`X-Tobari-Device-Id` 単位）<br>＋ 同一ハッシュ化 IP から 1日 15回（家族・カフェ Wi-Fi 誤検知防止のため緩め） | `HTTP 429` (`QUOTA_EXCEEDED`) を返し、静かに有料プラン（帳・極）または翌日のリセットを案内 |
| **有料プラン（通常）** | 基本無制限（`gemini-4-hydrogen` 利用） | — |
| **有料プラン（フェアユース）** | 1日 **50回** または 月 **500回** を超過した場合 | エラーで止めず、裏側で自動的に **`gemini-3.5-flash-lite`** へサイレント切替してサービス継続（原価爆発を完全遮断） |
| **短時間バースト防止** | 全ユーザー共通：1分間あたり 10リクエスト上限 | `HTTP 429` (`RATE_LIMITED`) |
