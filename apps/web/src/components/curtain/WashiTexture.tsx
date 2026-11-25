import type { CurtainTextureId } from '../../lib/curtainData';

interface WashiTextureProps {
  className?: string;
  texture?: CurtainTextureId;
}

const WASHI_GRAIN_DATA_URI =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='200' height='200'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.82' numOctaves='3' stitchTiles='stitch'/%3E%3CfeColorMatrix type='saturate' values='0'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='0.55'/%3E%3C/svg%3E\")";

const FROSTED_GRAIN_DATA_URI =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='180' height='180'%3E%3Cfilter id='f'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='1.1' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix type='saturate' values='0'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23f)' opacity='0.55'/%3E%3C/svg%3E\")";

/**
 * Pure material-grain & atmospheric light curtain texture overlay (washi / silk / mist / rain_glass).
 * Uses seamless CSS gradients and cached fractalNoise data-URI grain with zero external assets
 * and zero per-frame SVG filter repaints.
 */
export function WashiTexture({ className = '', texture = 'washi' }: WashiTextureProps) {
  if (texture === 'silk') {
    return (
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 overflow-hidden ${className}`}
      >
        {/* Ultra-fine satin micro-weave */}
        <div
          className="absolute inset-0 opacity-[0.045]"
          style={{
            backgroundImage:
              'repeating-linear-gradient(90deg, currentColor 0px, transparent 1px, transparent 3px)',
          }}
        />
        {/* Diagonal lustrous silk light sheen */}
        <div
          className="absolute inset-0"
          style={{
            backgroundImage:
              'linear-gradient(128deg, transparent 18%, rgba(255, 255, 255, 0.055) 42%, transparent 64%, rgba(255, 255, 255, 0.03) 82%, transparent 100%)',
          }}
        />
        {/* Whisper-fine organic grain */}
        <div
          className="absolute inset-0 opacity-[0.04]"
          style={{
            backgroundImage: WASHI_GRAIN_DATA_URI,
            backgroundSize: '200px 200px',
          }}
        />
      </div>
    );
  }

  if (texture === 'mist') {
    return (
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 overflow-hidden ${className}`}
      >
        {/* Soft twilight atmospheric clouds */}
        <div
          className="absolute inset-0 opacity-[0.22]"
          style={{
            backgroundImage:
              'radial-gradient(ellipse 72% 48% at 24% 28%, currentColor 0%, transparent 72%), radial-gradient(ellipse 68% 52% at 78% 66%, currentColor 0%, transparent 75%)',
          }}
        />
        <div
          className="absolute inset-0 opacity-[0.08]"
          style={{
            backgroundImage:
              'linear-gradient(165deg, transparent 10%, currentColor 48%, transparent 88%)',
          }}
        />
        {/* Subtle film grain to prevent gradient banding */}
        <div
          className="absolute inset-0 opacity-[0.04]"
          style={{
            backgroundImage: WASHI_GRAIN_DATA_URI,
            backgroundSize: '200px 200px',
          }}
        />
      </div>
    );
  }

  if (texture === 'rain_glass') {
    return (
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 overflow-hidden ${className}`}
      >
        {/* Soft feathered vertical refraction bands */}
        <div
          className="absolute inset-0 opacity-[0.14]"
          style={{
            backgroundImage:
              'linear-gradient(90deg, transparent 0%, rgba(255, 255, 255, 0.09) 18%, transparent 32%, rgba(255, 255, 255, 0.06) 58%, transparent 74%, rgba(255, 255, 255, 0.08) 90%, transparent 100%)',
          }}
        />
        {/* Matte frosted-glass micro-grain */}
        <div
          className="absolute inset-0 opacity-[0.075]"
          style={{
            backgroundImage: FROSTED_GRAIN_DATA_URI,
            backgroundSize: '180px 180px',
          }}
        />
      </div>
    );
  }

  // Default: washi (生成り和紙)
  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 overflow-hidden ${className}`}
    >
      {/* Diffused shoji-like organic light field */}
      <div
        className="absolute inset-0 opacity-[0.07]"
        style={{
          backgroundImage:
            'radial-gradient(ellipse 75% 55% at 28% 22%, currentColor 0%, transparent 70%), radial-gradient(ellipse 65% 50% at 76% 74%, currentColor 0%, transparent 72%)',
        }}
      />
      {/* Seamless handmade paper micro-grain */}
      <div
        className="absolute inset-0 opacity-[0.075]"
        style={{
          backgroundImage: WASHI_GRAIN_DATA_URI,
          backgroundSize: '200px 200px',
        }}
      />
    </div>
  );
}
