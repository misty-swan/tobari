import type { ReactNode } from 'react';

import type { CurtainTextureId } from '../../lib/curtainData';
import { WashiTexture } from './WashiTexture';

interface CurtainVeilSurfaceProps {
  texture?: CurtainTextureId;
  forceDark?: boolean;
  className?: string;
  hemSlot?: ReactNode;
  children?: ReactNode;
}

/**
 * Shared Japanese *tobari* curtain surface used across the persistent Sanctuary overlay
 * and Onboarding Act 3 so texture craft, fabric drape folds, and weighted hem align 1:1.
 * Intentionally avoids framer-motion to keep the initial entry bundle minimal.
 */
export function CurtainVeilSurface({
  texture = 'washi',
  forceDark = false,
  className = '',
  hemSlot,
  children,
}: CurtainVeilSurfaceProps) {
  return (
    <div
      data-theme={forceDark ? 'dark' : undefined}
      className={`relative flex flex-col justify-between overflow-hidden bg-tobari-overlay text-tobari-text-primary backdrop-blur-[20px] ${className}`}
    >
      {/* Top rod highlight hairline */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 z-10 h-px bg-tobari-border-strong"
      />

      {/* Fabric pleat & ambient top sheen */}
      <div
        aria-hidden="true"
        className="tobari-curtain-surface pointer-events-none absolute inset-0"
      />

      {/* Tactile SVG craft texture */}
      <WashiTexture className="text-tobari-text-primary" texture={texture} />

      {/* Main curtain content */}
      <div className="relative z-10 flex flex-1 flex-col justify-between">
        {children}
      </div>

      {/* Weighted architectural bottom hem & decorative stitch border */}
      {hemSlot !== undefined && (
        <div className="tobari-curtain-hem relative z-10 shrink-0">
          {hemSlot}
        </div>
      )}
    </div>
  );
}
