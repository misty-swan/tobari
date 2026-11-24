# 05. データベース設計（Turso）＆ Rust API 仕様書

> 完全な SQL マイグレーションは `schemas/001_initial_schema.sql`、API の詳細定義は `schemas/openapi.yaml`、AI 出力スキーマは `schemas/gemini_*.schema.json` を参照してください。

---

## 1. データベース設計（Turso / libSQL）

『零残存』原則に基づき、DB に保存するのは**「アカウント・認証トークンハッシュ・課金状態・利用回数制限・ゆるい状態共有」**のみとする。メッセージ本文、スクショ画像、AI の生成結果はテーブル自体を作らない。  
（※SQLite/libSQL では `PRAGMA foreign_keys = ON;` が接続単位で適用されるため、Rust のコネクション初期化時に毎回発行する。）

### 1.1 テーブル一覧と役割（計 9 テーブル）

| テーブル名 | 主な役割 | 保持データの性質 |
|---|---|---|
| `users` | 認証済みユーザーの基本情報 | 内部 UUIDv7、認証プロバイダ（`apple`/`google`/`email`/`passkey`）、外部 Subject ID、表示名（任意）、プラン種別（`free`/`plus`）、初回登録お試し残数（`trial_hydrogen_remaining`, `trial_refine_remaining`）、暗号化済み Apple Refresh Token（削除時失効用） |
| `auth_challenges` | Magic Link ワンタイム認証 | メールアドレスの HMAC ハッシュ、トークン SHA-256、有効期限、消費日時（定期削除） |
| `refresh_tokens` | セッション更新・失効管理 | ユーザー ID、不透明トークン SHA-256、有効期限、失効日時（ローテーション対応） |
| `subscriptions` | Stripe / RevenueCat 課金状態 | 外部顧客 ID、`billing_provider`＋`external_subscription_id` 複合一意キー、ステータス、有効期限 |
| `webhook_events` | Webhook 冪等性制御 | `(billing_provider, event_id)` 複合主キー、受信日時（重複リトライによる二重更新を防止） |
| `usage_quotas` | 日次・月次レート＆フェアユース管理 | 主体キー（`user:<uuid>` または `guest:<device_uuid>`）、期間キー（JST `YYYY-MM-DD` / `YYYY-MM`）、`filter_count`・`refine_count` |
| `guest_ip_buckets` | ゲスト不正連打防止（匿名化済） | 日次秘密ソルト付き HMAC-SHA256 ハッシュ化 IP、当日カウント（日次バッチで物理削除） |
| `tobari_statuses` | 「帳を下ろす」静養状態＆ゆるい共有 | ユーザー ID、帳の開閉状態（`open`/`lowered`）、バッテリー水準（1〜5）、定型メッセージコード、復帰予定時刻、公開スラッグ（`share_slug`）、共有可否 |
| `status_followers` | 「結び」登録＆状態共有フォロー | 閲覧者ユーザー ID、対象 `target_user_id`、ニックネーム（閲覧者側メモ） |

### 1.2 「ゆるい状態共有」の定義値とプライバシー配慮
* **バッテリー水準（`battery_level`）**：`1: 新月（休息が必要）` / `2: 三日月（少し疲れ気味）` / `3: 半月（ほどほど）` / `4: 十三夜（落ち着いている）` / `5: 満月（余裕あり）`
* **定型一言コード（`preset_message_code`）**：
  * `resting`: 「ただいま帳を下ろしています」
  * `quiet_night`: 「今夜は静かに過ごしています」
  * `focusing`: 「少し集中しています」
  * `recharging`: 「社会的バッテリー充電中です」
  * `available`: 「帳は上がっています」
* **登録＆共有上限**：無料プランは「結び」登録・受け入れとも **1名まで**、有料プラン（`plus`）は **最大 5名まで**。
* **リンク再発行による静かな絶縁**：`tobari_statuses.share_slug` は 128bit 以上の暗号論的ランダム文字列（URL-safe Base64）。`POST /v1/status/me/rotate-link` 実行時は、単一トランザクション内で `share_slug` を更新すると同時に `DELETE FROM status_followers WHERE target_user_id = ?` を実行し、URL 閲覧者とアプリ／ウィジェット登録済みフォロワーの双方から通知なしで静かに接続を切る。

