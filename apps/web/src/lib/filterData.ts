import type {
  DetectedRelationship,
  FilterStance,
  RefineAdjustment,
  RelationshipInput,
  SseFilterResultEvent,
  SseReplyResultEvent,
  UrgencyLevel,
} from '../api/types.ts';

export const MAX_FILTER_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_FILTER_TEXT_CHARS = 4000;

export const ACCEPTED_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
]);

const ACCEPTED_IMAGE_EXTENSIONS = /\.(png|jpe?g|webp)$/i;

export interface RelationshipChipOption {
  id: RelationshipInput;
  label: string;
}

export const RELATIONSHIP_CHIPS: readonly RelationshipChipOption[] = [
  { id: 'auto', label: '自動判定' },
  { id: 'boss', label: '上司' },
  { id: 'colleague', label: '同僚' },
  { id: 'client', label: '取引先' },
  { id: 'friend', label: '友人' },
  { id: 'family', label: '家族' },
  { id: 'acquaintance', label: '知人' },
];

export const DETECTED_RELATIONSHIP_LABELS: Record<DetectedRelationship, string> = {
  boss: '上司',
  colleague: '同僚',
  client: '取引先',
  friend: '友人',
  family: '家族',
  acquaintance: '知人',
  unknown: '相手未特定',
};

export interface StanceOption {
  id: FilterStance;
  label: string;
}

export const STANCE_OPTIONS: readonly StanceOption[] = [
  { id: 'normal', label: '通常' },
  { id: 'decline', label: 'やんわり断る' },
  { id: 'hold', label: '少し時間を置く' },
];

export interface RefinementChipOption {
  id: RefineAdjustment;
  label: string;
}

export const REFINEMENT_CHIPS: readonly RefinementChipOption[] = [
  { id: 'shorter', label: 'もっと短く' },
  { id: 'softer_decline', label: 'やんわり断る' },
  { id: 'more_polite', label: 'さらに丁寧に' },
  { id: 'no_emoji', label: '絵文字なし' },
  { id: 'buy_more_time', label: 'もう少し時間を置く' },
];

export const URGENCY_BADGE_CLASSES: Record<UrgencyLevel, string> = {
  high: 'border-tobari-urgency-high text-tobari-urgency-high',
  medium: 'border-tobari-urgency-medium text-tobari-urgency-medium',
  low: 'border-tobari-urgency-low text-tobari-urgency-low',
};

export function validateFilterImage(
  file: Blob,
  fileName?: string | null,
): { ok: true } | { ok: false; message: string } {
  if (file.size <= 0) {
    return {
      ok: false,
      message: '空の画像ファイルは読み込めませんでした。別の画像をお選びください。',
    };
  }

  if (file.size > MAX_FILTER_IMAGE_BYTES) {
    return {
      ok: false,
      message: '画像サイズが上限（10MB）を超えています。',
    };
  }

  const mime = file.type.trim().toLowerCase();
  if (mime !== '') {
    if (!ACCEPTED_IMAGE_MIME_TYPES.has(mime)) {
      return {
        ok: false,
        message: 'PNG / JPEG / WebP 形式のスクリーンショットをご利用ください。',
      };
    }
    return { ok: true };
  }

  const name = fileName?.trim() ?? '';
  if (name !== '' && !ACCEPTED_IMAGE_EXTENSIONS.test(name)) {
    return {
      ok: false,
      message: 'PNG / JPEG / WebP 形式の画像ファイルをお選びください。',
    };
  }

  return { ok: true };
}

export function formatJstResetTime(resetAtIso: string | null | undefined): string {
  if (!resetAtIso) {
    return '明日 0:00（JST）';
  }
  const parsed = new Date(resetAtIso);
  if (Number.isNaN(parsed.getTime())) {
    return '明日 0:00（JST）';
  }
  const jstMs = parsed.getTime() + 9 * 60 * 60 * 1000;
  const jstDate = new Date(jstMs);
  const month = jstDate.getUTCMonth() + 1;
  const day = jstDate.getUTCDate();
  const hours = String(jstDate.getUTCHours()).padStart(2, '0');
  const minutes = String(jstDate.getUTCMinutes()).padStart(2, '0');
  return `${month}/${day} ${hours}:${minutes}（JST）`;
}

export interface SampleFilterScenario {
  id: string;
  chipLabel: string;
  title: string;
  sampleText: string;
  relationship: RelationshipInput;
  stance: FilterStance;
  filterResult: SseFilterResultEvent;
  replyResult: SseReplyResultEvent;
}

