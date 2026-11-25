import { useId } from 'react';

import type { CurtainTextureId } from '../../lib/curtainData';

interface WashiTextureProps {
  className?: string;
  texture?: CurtainTextureId;
}

/**
 * Multi-layered organic SVG craft texture overlay (washi / silk / mist / rain_glass)
 * with zero external raster assets.
 */
export function WashiTexture({ className = '', texture = 'washi' }: WashiTextureProps) {
  const patternId = useId();
  const secondaryPatternId = useId();
  const gradientId = useId();
  const secondaryGradientId = useId();

  if (texture === 'mist') {
    return (
      <svg
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 h-full w-full opacity-[0.18] ${className}`}
      >
        <defs>
          <radialGradient id={gradientId} cx="32%" cy="26%" r="68%">
            <stop offset="0%" stopColor="currentColor" stopOpacity="0.28" />
            <stop offset="52%" stopColor="currentColor" stopOpacity="0.08" />
            <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
          </radialGradient>
          <linearGradient id={secondaryGradientId} x1="0%" y1="15%" x2="100%" y2="85%">
            <stop offset="0%" stopColor="currentColor" stopOpacity="0.02" />
            <stop offset="48%" stopColor="currentColor" stopOpacity="0.14" />
            <stop offset="100%" stopColor="currentColor" stopOpacity="0.03" />
          </linearGradient>
        </defs>
        <rect width="100%" height="100%" fill={`url(#${gradientId})`} />
        <rect width="100%" height="100%" fill={`url(#${secondaryGradientId})`} />
      </svg>
    );
  }

  return (
    <svg
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 h-full w-full ${
        texture === 'silk'
          ? 'opacity-[0.12]'
          : texture === 'rain_glass'
            ? 'opacity-[0.13]'
            : 'opacity-[0.11]'
      } ${className}`}
    >
      <defs>
        {texture === 'silk' && (
          <>
            <pattern id={patternId} width="24" height="48" patternUnits="userSpaceOnUse">
              <path
                d="M3 0v48M9 0v48M15 0v48M21 0v48"
                stroke="currentColor"
                strokeWidth="0.45"
                opacity="0.58"
              />
              <path
                d="M0 12c6 2.5 18-2.5 24 0M0 36c6-2.5 18 2.5 24 0"
                stroke="currentColor"
                strokeWidth="0.4"
                fill="none"
                opacity="0.42"
              />
            </pattern>
            <pattern id={secondaryPatternId} width="72" height="72" patternUnits="userSpaceOnUse">
              <path
                d="M-12 24L48 -12M-12 60L84 4M12 84L84 40"
                stroke="currentColor"
                strokeWidth="0.5"
                opacity="0.22"
              />
            </pattern>
          </>
        )}

        {texture === 'rain_glass' && (
          <pattern id={patternId} width="108" height="140" patternUnits="userSpaceOnUse">
            <path
              d="M18 12v34M46 48v40M82 18v38M30 88v32M70 92v28M96 64v26"
              stroke="currentColor"
              strokeWidth="0.65"
              strokeLinecap="round"
              opacity="0.52"
            />
            <circle cx="18" cy="52" r="1.5" fill="currentColor" opacity="0.55" />
            <circle cx="46" cy="94" r="1.35" fill="currentColor" opacity="0.48" />
            <circle cx="82" cy="62" r="1.45" fill="currentColor" opacity="0.46" />
            <circle cx="62" cy="24" r="0.95" fill="currentColor" opacity="0.38" />
            <circle cx="96" cy="96" r="1.15" fill="currentColor" opacity="0.4" />
            <circle cx="30" cy="126" r="1.1" fill="currentColor" opacity="0.36" />
          </pattern>
        )}

        {texture === 'washi' && (
          <>
            {/* Fine su-no-me horizontal laid screen lines */}
            <pattern id={secondaryPatternId} width="48" height="12" patternUnits="userSpaceOnUse">
              <path
                d="M0 3.5h48M0 9.5h48"
                stroke="currentColor"
                strokeWidth="0.35"
                opacity="0.3"
              />
            </pattern>
            {/* Organic curved kozo fibers & paper flecks */}
            <pattern id={patternId} width="132" height="132" patternUnits="userSpaceOnUse">
              <path
                d="M10 20c20-4 38 5 58 1M6 66c26 5 48-5 76 2M26 108c24-4 48 4 74-1"
                stroke="currentColor"
                strokeWidth="0.72"
                fill="none"
                strokeLinecap="round"
              />
              <path
                d="M84 14c-7 20 6 38-2 58M24 38c5 18-4 35 2 52M106 68c-6 17 4 33-2 50"
                stroke="currentColor"
                strokeWidth="0.58"
                fill="none"
                strokeLinecap="round"
                opacity="0.74"
              />
              <path
                d="M48 46c8-3 15 2 22-1M66 90c-9 3-17-2-25 2"
                stroke="currentColor"
                strokeWidth="0.48"
                fill="none"
                strokeLinecap="round"
                opacity="0.52"
              />
              <circle cx="44" cy="40" r="0.65" fill="currentColor" opacity="0.55" />
              <circle cx="92" cy="88" r="0.6" fill="currentColor" opacity="0.48" />
              <circle cx="16" cy="84" r="0.55" fill="currentColor" opacity="0.45" />
              <circle cx="116" cy="28" r="0.5" fill="currentColor" opacity="0.42" />
            </pattern>
          </>
        )}
      </defs>

      {(texture === 'washi' || texture === 'silk') && (
        <rect width="100%" height="100%" fill={`url(#${secondaryPatternId})`} />
      )}
      <rect width="100%" height="100%" fill={`url(#${patternId})`} />
    </svg>
  );
}
