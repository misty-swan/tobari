export interface LegalLinkItem {
  path: '/legal/terms' | '/legal/privacy' | '/legal/tokushoho' | '/legal/account-deletion';
  label: string;
  shortLabel: string;
}

export interface LegalMeta {
  readonly serviceName: '帳 - tobari';
  readonly effectiveDate: string;
  readonly operatorName: string;
  readonly representativeName: string;
  readonly address: string;
  readonly phone: string;
  readonly contactEmail: string;
  readonly monthlyPriceYen: 580;
  readonly yearlyPriceYen: 4800;
  readonly fairUseDailyLimit: 50;
  readonly fairUseMonthlyLimit: 500;
}

const DEFAULT_LEGAL_PLACEHOLDERS = {
  effectiveDate: '2026年11月24日',
  operatorName: '【公開前要設定：運営者名】',
  representativeName: '【公開前要設定：運営統括責任者名】',
  address: '【公開前要設定：所在地（ご請求があった場合に遅滞なく開示いたします）】',
  phone: '【公開前要設定：電話番号（ご請求があった場合に遅滞なく開示いたします）】',
  contactEmail: '【公開前要設定：お問い合わせメールアドレス】',
} as const;

function readEnvOrPlaceholder(
  env: Record<string, string | undefined>,
  key: string,
  fallback: string,
): string {
  const raw = env[key]?.trim();
  return raw && raw.length > 0 ? raw : fallback;
}

export function resolveLegalMeta(
  env: Record<string, string | undefined> = typeof import.meta !== 'undefined' && import.meta.env
    ? (import.meta.env as Record<string, string | undefined>)
    : {},
): LegalMeta {
  return {
    serviceName: '帳 - tobari',
    effectiveDate: readEnvOrPlaceholder(
      env,
      'VITE_LEGAL_EFFECTIVE_DATE',
      DEFAULT_LEGAL_PLACEHOLDERS.effectiveDate,
    ),
    operatorName: readEnvOrPlaceholder(
      env,
      'VITE_LEGAL_OPERATOR_NAME',
      DEFAULT_LEGAL_PLACEHOLDERS.operatorName,
    ),
    representativeName: readEnvOrPlaceholder(
      env,
      'VITE_LEGAL_REPRESENTATIVE_NAME',
      DEFAULT_LEGAL_PLACEHOLDERS.representativeName,
    ),
    address: readEnvOrPlaceholder(
      env,
      'VITE_LEGAL_ADDRESS',
      DEFAULT_LEGAL_PLACEHOLDERS.address,
    ),
    phone: readEnvOrPlaceholder(
      env,
      'VITE_LEGAL_PHONE',
      DEFAULT_LEGAL_PLACEHOLDERS.phone,
    ),
    contactEmail: readEnvOrPlaceholder(
      env,
      'VITE_LEGAL_CONTACT_EMAIL',
      DEFAULT_LEGAL_PLACEHOLDERS.contactEmail,
    ),
    monthlyPriceYen: 580,
    yearlyPriceYen: 4800,
    fairUseDailyLimit: 50,
    fairUseMonthlyLimit: 500,
  };
}

export function getMissingLegalMetaKeys(meta: LegalMeta = LEGAL_META): string[] {
  const checkedKeys = [
    'operatorName',
    'representativeName',
    'address',
    'phone',
    'contactEmail',
  ] as const;

  return checkedKeys.filter((key) => meta[key].includes('【公開前要設定'));
}

export const LEGAL_META: LegalMeta = resolveLegalMeta();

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
