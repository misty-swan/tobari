import { create } from 'zustand';

import type {
  FilterStance,
  QuotaResponse,
  RefineAdjustment,
  RelationshipInput,
  ReplyOption,
  ReplyStyle,
  SseFilterResultEvent,
  SseMetaEvent,
  SseReplyResultEvent,
} from '../api/types';
import { getSampleFilterScenario } from '../lib/filterData.ts';

export type FilterPhase = 'idle' | 'streaming_stage1' | 'streaming_stage2' | 'done' | 'error';

export interface FilterUiError {
  status: number | null;
  code: string;
  message: string;
  quotaConsumed: boolean;
}

/**
 * Volatile in-memory store for the Filter (濾過) workflow.
 * Zero-Retention: never persists images, object URLs, pasted message text, or AI replies.
 */
interface FilterStoreState {
  imageFile: Blob | null;
  imageName: string | null;
  imagePreviewUrl: string | null;
  text: string;
  relationship: RelationshipInput;
  stance: FilterStance;

  phase: FilterPhase;
  meta: SseMetaEvent | null;
  filterResult: SseFilterResultEvent | null;
  replyResult: SseReplyResultEvent | null;
  selectedStyle: ReplyStyle;
  hadImageInRun: boolean;
  refiningAdjustment: RefineAdjustment | null;
  error: FilterUiError | null;
  isSamplePreview: boolean;
  activeSampleId: string | null;

  quota: QuotaResponse | null;
  quotaStatus: 'idle' | 'loading' | 'ready' | 'offline';

  setImage: (file: Blob, name?: string | null) => void;
  revokeImageOnly: () => void;
  setText: (text: string) => void;
  setRelationship: (relationship: RelationshipInput) => void;
  setStance: (stance: FilterStance) => void;
  setSelectedStyle: (style: ReplyStyle) => void;
  loadSampleScenario: (scenarioId: string) => boolean;
  clearSamplePreview: () => void;

  beginFilterRun: (hadImage: boolean) => void;
  applyMeta: (meta: SseMetaEvent) => void;
  applyFilterResult: (result: SseFilterResultEvent) => void;
  applyReplyResult: (result: SseReplyResultEvent) => void;
  completeFilterRun: () => void;
  failFilterRun: (error: FilterUiError) => void;
  cancelFilterRun: () => void;

  setRefiningAdjustment: (adjustment: RefineAdjustment | null) => void;
  applyRefinedReply: (style: ReplyStyle, updated: Pick<ReplyOption, 'text' | 'note'>) => void;

  setQuotaLoading: () => void;
  setQuotaReady: (quota: QuotaResponse) => void;
  setQuotaOffline: () => void;

  resetVolatileSession: (options?: { clearQuota?: boolean }) => void;
}

function safelyRevokeObjectUrl(url: string | null): void {
  if (url && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore already-revoked object URLs.
    }
  }
}

