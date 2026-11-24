import { useId } from 'react';

interface WashiTextureProps {
  className?: string;
}

/**
 * Subtle organic washi-paper fiber SVG overlay without external raster assets.
 */
export function WashiTexture({ className = '' }: WashiTextureProps) {
  const patternId = useId();

  return (
    <svg
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 h-full w-full opacity-[0.06] ${className}`}
    >
      <defs>
        <pattern
          id={patternId}
          width="120"
          height="120"
          patternUnits="userSpaceOnUse"
        >
          <path
            d="M12 18c18-3 35 4 54 1M4 58c24 5 46-4 72 2M28 96c22-4 45 3 68-1"
            stroke="currentColor"
            strokeWidth="0.7"
            fill="none"
            strokeLinecap="round"
          />
          <path
            d="M78 14c-6 18 5 36-2 54M24 34c4 16-3 33 2 48M98 62c-5 15 3 31-2 46"
            stroke="currentColor"
            strokeWidth="0.55"
            fill="none"
            strokeLinecap="round"
            opacity="0.7"
          />
          <circle cx="44" cy="40" r="0.6" fill="currentColor" opacity="0.55" />
          <circle cx="88" cy="84" r="0.55" fill="currentColor" opacity="0.45" />
          <circle cx="16" cy="78" r="0.5" fill="currentColor" opacity="0.45" />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${patternId})`} />
    </svg>
  );
}
