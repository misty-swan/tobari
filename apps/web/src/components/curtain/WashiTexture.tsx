import { useId } from 'react';

import type { CurtainTextureId } from '../../lib/curtainData';

interface WashiTextureProps {
  className?: string;
  texture?: CurtainTextureId;
}

/**
 * Subtle organic SVG curtain texture overlay (washi / silk / mist / rain_glass)
 * with zero external raster assets.
 */
export function WashiTexture({ className = '', texture = 'washi' }: WashiTextureProps) {
  const patternId = useId();
  const gradientId = useId();

  if (texture === 'mist') {
    return (
      <svg
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 h-full w-full opacity-[0.14] ${className}`}
      >
        <defs>
          <radialGradient id={gradientId} cx="35%" cy="30%" r="70%">
            <stop offset="0%" stopColor="currentColor" stopOpacity="0.22" />
            <stop offset="55%" stopColor="currentColor" stopOpacity="0.06" />
            <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
          </radialGradient>
        </defs>
        <rect width="100%" height="100%" fill={`url(#${gradientId})`} />
      </svg>
    );
  }

  return (
    <svg
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 h-full w-full ${
        texture === 'silk' ? 'opacity-[0.08]' : texture === 'rain_glass' ? 'opacity-[0.09]' : 'opacity-[0.06]'
      } ${className}`}
    >
      <defs>
        {texture === 'silk' && (
          <pattern id={patternId} width="24" height="48" patternUnits="userSpaceOnUse">
            <path
              d="M4 0v48M12 0v48M20 0v48"
              stroke="currentColor"
              strokeWidth="0.55"
              opacity="0.7"
            />
            <path
              d="M0 16c8 2 16-2 24 0M0 36c8-2 16 2 24 0"
              stroke="currentColor"
              strokeWidth="0.4"
              fill="none"
              opacity="0.45"
            />
          </pattern>
        )}

        {texture === 'rain_glass' && (
          <pattern id={patternId} width="96" height="120" patternUnits="userSpaceOnUse">
            <path
              d="M18 10v28M48 42v36M78 16v32M32 76v28M68 82v24"
              stroke="currentColor"
              strokeWidth="0.7"
              strokeLinecap="round"
              opacity="0.6"
            />
            <circle cx="18" cy="44" r="1.4" fill="currentColor" opacity="0.5" />
            <circle cx="48" cy="84" r="1.2" fill="currentColor" opacity="0.45" />
            <circle cx="78" cy="54" r="1.3" fill="currentColor" opacity="0.45" />
            <circle cx="62" cy="24" r="0.9" fill="currentColor" opacity="0.35" />
          </pattern>
        )}

        {texture === 'washi' && (
          <pattern id={patternId} width="120" height="120" patternUnits="userSpaceOnUse">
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
        )}
      </defs>
      <rect width="100%" height="100%" fill={`url(#${patternId})`} />
    </svg>
  );
}
