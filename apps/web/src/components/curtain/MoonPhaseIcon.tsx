import type { BatteryLevel } from '../../lib/curtainData';

interface MoonPhaseIconProps {
  level: BatteryLevel;
  className?: string;
}

/**
 * Calm lunar phase SVG representing social battery (1: 新月 〜 5: 満月).
 */
export function MoonPhaseIcon({ level, className = 'h-5 w-5' }: MoonPhaseIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <circle
        cx="12"
        cy="12"
        r="8.5"
        stroke="currentColor"
        strokeWidth="1.4"
        opacity={level === 1 ? 0.45 : 0.9}
      />
      {level === 2 && (
        <path
          d="M12 3.5a8.5 8.5 0 0 1 0 17 6.2 8.5 0 0 0 0-17Z"
          fill="currentColor"
        />
      )}
      {level === 3 && (
        <path
          d="M12 3.5a8.5 8.5 0 0 1 0 17V3.5Z"
          fill="currentColor"
        />
      )}
      {level === 4 && (
        <path
          d="M12 3.5a8.5 8.5 0 1 1 0 17c-2.6 0-4.4-3.8-4.4-8.5S9.4 3.5 12 3.5Z"
          fill="currentColor"
        />
      )}
      {level === 5 && <circle cx="12" cy="12" r="8.2" fill="currentColor" />}
    </svg>
  );
}
