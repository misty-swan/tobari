import type { BatteryLevel } from '../../lib/curtainData';

interface MoonPhaseIconProps {
  level: BatteryLevel;
  className?: string;
}

/**
 * Refined lunar phase SVG representing social battery (1: 新月 〜 5: 満月)
 * framed with a subtle celestial guide ring.
 */
export function MoonPhaseIcon({ level, className = 'h-5 w-5' }: MoonPhaseIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      {/* Subtle outer astrolabe hairline */}
      <circle
        cx="12"
        cy="12"
        r="10.4"
        stroke="currentColor"
        strokeWidth="0.65"
        strokeDasharray="1.5 2.4"
        opacity="0.34"
      />
      {/* Main lunar disk outline */}
      <circle
        cx="12"
        cy="12"
        r="7.8"
        stroke="currentColor"
        strokeWidth="1.35"
        opacity={level === 1 ? 0.55 : 0.92}
      />
      {level === 1 && (
        <circle
          cx="12"
          cy="12"
          r="4.2"
          stroke="currentColor"
          strokeWidth="0.7"
          opacity="0.28"
        />
      )}
      {level === 2 && (
        <path
          d="M12 4.2a7.8 7.8 0 0 1 0 15.6 5.6 7.8 0 0 0 0-15.6Z"
          fill="currentColor"
        />
      )}
      {level === 3 && (
        <path
          d="M12 4.2a7.8 7.8 0 0 1 0 15.6V4.2Z"
          fill="currentColor"
        />
      )}
      {level === 4 && (
        <path
          d="M12 4.2a7.8 7.8 0 1 1 0 15.6c-2.4 0-4.1-3.5-4.1-7.8s1.7-7.8 4.1-7.8Z"
          fill="currentColor"
        />
      )}
      {level === 5 && <circle cx="12" cy="12" r="7.5" fill="currentColor" />}
    </svg>
  );
}