---

## 2. Rust (Axum) API エンドポイント一覧

ベース URL 例：`https://api.tobari.app`（ヘルスチェックは `/healthz`、業務 API はすべて `/v1/...` 配下）

### 2.1 AI 濾過・返信案生成（コア API）

| Method | Path | 認証 | 概要 |
|---|---|---|---|
| `POST` | `/v1/tobari/filter` | ゲスト可（`X-Tobari-Device-Id` 必須）or Bearer | スクショ画像（Multipart）またはテキストを受け取り、SSE で2段階応答を配信。画像はメモリ上処理後に即破棄。 |
| `POST` | `/v1/tobari/refine` | Bearer 必須（有料 or お試し残数あり無料） | 要約テキストと選択済み返信案をもとにトーン微調整（5種）を行う。 |
| `GET` | `/v1/tobari/quota` | ゲスト可 or Bearer | 現在のプラン、本日の残り濾過回数、お試し残数、フェアユース状態、リセット時刻を返す。 |

### 2.2 帳（静養モード）＆ ゆるい状態共有 API

| Method | Path | 認証 | 概要 |
|---|---|---|---|
| `GET` | `/v1/status/me` | Bearer 必須 | 自身の現在の帳状態・バッテリー・共有リンク・フォロワー件数を取得。 |
| `PUT` | `/v1/status/me` | Bearer 必須 | 帳を下ろす／上げる、バッテリー水準、定型一言、復帰目安、共有可否を更新。 |
| `POST` | `/v1/status/me/rotate-link` | Bearer 必須 | 共有リンク（`share_slug`）を再発行し、旧リンクと既存フォロワーを即時無効化。 |
| `GET` | `/v1/status/public/{share_slug}` | 不要（リンク保持者のみ） | 親しい相手の静養状態を閲覧（PWA 単発共有ページ用）。 |
| `GET` | `/v1/status/following` | Bearer 必須 | 「結び」に登録している相手の一覧と静養状態を取得（アプリ＆ウィジェット用）。 |
| `POST` | `/v1/status/following` | Bearer 必須 | `share_slug` とニックネームを指定して親しい相手を「結び」へ登録（無料1名／有料5名上限）。 |
| `DELETE` | `/v1/status/following/{id}` | Bearer 必須 | 登録済みの相手のフォローを静かに解除。 |

### 2.3 認証・アカウント・課金 API

| Method | Path | 認証 | 概要 |
|---|---|---|---|
| `POST` | `/v1/auth/magic-link` | 不要 | Web/PWA 向け Magic Link メール送信受付（列挙防止のため形式妥当なら常に `202`）。 |
| `POST` | `/v1/auth/session` | 不要 | Apple / Google / Magic Link / Passkey トークンを検証し、JWT＋リフレッシュトークンを発行。初回登録時のみお試し各3回を付与。 |
| `POST` | `/v1/auth/refresh` | 不要（Refresh Token） | リフレッシュトークンをローテーションし新しい JWT を再発行。 |
| `POST` | `/v1/auth/logout` | Bearer 必須 | リフレッシュトークンを失効させサインアウト。 |
| `DELETE` | `/v1/auth/me` | Bearer 必須 | Sign in with Apple ユーザーは Apple `/auth/revoke` 実行後、アカウントと全関連レコードを即時物理削除。 |
| `POST` | `/v1/billing/checkout` | Bearer 必須 | PWA（Web）ユーザー向け Stripe Checkout セッション生成（ネイティブアプリ内非使用）。 |
| `POST` | `/v1/billing/portal` | Bearer 必須 | PWA（Web）ユーザー向け Stripe Customer Portal URL 生成（解約・支払い方法変更）。 |
| `POST` | `/v1/webhooks/stripe` | Stripe 署名検証 | Stripe Webhook 受信（`webhook_events` 冪等処理後、全契約から `users.plan_tier` を再計算）。 |
| `POST` | `/v1/webhooks/revenuecat` | Webhook Bearer 検証 | iOS / Android（RevenueCat）課金状態同期（同上、全契約合算で `users.plan_tier` を再計算）。 |
| `GET` | `/healthz` | 不要 | Cloud Run ヘルスチェック（Turso 接続確認含む）。 |

