/**
 * Fullscreen analog CRT radio-static welcome screen for Vienna.
 * Combines animated monochrome TV/radio snow, subtle scanlines, an analog FM tuner dial,
 * a warm letterpress paper welcome slip, and a brief Web Audio FM tune-in static sweep on entry.
 */
export class WelcomeScreen {
  private root: HTMLElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private freqEl: HTMLElement;
  private needleEl: HTMLElement;
  private statusEl: HTMLElement;
  private rafId = 0;
  private dismissed = false;
  private reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  private startMs = performance.now();
  private lastNoiseMs = 0;
  private imgData: ImageData;
  private onEnter: () => void;
  private keyHandler: (e: KeyboardEvent) => void;

  constructor(onEnter: () => void) {
    this.onEnter = onEnter;

    this.root = document.createElement('div');
    this.root.className = 'welcome-overlay';
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-modal', 'true');
    this.root.setAttribute('aria-label', 'Welcome to Vienna Cassette Shop');

    this.root.innerHTML = `
      <canvas class="welcome-static-canvas" data-static-canvas></canvas>
      <div class="welcome-scanlines"></div>
      <div class="welcome-vignette"></div>

      <div class="welcome-card">
        <div class="welcome-tape"></div>

        <div class="welcome-meta-row">
          <span class="welcome-chip">● ON AIR · ANALOG FM</span>
          <span class="welcome-freq" data-freq>94.3 MHz</span>
        </div>

        <h1 class="welcome-title">VIENNA</h1>

        <div class="welcome-tuner" aria-hidden="true">
          <div class="tuner-scale">
            <span>88</span><span>92</span><span>96</span><span>100</span><span>104</span><span>108</span>
          </div>
          <div class="tuner-track">
            <div class="tuner-ticks"></div>
            <div class="tuner-needle" data-needle></div>
          </div>
          <div class="tuner-status" data-tuner-status>SIGNAL LOCKED · STEREO HI-FI</div>
        </div>

        <div class="welcome-actions">
          <button type="button" class="btn-primary welcome-enter-btn" data-enter-btn>
            ► Tune In &amp; Enter Shop
          </button>
          <button type="button" class="welcome-mute-link" data-enter-quiet>
            enter quietly (no radio static)
          </button>
        </div>

        <div class="welcome-footer">
          <span>3D RECORD SHOP · FREE LOCAL TAPES · INDEXEDDB</span>
          <span>PRESS ENTER</span>
        </div>
      </div>
    `;

    document.body.appendChild(this.root);

    this.canvas = this.root.querySelector<HTMLCanvasElement>('[data-static-canvas]')!;
    // Lightweight low-res buffer scaled up for authentic crunchy analog CRT static at <1% CPU
    this.canvas.width = 256;
    this.canvas.height = 144;
    this.ctx = this.canvas.getContext('2d')!;
    this.imgData = this.ctx.createImageData(this.canvas.width, this.canvas.height);

    this.freqEl = this.root.querySelector<HTMLElement>('[data-freq]')!;
    this.needleEl = this.root.querySelector<HTMLElement>('[data-needle]')!;
    this.statusEl = this.root.querySelector<HTMLElement>('[data-tuner-status]')!;

    this.root.querySelector('[data-enter-btn]')?.addEventListener('click', () => {
      this.enter(true);
    });
    this.root.querySelector('[data-enter-quiet]')?.addEventListener('click', () => {
      this.enter(false);
    });

    this.keyHandler = (e: KeyboardEvent) => {
      if (this.dismissed) return;
      if (e.key === 'Enter' || e.code === 'Space') {
        e.preventDefault();
        this.enter(true);
      }
    };
    window.addEventListener('keydown', this.keyHandler);

    this.drawNoiseFrame(0);
    this.rafId = requestAnimationFrame((t) => this.tick(t));
  }

