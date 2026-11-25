import { useAuthStore } from '../../stores/authStore';
import { LegalLayout } from './LegalLayout';
import { LEGAL_META } from './legalData';

interface AccountDeletionPageProps {
  onNavigate: (path: string) => void;
}

export function AccountDeletionPage({ onNavigate }: AccountDeletionPageProps) {
  const authStatus = useAuthStore((state) => state.status);
  const openAuthModal = useAuthStore((state) => state.openAuthModal);
  const openDeleteModal = useAuthStore((state) => state.openDeleteModal);
  return (
    <LegalLayout
      title="アカウントとデータの削除について"
      subtitle="App Store ガイドライン 5.1.1(v) および Google Play データ削除要件に基づき、アカウントの完全削除方法をご案内します。"
      currentPath="/legal/account-deletion"
      onNavigate={onNavigate}
    >
      <section className="space-y-2">
        <h2 className="font-serif text-base font-medium text-tobari-text-primary">
          1. アプリ／Web（PWA）内からの即時削除手順
        </h2>
        <ol className="list-decimal space-y-1.5 pl-5 text-tobari-text-secondary">
          <li>
            『帳 - tobari』にログインした状態で、下部タブ右端の「
            <strong className="font-medium text-tobari-text-primary">結び</strong>
            」から設定画面を開きます。
          </li>
          <li>「アカウントの完全削除」を選択し、確認案内に従って削除を実行します。</li>
          <li>実行後、アカウントおよび関連データはサーバー上から即時に物理削除されます。</li>
        </ol>
      </section>

      <section className="space-y-2">
        <h2 className="font-serif text-base font-medium text-tobari-text-primary">
          2. 削除されるデータと保持されないデータ
        </h2>
        <ul className="list-disc space-y-1.5 pl-5 text-tobari-text-secondary">
          <li>
            <strong className="font-medium text-tobari-text-primary">即時物理削除される項目</strong>
            ：ユーザー基本情報、リフレッシュトークン、課金連携レコード、利用回数カウンタ、帳のステータス・共有リンク・結びフォロワー登録情報。
          </li>
          <li>
            <strong className="font-medium text-tobari-text-primary">Sign in with Apple 連携の失効</strong>
            ：Apple アカウントで登録されている場合は、削除実行時にサーバー側から Apple 認証失効 API（
            <code className="font-mono text-xs">/auth/revoke</code>）を呼び出し連携を解除します。
          </li>
          <li>
            <strong className="font-medium text-tobari-text-primary">そもそも保存されないデータ</strong>
            ：預けたスクリーンショット画像・メッセージ本文・AI 返信案は零残存設計により最初から保存されていません。
          </li>
        </ul>
      </section>

      <section
        aria-label="定期購読の解約に関する重要なご注意"
        className="rounded-xl border border-tobari-urgency-high bg-tobari-bg p-4"
      >
        <h2 className="font-serif text-sm font-medium text-tobari-urgency-high">
          重要：定期購読（サブスクリプション）は自動解約されません
        </h2>
        <p className="mt-2 text-xs leading-relaxed text-tobari-text-secondary">
          『帳 - tobari』のアカウントを削除しても、Apple App Store・Google Play・Stripe
          で契約中の有料プラン定期購読は自動的に解約されません。課金を停止したい場合は、必ずアカウント削除前（または削除後すぐ）に各決済ストアまたは
          Stripe カスタマーポータルの定期購入管理画面から解約手続きを行ってください。
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="font-serif text-base font-medium text-tobari-text-primary">
          3. アプリをお手元に残さず削除を依頼したい場合（Web 窓口）
        </h2>
        <p className="text-tobari-text-secondary">
          端末からアプリをアンインストール済みでログイン操作が難しい場合は、登録メールアドレスまたは利用プロバイダ情報を添えて{' '}
          {LEGAL_META.contactEmail}{' '}
          宛にご連絡いただくか、下のボタンからログインのうえ Web 上で即時削除を実行してください。本人確認完了後、速やかに全アカウントデータを物理削除いたします。
        </p>

        <div className="pt-2">
          {authStatus === 'authenticated' ? (
            <button
              type="button"
              onClick={openDeleteModal}
              className="cursor-pointer rounded-full border border-tobari-urgency-high px-5 py-2 text-xs font-medium text-tobari-urgency-high transition-colors hover:bg-tobari-bg"
            >
              このアカウントを今すぐ削除する
            </button>
          ) : (
            <button
              type="button"
              onClick={openAuthModal}
              className="cursor-pointer rounded-full border border-tobari-border-strong bg-tobari-bg px-5 py-2 text-xs font-medium text-tobari-text-primary transition-colors hover:border-tobari-accent-plus"
            >
              ログインしてアカウントを削除する
            </button>
          )}
        </div>
      </section>
    </LegalLayout>
  );
}
