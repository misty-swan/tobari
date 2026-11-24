export interface LegalLinkItem {
  path: '/legal/terms' | '/legal/privacy' | '/legal/tokushoho' | '/legal/account-deletion';
  label: string;
  shortLabel: string;
}

export const LEGAL_META = {
  serviceName: '帳 - tobari',
  effectiveDate: '2026年11月24日',
  operatorName: '【公開前要設定：運営者名】',
  representativeName: '【公開前要設定：運営統括責任者名】',
  address: '【公開前要設定：所在地（ご請求があった場合に遅滞なく開示いたします）】',
  phone: '【公開前要設定：電話番号（ご請求があった場合に遅滞なく開示いたします）】',
  contactEmail: '【公開前要設定：お問い合わせメールアドレス】',
  monthlyPriceYen: 580,
  yearlyPriceYen: 4800,
  fairUseDailyLimit: 50,
  fairUseMonthlyLimit: 500,
} as const;

export const LEGAL_LINKS: readonly LegalLinkItem[] = [
  {
    path: '/legal/terms',
    label: '利用規約',
    shortLabel: '利用規約',
  },
  {
    path: '/legal/privacy',
    label: 'プライバシーポリシー',
    shortLabel: 'プライバシー',
  },
  {
    path: '/legal/tokushoho',
    label: '特定商取引法に基づく表記',
    shortLabel: '特商法表記',
  },
  {
    path: '/legal/account-deletion',
    label: 'アカウントとデータの削除について',
    shortLabel: 'アカウント削除',
  },
];