  private drawNoiseFrame(tSec: number): void {
    const data = this.imgData.data;
    const w = this.canvas.width;
    const h = this.canvas.height;
    // Soft rolling horizontal sync interference bar
    const bandY = ((tSec * 24) % (h + 36)) - 18;
    let seed = Math.floor(tSec * 1000) ^ 0x9e3779b9;

    for (let y = 0; y < h; y++) {
      const distBand = Math.abs(y - bandY);
      const bandBoost = distBand < 14 ? (1 - distBand / 14) * 34 : 0;
      const scanDim = y % 2 === 0 ? 0.92 : 1.0;

      for (let x = 0; x < w; x++) {
        // Fast xorshift32 PRNG for silky zero-GC snow
        seed ^= seed << 13;
        seed ^= seed >>> 17;
        seed ^= seed << 5;
        const r = (seed >>> 24) & 255;

        // Warm vintage charcoal-amber radio snow (never harsh blinding white)
        const base = Math.min(255, (20 + (r * 0.42) + bandBoost) * scanDim);
        const idx = (y * w + x) * 4;
        data[idx] = Math.min(255, base * 1.06);     // warm R
        data[idx + 1] = Math.min(255, base * 1.01); // warm G
        data[idx + 2] = Math.min(255, base * 0.90); // slightly muted B
        data[idx + 3] = 255;
      }
    }

    this.ctx.putImageData(this.imgData, 0, 0);
  }

  private tick(nowMs: number): void {
    if (this.dismissed) return;
    const tSec = (nowMs - this.startMs) / 1000;

    // 24fps analog static snow (or static grain in reduced-motion mode)
    const interval = this.reducedMotion ? 500 : 42;
    if (nowMs - this.lastNoiseMs >= interval) {
      this.lastNoiseMs = nowMs;
      this.drawNoiseFrame(tSec);
    }

    // Gentle FM radio needle drift around 94.3 MHz ("VIENNA FM")
    const drift = this.reducedMotion ? 0 : Math.sin(tSec * 0.85) * 0.25 + Math.sin(tSec * 2.1) * 0.08;
    const freq = 94.3 + drift;
    const pct = ((freq - 88) / (108 - 88)) * 100;
    this.needleEl.style.left = `${pct.toFixed(2)}%`;
    this.freqEl.textContent = `${freq.toFixed(1)} MHz`;

    this.rafId = requestAnimationFrame((t) => this.tick(t));
  }

  /**
   * Synthesize a short, authentic analog FM radio static sweep -> warm lock tone
   * using Web Audio API (zero external audio files needed!).
   */
  private playRadioTuneInSound(): void {
    try {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AC();
      const now = ctx.currentTime;

      // 1. Short filtered white-noise FM static sweep (0.48s)
      const len = Math.floor(ctx.sampleRate * 0.52);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        ch[i] = (Math.random() * 2 - 1) * 0.55;
      }

      const noise = ctx.createBufferSource();
      noise.buffer = buf;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.setValueAtTime(2.4, now);
      filter.frequency.setValueAtTime(520, now);
      filter.frequency.exponentialRampToValueAtTime(2400, now + 0.28);
      filter.frequency.exponentialRampToValueAtTime(950, now + 0.48);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.001, now);
      nGain.gain.linearRampToValueAtTime(0.16, now + 0.06);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.5);

      noise.connect(filter).connect(nGain).connect(ctx.destination);
      noise.start(now);
      noise.stop(now + 0.52);

      // 2. Warm analog radio station lock-in soft harmonic chime
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(523.25, now + 0.26); // C5 warm lock tone
      osc.frequency.exponentialRampToValueAtTime(659.25, now + 0.34); // gentle glide to E5

      const oGain = ctx.createGain();
      oGain.gain.setValueAtTime(0.0001, now + 0.25);
      oGain.gain.linearRampToValueAtTime(0.065, now + 0.31);
      oGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.72);

      osc.connect(oGain).connect(ctx.destination);
      osc.start(now + 0.25);
      osc.stop(now + 0.75);

      window.setTimeout(() => {
        void ctx.close().catch(() => {});
      }, 900);
    } catch {
      // ignore if audio blocked
    }
  }

  private enter(withSound: boolean): void {
    if (this.dismissed) return;
    this.dismissed = true;
    window.removeEventListener('keydown', this.keyHandler);
    if (this.rafId) cancelAnimationFrame(this.rafId);

    this.statusEl.textContent = 'TUNING IN · OPENING SHOP...';
    if (withSound) this.playRadioTuneInSound();

    this.onEnter();
    this.root.classList.add('leaving');
    window.setTimeout(() => {
      this.root.remove();
    }, 520);
  }

  public destroy(): void {
    this.dismissed = true;
    window.removeEventListener('keydown', this.keyHandler);
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.root.remove();
  }
}