export const SAMPLE_FILTER_SCENARIOS: readonly SampleFilterScenario[] = [
  {
    id: 'boss_urgent',
    chipLabel: '上司の急ぎ催促',
    title: '強めの口調で進捗を求められた連絡',
    sampleText:
      'さっきの企画書の件、まだ見れてないんですか？先方にも確認が必要なので、今日中にどうなっているか至急教えてください。なぜ止まっているのかもあわせてお願いします。',
    relationship: 'boss',
    stance: 'normal',
    filterResult: {
      urgency: 'high',
      urgency_label: '今すぐ確認',
      detected_relationship: 'boss',
      summary:
        '企画書の現在の進捗状況と止まっている理由を、本日中に共有してほしいという確認依頼です。',
      comfort_note:
        '強い言い回しに聞こえても、相手が知りたいのは「いまの状況」と「見通し」だけです。まずは深呼吸ひとつからで大丈夫です。',
    },
    replyResult: {
      model_tier: 'flash_lite',
      fallback: false,
      replies: [
        {
          style: 'polite',
          label: '丁寧',
          text: 'ご連絡ありがとうございます。企画書の件、お待たせしており申し訳ございません。現在○○の部分を調整しており、本日17時までに進捗とあわせて共有いたします。',
          note: '事実と提出予定時刻だけを端的に伝える標準的な返信です。',
        },
        {
          style: 'soft',
          label: 'やわらかめ',
          text: 'お疲れ様です。確認が遅れておりすみません。いま最終の整理を進めているところですので、本日中に一度状況をご報告いたします。',
          note: '責めを背負いすぎず、落ち着いて進めている姿勢を伝えます。',
        },
        {
          style: 'hold',
          label: 'まずは保留',
          text: 'ご連絡ありがとうございます。確認いたしました。詳細を整理のうえ、本日○時ごろに改めてご報告いたします。',
          note: 'すぐに全文を書けない時の、角を立てない一次受け返信です。',
        },
      ],
    },
  },
  {
    id: 'friend_decline',
    chipLabel: '友人の誘いを断る',
    title: '疲れている時の週末の誘い',
    sampleText:
      '今週末、みんなで久しぶりに夜ごはん行こうよ！〇〇も来るし絶対楽しいから、空けといてね〜！金曜までに返事ちょうだい！',
    relationship: 'friend',
    stance: 'decline',
    filterResult: {
      urgency: 'medium',
      urgency_label: '今日中でOK',
      detected_relationship: 'friend',
      summary:
        '今週末の食事会の誘いで、金曜までに出欠の返事がほしいという連絡です。',
      comfort_note:
        '楽しい誘いでも、気力がない時は休む権利があります。関係は壊さず、今は自分の回復を優先して大丈夫です。',
    },
    replyResult: {
      model_tier: 'flash_lite',
      fallback: false,
      replies: [
        {
          style: 'polite',
          label: '丁寧',
          text: 'お誘いありがとう！すごく嬉しいのだけれど、今週は少し立て込んでいて、今回は見送らせてください。また落ち着いたタイミングでご一緒できると嬉しいです。',
          note: '感謝を先置きしつつ、理由を広げすぎずにお断りする形です。',
        },
        {
          style: 'soft',
          label: 'やわらかめ',
          text: '声かけてくれてありがとう！最近ちょっと疲れが溜まっていて、今週末はゆっくり休もうと思ってて…また元気な時にぜひ行こう！',
          note: '親しい間柄向けに、体調や休息を素直かつ柔らかに伝える案です。',
        },
        {
          style: 'hold',
          label: 'まずは保留',
          text: 'お誘いありがとう！予定を確認して、金曜の午前中までにお返事するね。',
          note: 'その場で決めきれない時に、返信期限だけ約束して時間を確保します。',
        },
      ],
    },
  },
  {
    id: 'client_schedule',
    chipLabel: '取引先の日程調整',
    title: '長文の打ち合わせ打診',
    sampleText:
      'いつも大変お世話になっております。先日ご相談いたしました新案件の進め方につきまして、来週どこかで関係者を交えて一度お打ち合わせをお願いしたく存じます。つきましては候補日時をいくつかご提示いただけますでしょうか。',
    relationship: 'client',
    stance: 'hold',
    filterResult: {
      urgency: 'low',
      urgency_label: '急ぎではない',
      detected_relationship: 'client',
      summary:
        '来週の打ち合わせに向けた候補日時の提示を求められています。今すぐの即答は不要です。',
      comfort_note:
        '定型的なビジネス文面なので重く受け止めすぎなくて大丈夫です。まずは「確認して折り返す」だけでも十分丁寧です。',
    },
    replyResult: {
      model_tier: 'flash_lite',
      fallback: false,
      replies: [
        {
          style: 'polite',
          label: '丁寧',
          text: 'いつも大変お世話になっております。お打ち合わせの件、ご連絡ありがとうございます。社内スケジュールを確認のうえ、明日中に候補日時をご連絡いたします。',
          note: '取引先に対して過不足なく信頼感を保つ一次返信です。',
        },
        {
          style: 'soft',
          label: 'やわらかめ',
          text: 'お世話になっております。打ち合わせのご提案ありがとうございます。来週の予定を整理いたしまして、追って候補をお送りいたします。',
          note: '少し肩の力を抜いた自然な敬語トーンです。',
        },
        {
          style: 'hold',
          label: 'まずは保留',
          text: 'ご連絡ありがとうございます。内容拝見いたしました。関係者の予定とあわせて確認のうえ、○曜日までにお返事いたします。',
          note: '具体的な日程を今すぐ出せない時に安心して時間を置けます。',
        },
      ],
    },
  },
];

export function getSampleFilterScenario(id: string): SampleFilterScenario | undefined {
  return SAMPLE_FILTER_SCENARIOS.find((item) => item.id === id);
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to textarea selection fallback.
    }
  }

  if (typeof document === 'undefined') {
    return false;
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}
