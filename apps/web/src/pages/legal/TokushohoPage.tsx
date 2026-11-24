import { LegalLayout } from './LegalLayout';
import { LEGAL_META } from './legalData';

interface TokushohoPageProps {
  onNavigate: (path: string) => void;
}

const TOKUSHOHO_ROWS: ReadonlyArray<{ label: string; value: string }> = [
  { label: '販売事業者名', value: LEGAL_META.operatorName },
  { label: '運営統括責任者', value: LEGAL_META.representativeName },
  { label: '所在地', value: LEGAL_META.address },
  { label: '電話番号', value: LEGAL_META.phone },
  { label: 'お問い合わせ窓口', value: LEGAL_META.contactEmail },
  {
    label: '販売価格',
    value: `帳・極（Tobari Plus）：月額 ${LEGAL_META.monthlyPriceYen} 円（税込）／ 年額 ${LEGAL_META.yearlyPriceYen.toLocaleString('ja-JP')} 円（税込）`,
  },
  {
    label: '商品代金以外の必要料金',
    value: 'インターネット接続に伴う通信料・パケット料金はお客様のご負担となります。',
  },
  {
    label: 'お支払い方法',
    value: 'クレジットカード決済（Stripe）／ App Store アプリ内課金 ／ Google Play アプリ内課金',
  },
  {
    label: '代金の支払時期',
    value: '初回申込時に即時決済され、以降は選択されたプラン（月額または年額）の更新日に自動課金されます。',
  },
  {
    label: 'サービス提供時期',
    value: '決済手続完了後、直ちにご利用いただけます。',
  },
  {
    label: '解約・停止方法',
    value:
      '次回更新日の前日までに、Web 版は設定画面内「契約管理（Stripe カスタマーポータル）」、アプリ版は Apple ID または Google Play の定期購入管理画面より解約手続きを行ってください。',
  },
  {
    label: '返品・キャンセルに関する特約',
    value:
      'デジタルコンテンツおよび継続課金サービスの性質上、決済完了後の返品・キャンセル、および利用期間途中での日割返金は原則としてお受けしておりません。',
  },
  {
    label: '動作環境',
    value: '最新の主要モダンブラウザ（iOS Safari / Android Chrome 等）および対応 OS バージョンの iOS / Android 端末',
  },
];

export function TokushohoPage({ onNavigate }: TokushohoPageProps) {
  return (
    <LegalLayout
      title="特定商取引法に基づく表記"
      subtitle="有料プラン『帳・極（Tobari Plus）』の提供に関する法定表記です。"
      currentPath="/legal/tokushoho"
      onNavigate={onNavigate}
    >
      <dl className="divide-y divide-tobari-border">
        {TOKUSHOHO_ROWS.map((row) => (
          <div
            key={row.label}
            className="grid gap-1.5 py-4 first:pt-0 last:pb-0 sm:grid-cols-[12rem_1fr] sm:gap-6"
          >
            <dt className="text-xs font-medium text-tobari-text-primary sm:text-sm">
              {row.label}
            </dt>
            <dd className="text-sm text-tobari-text-secondary">{row.value}</dd>
          </div>
        ))}
      </dl>
    </LegalLayout>
  );
}