export const useFilterStore = create<FilterStoreState>((set, get) => ({
  imageFile: null,
  imageName: null,
  imagePreviewUrl: null,
  text: '',
  relationship: 'auto',
  stance: 'normal',

  phase: 'idle',
  meta: null,
  filterResult: null,
  replyResult: null,
  selectedStyle: 'polite',
  hadImageInRun: false,
  refiningAdjustment: null,
  error: null,
  isSamplePreview: false,
  activeSampleId: null,

  quota: null,
  quotaStatus: 'idle',

  setImage: (file, name) => {
    safelyRevokeObjectUrl(get().imagePreviewUrl);
    const previewUrl =
      typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
        ? URL.createObjectURL(file)
        : null;
    const resolvedName =
      name ?? (typeof File !== 'undefined' && file instanceof File ? file.name : 'clipboard.png');

    set({
      imageFile: file,
      imageName: resolvedName,
      imagePreviewUrl: previewUrl,
      isSamplePreview: false,
      activeSampleId: null,
      error: null,
    });
  },

  revokeImageOnly: () => {
    safelyRevokeObjectUrl(get().imagePreviewUrl);
    set({
      imageFile: null,
      imageName: null,
      imagePreviewUrl: null,
    });
  },

  setText: (text) => set({ text, isSamplePreview: false, activeSampleId: null }),
  setRelationship: (relationship) => set({ relationship }),
  setStance: (stance) => set({ stance }),
  setSelectedStyle: (selectedStyle) => set({ selectedStyle }),

  loadSampleScenario: (scenarioId) => {
    const scenario = getSampleFilterScenario(scenarioId);
    if (!scenario) {
      return false;
    }
    safelyRevokeObjectUrl(get().imagePreviewUrl);
    set({
      imageFile: null,
      imageName: null,
      imagePreviewUrl: null,
      text: scenario.sampleText,
      relationship: scenario.relationship,
      stance: scenario.stance,
      phase: 'done',
      meta: null,
      filterResult: scenario.filterResult,
      replyResult: scenario.replyResult,
      selectedStyle: 'polite',
      hadImageInRun: false,
      refiningAdjustment: null,
      error: null,
      isSamplePreview: true,
      activeSampleId: scenario.id,
    });
    return true;
  },

  clearSamplePreview: () => {
    safelyRevokeObjectUrl(get().imagePreviewUrl);
    set({
      imageFile: null,
      imageName: null,
      imagePreviewUrl: null,
      text: '',
      phase: 'idle',
      meta: null,
      filterResult: null,
      replyResult: null,
      selectedStyle: 'polite',
      hadImageInRun: false,
      refiningAdjustment: null,
      error: null,
      isSamplePreview: false,
      activeSampleId: null,
    });
  },

  beginFilterRun: (hadImage) =>
    set({
      phase: 'streaming_stage1',
      meta: null,
      filterResult: null,
      replyResult: null,
      selectedStyle: 'polite',
      hadImageInRun: hadImage,
      refiningAdjustment: null,
      error: null,
      isSamplePreview: false,
      activeSampleId: null,
    }),

  applyMeta: (meta) => set({ meta }),

  applyFilterResult: (filterResult) =>
    set((state) => ({
      filterResult,
      phase: state.replyResult ? state.phase : 'streaming_stage2',
    })),

  applyReplyResult: (replyResult) =>
    set({
      replyResult,
      selectedStyle: replyResult.replies[0]?.style ?? 'polite',
    }),

  completeFilterRun: () => {
    safelyRevokeObjectUrl(get().imagePreviewUrl);
    set({
      phase: 'done',
      imageFile: null,
      imageName: null,
      imagePreviewUrl: null,
    });
  },

  failFilterRun: (error) => {
    set({
      phase: 'error',
      error,
    });
  },

  cancelFilterRun: () => {
    set((state) => ({
      phase: state.filterResult || state.replyResult ? 'done' : 'idle',
    }));
  },

  setRefiningAdjustment: (refiningAdjustment) => set({ refiningAdjustment }),

  applyRefinedReply: (style, updated) =>
    set((state) => {
      if (!state.replyResult) {
        return {};
      }
      return {
        replyResult: {
          ...state.replyResult,
          replies: state.replyResult.replies.map((item) =>
            item.style === style
              ? { ...item, text: updated.text, note: updated.note }
              : item,
          ),
        },
        refiningAdjustment: null,
      };
    }),

  setQuotaLoading: () => set({ quotaStatus: 'loading' }),
  setQuotaReady: (quota) => set({ quota, quotaStatus: 'ready' }),
  setQuotaOffline: () => set({ quotaStatus: 'offline' }),

  resetVolatileSession: (options) => {
    safelyRevokeObjectUrl(get().imagePreviewUrl);
    set({
      imageFile: null,
      imageName: null,
      imagePreviewUrl: null,
      text: '',
      phase: 'idle',
      meta: null,
      filterResult: null,
      replyResult: null,
      selectedStyle: 'polite',
      hadImageInRun: false,
      refiningAdjustment: null,
      error: null,
      isSamplePreview: false,
      activeSampleId: null,
      ...(options?.clearQuota ? { quota: null, quotaStatus: 'idle' as const } : {}),
    });
  },
}));
