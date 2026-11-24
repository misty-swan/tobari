import { motion } from 'framer-motion';

import type { SseFilterResultEvent } from '../../api/types';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import {
  DETECTED_RELATIONSHIP_LABELS,
  URGENCY_BADGE_CLASSES,
} from '../../lib/filterData';

interface FilterStageOneCardProps {
  result: SseFilterResultEvent;
}

const SILK_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

export function FilterStageOneCard({ result }: FilterStageOneCardProps) {
  const reducedMotion = useReducedMotion();
  const badgeColor = URGENCY_BADGE_CLASSES[result.urgency];
  const relationshipLabel = DETECTED_RELATIONSHIP_LABELS[result.detected_relationship];

  return (
    <motion.section
      initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reducedMotion ? 0.01 : 0.36, ease: SILK_EASE }}
      aria-label="第1段階：濾過・要点"
      className="rounded-3xl border border-tobari-border bg-tobari-surface p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span
          className={`inline-flex items-center rounded-full border bg-tobari-surface-subtle px-3.5 py-1 text-xs font-medium ${badgeColor}`}
        >
          {result.urgency_label}
        </span>

        {result.detected_relationship !== 'unknown' && (
          <span className="rounded-full border border-tobari-border bg-tobari-surface-subtle px-3 py-1 text-[11px] text-tobari-text-secondary">
            相手：{relationshipLabel}
          </span>
        )}
      </div>

      <h2 className="mt-4 text-xs font-medium tracking-[0.14em] text-tobari-text-secondary">
        トゲを抜いた要点
      </h2>
      <p className="mt-2 text-base leading-relaxed text-tobari-text-primary">
        {result.summary}
      </p>

      <blockquote className="mt-4 border-l-2 border-tobari-accent-plus/70 pl-3.5 font-serif text-sm leading-relaxed text-tobari-text-secondary">
        {result.comfort_note}
      </blockquote>
    </motion.section>
  );
}
