import { LegalLayout } from './LegalLayout';
import { LEGAL_META } from './legalData';

interface PrivacyPageProps {
  onNavigate: (path: string) => void;
}

export function PrivacyPage({ onNavigate }: PrivacyPageProps) {
  return (
    <LegalLayout
      title="プライバシーポリシー"
      subtitle="『帳 - tobari』は、預かった画面や言葉をどこにも残さない『零残存（Zero-Retention）』設計を基本原則としています。"
      currentPath="/legal/privacy"
      onNavigate={onNavigate}
    >
      <section className="space-y-2">
        <h2 className="font-serif text-base font-medium text-tobari-text-primary">
          1. 零残存（Zero-Retention）原則：保存しない情報
        </h2>
        <p className="text-tobari-text-secondary">
          AI 濾過および返信案生成のためにユーザーが投入したスクリーンショット画像・メッセージ本文・生成された要約および返信案は、運営者のデータベース・ディスク・サーバーログのいずれにも
          <strong className="font-medium text-tobari-text-primary">一切保存しません</strong>。
        </p>
        <ul className="list-disc space-y-1.5 pl-5 text-tobari-text-secondary">
          <li>
            画像はバックエンドのメモリ上のみで長辺最大 1280px の JPEG へリサイズ（EXIF
            メタデータの自動破棄を含む）したうえで処理し、応答完了または通信切断と同時に即時破棄します。
          </li>
          <li>
            クライアント側の一時プレビュー URL（Object URL）および共有シート受け渡し用キャッシュは、読み込み直後に即時破棄します。
          </li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="font-serif text-base font-medium text-tobari-text-primary">
          2. 外部 AI（Google Gemini API Paid Tier）による一時処理
        </h2>
        <p className="text-tobari-text-secondary">
          AI 濾過・返信案生成の実行時には、選択された画像またはテキストが応答生成のために Google LLC
          の{' '}
          <strong className="font-medium text-tobari-text-primary">
            Google Gemini API（Paid Tier / 有料ティア）
          </strong>{' '}
          へ暗号化通信経由で一時送信されます。Paid Tier 契約に基づき、送信された入力データおよび出力データは
          Google の AI モデルの学習や製品改善には使用されません。
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="font-serif text-base font-medium text-tobari-text-primary">
          3. 本サービスが保持する最小限の情報
        </h2>
        <ul className="list-disc space-y-1.5 pl-5 text-tobari-text-secondary">
          <li>
            <strong className="font-medium text-tobari-text-primary">認証・アカウント情報</strong>
            ：外部認証プロバイダ（Apple / Google）の識別子またはハッシュ化メールアドレス、表示名（任意）、セッション更新トークンのハッシュ値、Sign
            in with Apple 削除時失効用の暗号化済みトークン。
          </li>
          <li>
            <strong className="font-medium text-tobari-text-primary">課金・利用回数管理</strong>
            ：プラン種別、サブスクリプション状態、日次／月次の利用回数カウンタ、初回お試し残数。ゲスト利用時はランダム生成された端末識別子と日次ローテーション秘密ソルト付きハッシュ化
            IP のみを保持し、生の IP アドレスは保存しません（旧日付の匿名バケットは定期物理削除します）。
          </li>
          <li>
            <strong className="font-medium text-tobari-text-primary">ゆるい状態共有（結び）</strong>
            ：帳の開閉状態、月相バッテリー水準（1〜5）、定型一言コード、復帰予定目安、共有用ランダムスラッグ、登録相手へのローカルニックネーム。
          </li>
          <li>
            <strong className="font-medium text-tobari-text-primary">端末ローカル保存設定</strong>
            ：明暗テーマ設定や、お暇タイマー用のカスタム表示ラベル等は端末内ストレージのみに保存されます。
          </li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="font-serif text-base font-medium text-tobari-text-primary">
          4. 第三者提供および主な外部基盤
        </h2>
        <p className="text-tobari-text-secondary">
          法令に基づく場合を除き、ユーザー情報を第三者へ販売または無断提供することはありません。サービス提供に必要な範囲で以下のクラウド・決済・認証基盤を利用します。
        </p>
        <ul className="list-disc space-y-1.5 pl-5 text-tobari-text-secondary">
          <li>Google Cloud / Google Gemini API Paid Tier（API 実行基盤・AI 一時処理）</li>
          <li>Turso / libSQL（上記最小限メタデータの保管）</li>
          <li>Cloudflare（PWA ホスティングおよび通信配信）</li>
          <li>Stripe / RevenueCat（Web およびアプリ内サブスクリプション決済処理）</li>
          <li>メール配信サービス（Magic Link 認証メール送信時のみ）</li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="font-serif text-base font-medium text-tobari-text-primary">
          5. アカウントおよびデータの削除権
        </h2>
        <p className="text-tobari-text-secondary">
          登録済みユーザーはいつでもアカウントおよび関連データの即時物理削除を実行できます。具体的な手順と定期購読解約に関する注意事項は「
          <a
            href="/legal/account-deletion"
            onClick={(event) => {
              event.preventDefault();
              onNavigate('/legal/account-deletion');
            }}
            className="underline decoration-tobari-accent-plus underline-offset-4 hover:text-tobari-text-primary"
          >
            アカウントとデータの削除について
          </a>
          」をご参照ください。
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="font-serif text-base font-medium text-tobari-text-primary">
          6. お問い合わせ窓口
        </h2>
        <p className="text-tobari-text-secondary">
          プライバシーに関するご質問・削除のご相談は {LEGAL_META.contactEmail} までご連絡ください。
        </p>
      </section>
    </LegalLayout>
  );
}
