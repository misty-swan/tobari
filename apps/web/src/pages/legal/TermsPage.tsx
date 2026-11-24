import { LegalLayout } from './LegalLayout';
import { LEGAL_META } from './legalData';

interface TermsPageProps {
  onNavigate: (path: string) => void;
}

export function TermsPage({ onNavigate }: TermsPageProps) {
  return (
    <LegalLayout
      title="利用規約"
      subtitle="『帳 - tobari』をご利用いただくにあたっての条件を定めています。"
      currentPath="/legal/terms"
      onNavigate={onNavigate}
    >
      <section className="space-y-2">
        <h2 className="font-serif text-base font-medium text-tobari-text-primary">
          第1条（適用範囲）
        </h2>
        <p className="text-tobari-text-secondary">
          本規約は、{LEGAL_META.operatorName}（以下「運営者」といいます）が提供する Web
          アプリケーション（PWA）および関連ネイティブアプリ「{LEGAL_META.serviceName}
          」（以下「本サービス」といいます）の利用に関する一切の関係に適用されます。
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="font-serif text-base font-medium text-tobari-text-primary">
          第2条（本サービスの内容）
        </h2>
        <ul className="list-disc space-y-1.5 pl-5 text-tobari-text-secondary">
          <li>
            <strong className="font-medium text-tobari-text-primary">帳を下ろす（静養モード）</strong>
            ：端末上のローカル操作を中心とした休息・境界線の切り替え機能です。
          </li>
          <li>
            <strong className="font-medium text-tobari-text-primary">AI 濾過 ＆ 返信案生成</strong>
            ：ユーザーが任意で投入したテキストまたはスクリーンショット画像を外部 AI により一時解析し、緊急度・要点要約・返信案の候補を提示します。
          </li>
          <li>
            <strong className="font-medium text-tobari-text-primary">ゆるい状態共有（結び）</strong>
            ：発行された共有リンクを通じて、帳の開閉・月相バッテリー目安・定型メッセージを親しい相手に共有する機能です（既読時刻や自由文チャット機能は含みません）。
          </li>
          <li>
            <strong className="font-medium text-tobari-text-primary">お暇タイマー</strong>
            ：指定時刻に落ち着いた独自デザインのセルフ・リマインダー通知／画面を表示する個人の退席支援機能であり、実際の音声通話・緊急通報・標準電話アプリの模倣ではありません。
          </li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="font-serif text-base font-medium text-tobari-text-primary">
          第3条（料金プランおよびお試し特典）
        </h2>
        <ul className="list-disc space-y-1.5 pl-5 text-tobari-text-secondary">
          <li>
            <strong className="font-medium text-tobari-text-primary">無料プラン（帳・素）</strong>
            ：ゲスト利用（未登録）および無料アカウントにて、AI 濾過を 1 日 3 回（JST 0:00
            リセット）まで無料でご利用いただけます。初回アカウント登録時のみ、上位モデルによる濾過 3
            回およびトーン微調整 3 回のお試し特典が付与されます。
          </li>
          <li>
            <strong className="font-medium text-tobari-text-primary">有料プラン（帳・極 / Tobari Plus）</strong>
            ：月額 {LEGAL_META.monthlyPriceYen} 円（税込）または年額 {LEGAL_META.yearlyPriceYen}{' '}
            円（税込）にて、上位モデルによる返信案生成・トーン微調整・環境音／幕テクスチャ・着信風お暇リマインダー画面・最大
            5 名までの状態共有をご利用いただけます。
          </li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="font-serif text-base font-medium text-tobari-text-primary">
          第4条（フェアユース規定）
        </h2>
        <p className="text-tobari-text-secondary">
          すべての有料会員へ安定した品質を提供するため、AI 濾過およびトーン微調整の合算利用回数が
          1 日あたり {LEGAL_META.fairUseDailyLimit} 回または 1 か月あたり{' '}
          {LEGAL_META.fairUseMonthlyLimit}{' '}
          回を超過した場合、エラーで停止することなく、同期間中の処理モデルが自動的に軽量モデル（標準モデル）へ切り替わります。
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="font-serif text-base font-medium text-tobari-text-primary">
          第5条（AI 生成結果の取扱い・免責）
        </h2>
        <p className="text-tobari-text-secondary">
          本サービスが提示する緊急度判定・要約・返信案は参考情報であり、内容の正確性・完全性・特定の相手に対する適切性を保証するものではありません。最終的な送信判断および送信内容はユーザーご自身の責任においてご確認ください。
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="font-serif text-base font-medium text-tobari-text-primary">
          第6条（禁止事項）
        </h2>
        <ul className="list-disc space-y-1.5 pl-5 text-tobari-text-secondary">
          <li>自動化ツール・スクレイピング等による不正な大量リクエストやレート制限の回避行為</li>
          <li>本サービスの脆弱性探索、リバースエンジニアリング、運営を妨害する行為</li>
          <li>法令または公序良俗に反する目的での利用、第三者の権利を侵害するコンテンツの投入</li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="font-serif text-base font-medium text-tobari-text-primary">
          第7条（解約およびアカウント削除）
        </h2>
        <p className="text-tobari-text-secondary">
          有料プランの解約は、次回更新日の前日までに各決済プラットフォーム（Stripe カスタマーポータル、Apple
          App Store、Google Play）からお手続きください。本サービス上でアカウントを削除しても、各決済プラットフォームの定期購読は自動解約されませんのでご注意ください。詳細は「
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
          」をご確認ください。
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="font-serif text-base font-medium text-tobari-text-primary">
          第8条（規約の変更・準拠法）
        </h2>
        <p className="text-tobari-text-secondary">
          運営者は必要に応じて本規約を改定できるものとします。本規約の解釈には日本法を準拠法とし、本サービスに関して紛争が生じた場合は運営者所在地を管轄する日本の裁判所を専属的合意管轄とします。
        </p>
      </section>
    </LegalLayout>
  );
}