---

## 3. SSE（Server-Sent Events）イベント仕様（`POST /v1/tobari/filter`）

レスポンスには `Content-Type: text/event-stream` / `Cache-Control: no-cache, no-transform` / `X-Accel-Buffering: no` を付与し、クライアントは `fetch` でレスポンスストリームを読み取る。

### 3.1 ストリーム確立前のエラー vs ストリーム開始後のエラー
* **ストリーム開始前の拒否（通常の JSON `ErrorResponse`）**：入力バリデーション不正（`400`）、認証／デバイスID不備（`401`）、画像サイズ超過（`413`）、利用上限超過（`429 QUOTA_EXCEEDED`）、バースト制限（`429 RATE_LIMITED`）は、SSE を開く前に HTTP ステータスコード付き JSON で即座に返す。
* **ストリーム開始後の異常（SSE `event: error`）**：SSE 接続後の上流エラー（`UPSTREAM_UNAVAILABLE`）、セーフティブロック（`CONTENT_BLOCKED`）、判読不能画像（`IMAGE_UNREADABLE`）、タイムアウト（`TIMEOUT`）は `event: error` で通知し、**利用クォータを減算しない**。

### 3.2 イベントシーケンス

1. `event: meta`
   ```json
   {"request_id": "req_01JXYZ...", "tier": "plus", "remaining_today": null, "trial_hydrogen_remaining": 0, "fair_use_active": false}
   ```
2. `event: filter_result`（`urgency_label` は Rust 側で `urgency` から決定論的に付与）
   ```json
   {
     "urgency": "low",
     "urgency_label": "急ぎではない",
     "summary": "来週の食事会の日程候補を金曜までに教えてほしいという連絡です。",
     "detected_relationship": "friend",
     "comfort_note": "今すぐ答えを出さなくても大丈夫です。ひと息ついてからで構いません。"
   }
   ```
3. `event: reply_result`（Gemini の固定キー `polite`/`soft`/`hold` を Rust 側で配列＋`label` 付与して返却）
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
5. `event: error`（ストリーム確立後の異常時例）
   ```json
   {"code": "IMAGE_UNREADABLE", "message": "文字が読み取りづらい画像でした。もう少し明るい画面でお試しください。"}
   ```

---

## 4. レートリミット ＆ フェアユース制御仕様

日次リセット基準はすべて **JST（日本標準時）0:00** とし、クォータ減算は上流 AI 応答が正常完了した時点でのみ実行する。

| 対象 | 制限ルール | 超過・達成時の挙動 |
|---|---|---|
| **ゲスト** | 1日 **3回** まで（`X-Tobari-Device-Id` 単位）<br>＋ 同一ハッシュ化 IP から 1日 15回（共有 Wi-Fi 配慮） | ストリーム開始前に `HTTP 429` (`QUOTA_EXCEEDED`) を返し、静かに翌日のリセットまたは無料登録／有料プランを案内 |
| **無料登録ユーザー** | 1日 **3回** まで（`user:<uuid>` 単位）<br>＋ 初回登録時に**『極』濾過3回 ＆ 微調整3回のお試し**を付与 | お試し残数ゼロ後は標準モデル（`3.5-flash-lite`）へ自動切替。1日3回超過時は `HTTP 429` (`QUOTA_EXCEEDED`) |
| **有料プラン（通常）** | 基本無制限（`gemini-4-hydrogen` 利用） | — |
| **有料プラン（フェアユース）** | `filter_count + refine_count` の合算で **1日 50回** または **月 500回** を超過した場合 | エラーで止めず、裏側で自動的に **`gemini-3.5-flash-lite`**（濾過は1リクエスト統合、微調整も `3.5-flash-lite`）へサイレント切替してサービス継続 |
| **短時間バースト防止** | 全ユーザー共通：1分間あたり 10リクエスト上限（`tower-governor` 等メモリ上スライディングウィンドウ） | `HTTP 429` (`RATE_LIMITED`) |
