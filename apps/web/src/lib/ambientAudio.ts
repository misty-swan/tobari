import type { AmbientSoundId } from './curtainData.ts';

interface ActiveSoundGraph {
  id: Exclude<AmbientSoundId, 'none'>;
  ctx: AudioContext;
  masterGain: GainNode;
  stopNodes: Array<() => void>;
}

let activeGraph: ActiveSoundGraph | null = null;

export function isAmbientAudioSupported(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  return Boolean(
    window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext,
  );
}

function resolveAudioContextCtor(): typeof AudioContext | null {
  if (typeof window === 'undefined') {
    return null;
  }
  return (
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext ||
    null
  );
}

function createNoiseBuffer(ctx: AudioContext, seconds: number, pink: boolean): AudioBuffer {
  const length = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const channel = buffer.getChannelData(0);

  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  for (let i = 0; i < length; i += 1) {
    const white = Math.random() * 2 - 1;
    if (pink) {
      b0 = 0.99765 * b0 + white * 0.099046;
      b1 = 0.963 * b1 + white * 0.2965164;
      b2 = 0.57 * b2 + white * 1.0526913;
      channel[i] = (b0 + b1 + b2 + white * 0.1848) * 0.16;
    } else {
      channel[i] = white * 0.35;
    }
  }
  return buffer;
}

export function stopAmbientSound(): void {
  const current = activeGraph;
  activeGraph = null;
  if (!current) {
    return;
  }

  try {
    const now = current.ctx.currentTime;
    current.masterGain.gain.cancelScheduledValues(now);
    current.masterGain.gain.setValueAtTime(current.masterGain.gain.value, now);
    current.masterGain.gain.linearRampToValueAtTime(0.0001, now + 0.5);
  } catch {
    // Ignore audio context state errors on teardown.
  }

  window.setTimeout(() => {
    current.stopNodes.forEach((fn) => {
      try {
        fn();
      } catch {
        // Ignore already stopped nodes.
      }
    });
    void current.ctx.close().catch(() => {});
  }, 600);
}

export function startAmbientSound(id: AmbientSoundId): void {
  if (id === 'none') {
    stopAmbientSound();
    return;
  }

  if (activeGraph?.id === id) {
    return;
  }

  stopAmbientSound();

  const AudioCtx = resolveAudioContextCtor();
  if (!AudioCtx) {
    return;
  }

  try {
    const ctx = new AudioCtx();
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const masterGain = ctx.createGain();
    const now = ctx.currentTime;
    masterGain.gain.setValueAtTime(0.0001, now);
    masterGain.gain.linearRampToValueAtTime(0.14, now + 0.8);
    masterGain.connect(ctx.destination);

    const stopNodes: Array<() => void> = [];

    if (id === 'night_rain') {
      const source = ctx.createBufferSource();
      source.buffer = createNoiseBuffer(ctx, 4, true);
      source.loop = true;

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1150, now);
      filter.Q.setValueAtTime(0.5, now);

      source.connect(filter);
      filter.connect(masterGain);
      source.start(now);
      stopNodes.push(() => source.stop());
    } else if (id === 'deep_wind') {
      const source = ctx.createBufferSource();
      source.buffer = createNoiseBuffer(ctx, 5, true);
      source.loop = true;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(260, now);
      filter.Q.setValueAtTime(1.4, now);

      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(0.09, now);
      lfoGain.gain.setValueAtTime(95, now);
      lfo.connect(lfoGain);
      lfoGain.connect(filter.frequency);

      source.connect(filter);
      filter.connect(masterGain);
      source.start(now);
      lfo.start(now);
      stopNodes.push(
        () => source.stop(),
        () => lfo.stop(),
      );
    } else {
      // quiet_bowl: serene harmonic drone with gentle shimmer
      const freqs = [174.61, 261.63, 349.23];
      freqs.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const voiceGain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now);
        voiceGain.gain.setValueAtTime(idx === 0 ? 0.35 : 0.14, now);
        osc.connect(voiceGain);
        voiceGain.connect(masterGain);
        osc.start(now);
        stopNodes.push(() => osc.stop());
      });
    }

    activeGraph = {
      id,
      ctx,
      masterGain,
      stopNodes,
    };
  } catch {
    // Fail silently if Web Audio is unavailable or blocked.
  }
}
