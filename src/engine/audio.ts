import type { AudioAnalysisFrame } from '../types';

export const BARS = 48;

/**
 * Web Audio API analyzer & playback controller ported from the Python FFT
 * band + spectral-flux beat logic in ascii_beat_poster.py & ascii_beat_poster_fx.py.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private gainNode: GainNode | null = null;
  private sourceNode: MediaElementAudioSourceNode | null = null;
  private videoSourceNode: MediaElementAudioSourceNode | null = null;
  private audioEl: HTMLAudioElement;
  private videoEl: HTMLVideoElement;
  private activeKind: 'audio' | 'video' = 'audio';
  private objectUrl: string | null = null;

  private freqData = new Uint8Array(1024);
  private prevSpec = new Float32Array(1024);
  private barBins: Array<[number, number]> = [];
  private bandBins: Array<[number, number]> = [];

  // Envelope state (fast attack, slow release)
  private smoothBands = new Float32Array(3);
  private smoothBars = new Float32Array(BARS);
  private fluxHistory = new Float32Array(32);
  private fluxIdx = 0;
  private lastBeatMs = 0;
  private peakBand = new Float32Array([0.35, 0.3, 0.25]);
  private volume = 0.85;

  // Ambient synth fallback when previewing a tape without an MP3
  private synthOscs: OscillatorNode[] = [];
  private synthGain: GainNode | null = null;
  private isSynthPlaying = false;
  private synthStartCtxTime = 0;
  private synthDuration = 180;

  public onTimeUpdate?: (currentTime: number, duration: number) => void;
  public onEnded?: () => void;
  public onPlayStateChange?: (playing: boolean) => void;
  public onMediaError?: (message: string) => void;
  public onBufferingChange?: (buffering: boolean) => void;

  constructor() {
    this.audioEl = new Audio();
    this.audioEl.crossOrigin = 'anonymous';
    this.audioEl.preload = 'auto';

    this.videoEl = document.createElement('video');
    this.videoEl.crossOrigin = 'anonymous';
    this.videoEl.preload = 'auto';
    this.videoEl.playsInline = true;
    this.videoEl.muted = false;

    const attachEvents = (el: HTMLMediaElement, kind: 'audio' | 'video') => {
      el.addEventListener('ended', () => {
        if (this.activeKind !== kind) return;
        this.onPlayStateChange?.(false);
        this.onEnded?.();
      });
      el.addEventListener('play', () => {
        if (this.activeKind !== kind) return;
        this.onPlayStateChange?.(true);
      });
      el.addEventListener('pause', () => {
        if (this.activeKind !== kind) return;
        this.onPlayStateChange?.(false);
      });
      el.addEventListener('waiting', () => {
        if (this.activeKind !== kind) return;
        this.onBufferingChange?.(true);
      });
      el.addEventListener('canplay', () => {
        if (this.activeKind !== kind) return;
        this.onBufferingChange?.(false);
      });
      el.addEventListener('error', () => {
        if (this.activeKind !== kind || !el.src) return;
        this.onBufferingChange?.(false);
        this.onPlayStateChange?.(false);
        this.onMediaError?.(
          kind === 'video'
            ? 'Video stream failed to load — check the YouTube link or try another video.'
            : 'Audio file failed to load.'
        );
      });
    };
    attachEvents(this.audioEl, 'audio');
    attachEvents(this.videoEl, 'video');
  }

  /** Unlock AudioContext synchronously during a user click/tap before async loads. */
  public unlock(): void {
    this.ensureContext();
  }

  private get activeMedia(): HTMLMediaElement {
    return this.activeKind === 'video' ? this.videoEl : this.audioEl;
  }

  public getVideoElement(): HTMLVideoElement {
    return this.videoEl;
  }

  public isVideoActive(): boolean {
    return this.activeKind === 'video' && Boolean(this.videoEl.src);
  }

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      this.ctx = new AudioCtx();
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 2048;
      this.analyser.smoothingTimeConstant = 0.4;

      this.gainNode = this.ctx.createGain();
      this.gainNode.gain.value = this.volume;

      this.sourceNode = this.ctx.createMediaElementSource(this.audioEl);
      this.sourceNode.connect(this.analyser);
      this.videoSourceNode = this.ctx.createMediaElementSource(this.videoEl);
      this.videoSourceNode.connect(this.analyser);
      this.analyser.connect(this.gainNode);
      this.gainNode.connect(this.ctx.destination);

      this.freqData = new Uint8Array(this.analyser.frequencyBinCount);
      this.prevSpec = new Float32Array(this.analyser.frequencyBinCount);
      this.buildBins(this.ctx.sampleRate, this.analyser.fftSize);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private buildBins(sampleRate: number, fftSize: number): void {
    const binHz = sampleRate / fftSize;
    const maxBin = fftSize / 2;
    const toBin = (hz: number) =>
      Math.max(0, Math.min(maxBin - 1, Math.round(hz / binHz)));

    // Exact bands from ascii_beat_poster_fx.py: (30, 150), (150, 2000), (2000, 10000)
    this.bandBins = [
      [toBin(30), Math.max(toBin(30) + 1, toBin(150))],
      [toBin(150), Math.max(toBin(150) + 1, toBin(2000))],
      [toBin(2000), Math.max(toBin(2000) + 1, toBin(10000))],
    ];

    // 48 log-spaced bars from 40 Hz to 12000 Hz
    this.barBins = [];
    const minF = Math.log(40);
    const maxF = Math.log(12000);
    for (let i = 0; i < BARS; i++) {
      const f0 = Math.exp(minF + ((maxF - minF) * i) / BARS);
      const f1 = Math.exp(minF + ((maxF - minF) * (i + 1)) / BARS);
      const b0 = toBin(f0);
      const b1 = Math.max(b0 + 1, toBin(f1));
      this.barBins.push([b0, b1]);
    }
  }

  public resetAnalysis(): void {
    this.smoothBands.fill(0);
    this.smoothBars.fill(0);
    this.prevSpec.fill(0);
    this.fluxHistory.fill(0);
    this.peakBand.set([0.35, 0.3, 0.25]);
    this.lastBeatMs = 0;
  }

  public async loadFromUrl(url: string): Promise<boolean> {
    this.stopSynth();
    this.revokeObjectUrl();
    this.audioEl.pause();
    this.videoEl.pause();
    this.videoEl.removeAttribute('src');
    this.activeKind = 'audio';
    this.audioEl.currentTime = 0;
    this.resetAnalysis();

    // Verify file exists before assigning
    try {
      const head = await fetch(url, { method: 'HEAD' });
      if (!head.ok) return false;
      const ct = head.headers.get('content-type') ?? '';
      if (ct.includes('text/html')) return false;
    } catch {
      return false;
    }

    this.audioEl.src = url;
    this.audioEl.load();
    return true;
  }

  public loadFromBlob(blob: Blob): void {
    this.stopSynth();
    this.revokeObjectUrl();
    this.audioEl.pause();
    this.videoEl.pause();
    this.videoEl.removeAttribute('src');
    this.activeKind = 'audio';
    this.audioEl.currentTime = 0;
    this.resetAnalysis();

    this.objectUrl = URL.createObjectURL(blob);
    this.audioEl.src = this.objectUrl;
    this.audioEl.load();
  }

  public loadVideoFromUrl(url: string): void {
    this.stopSynth();
    this.revokeObjectUrl();
    this.audioEl.pause();
    this.audioEl.removeAttribute('src');
    this.videoEl.pause();
    this.activeKind = 'video';
    this.videoEl.currentTime = 0;
    this.resetAnalysis();

    this.videoEl.src = url;
    this.videoEl.load();
  }

  public loadVideoFromBlob(blob: Blob): void {
    this.stopSynth();
    this.revokeObjectUrl();
    this.audioEl.pause();
    this.audioEl.removeAttribute('src');
    this.videoEl.pause();
    this.activeKind = 'video';
    this.videoEl.currentTime = 0;
    this.resetAnalysis();

    this.objectUrl = URL.createObjectURL(blob);
    this.videoEl.src = this.objectUrl;
    this.videoEl.load();
  }

  public clearAudio(): void {
    this.stopSynth();
    this.audioEl.pause();
    this.audioEl.removeAttribute('src');
    this.audioEl.load();
    this.videoEl.pause();
    this.videoEl.removeAttribute('src');
    this.videoEl.load();
    this.activeKind = 'audio';
    this.revokeObjectUrl();
    this.resetAnalysis();
  }

  private revokeObjectUrl(): void {
    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = null;
    }
  }

  public async play(): Promise<void> {
    this.ensureContext();
    if (this.isSynthPlaying) return;
    const media = this.activeMedia;
    if (!media.src) return;
    try {
      await media.play();
    } catch {
      // Autoplay policies may require user gesture; caller handles UI state
    }
  }

  public pause(): void {
    if (this.isSynthPlaying) {
      this.stopSynth();
      this.onPlayStateChange?.(false);
      return;
    }
    this.activeMedia.pause();
  }

  public togglePlay(): void {
    if (this.isPlaying) {
      this.pause();
    } else {
      void this.play();
    }
  }

  public seek(seconds: number): void {
    const media = this.activeMedia;
    if (!Number.isFinite(media.duration) || media.duration <= 0) {
      return;
    }
    media.currentTime = Math.max(
      0,
      Math.min(media.duration - 0.05, seconds)
    );
  }

  public setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.gainNode) {
      this.gainNode.gain.setTargetAtTime(
        this.volume,
        this.ctx?.currentTime ?? 0,
        0.02
      );
    }
  }

  public getVolume(): number {
    return this.volume;
  }

  public get isPlaying(): boolean {
    const media = this.activeMedia;
    return this.isSynthPlaying || (!media.paused && !media.ended && Boolean(media.src));
  }

  public get currentTime(): number {
    if (this.isSynthPlaying && this.ctx) {
      return (this.ctx.currentTime - this.synthStartCtxTime) % this.synthDuration;
    }
    return this.activeMedia.currentTime || 0;
  }

  public get duration(): number {
    if (this.isSynthPlaying) return this.synthDuration;
    const d = this.activeMedia.duration;
    return Number.isFinite(d) && d > 0 ? d : 0;
  }

  public get hasAudio(): boolean {
    return Boolean(this.activeMedia.src) || this.isSynthPlaying;
  }

  /**
   * Subtle tactile cassette deck mechanical clunk (Web Audio synthesized, no external files).
   */
  public playMechanicalClunk(type: 'load' | 'eject' | 'click' = 'load'): void {
    try {
      const ctx = this.ensureContext();
      const now = ctx.currentTime;

      if (type === 'click') {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(920, now);
        osc.frequency.exponentialRampToValueAtTime(180, now + 0.028);
        g.gain.setValueAtTime(0.08 * this.volume, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.03);
        osc.connect(g);
        g.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.032);
        return;
      }

      // Low thud + crisp plastic latch click
      const thud = ctx.createOscillator();
      const thudGain = ctx.createGain();
      thud.type = 'sine';
      thud.frequency.setValueAtTime(type === 'load' ? 145 : 190, now);
      thud.frequency.exponentialRampToValueAtTime(42, now + 0.09);
      thudGain.gain.setValueAtTime(0.18 * this.volume, now);
      thudGain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
      thud.connect(thudGain);
      thudGain.connect(ctx.destination);
      thud.start(now);
      thud.stop(now + 0.11);

      // Latch snap 70ms later
      const snapTime = now + (type === 'load' ? 0.065 : 0.02);
      const bufSize = Math.floor(ctx.sampleRate * 0.035);
      const buf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < bufSize; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufSize * 0.22));
      }
      const noise = ctx.createBufferSource();
      noise.buffer = buf;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = type === 'load' ? 1400 : 2100;
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.12 * this.volume, snapTime);
      noise.connect(filter);
      filter.connect(nGain);
      nGain.connect(ctx.destination);
      noise.start(snapTime);
    } catch {
      // Ignore if audio context not unlocked yet
    }
  }

  /**
   * Vintage wooden playlist box opening foley: brass clasp unlatch + hollow wood lid creak.
   */
  public playBoxOpen(): void {
    try {
      const ctx = this.ensureContext();
      const now = ctx.currentTime;
      const vol = Math.max(0.25, this.volume);

      // 1. Crisp antique brass latch unhook (metallic double-tink)
      for (const [offset, freq, gainAmt] of [
        [0, 2650, 0.08],
        [0.022, 3950, 0.055],
      ] as const) {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now + offset);
        osc.frequency.exponentialRampToValueAtTime(freq * 0.72, now + offset + 0.045);
        g.gain.setValueAtTime(gainAmt * vol, now + offset);
        g.gain.exponentialRampToValueAtTime(0.0008, now + offset + 0.05);
        osc.connect(g).connect(ctx.destination);
        osc.start(now + offset);
        osc.stop(now + offset + 0.055);
      }

      // 2. Soft hollow wooden hinge creak as lid swings up (55ms -> 340ms)
      const creakStart = now + 0.055;
      const creakOsc = ctx.createOscillator();
      creakOsc.type = 'sawtooth';
      creakOsc.frequency.setValueAtTime(240, creakStart);
      creakOsc.frequency.linearRampToValueAtTime(385, creakStart + 0.14);
      creakOsc.frequency.linearRampToValueAtTime(290, creakStart + 0.28);

      const creakFilter = ctx.createBiquadFilter();
      creakFilter.type = 'bandpass';
      creakFilter.frequency.setValueAtTime(620, creakStart);
      creakFilter.frequency.linearRampToValueAtTime(980, creakStart + 0.16);
      creakFilter.Q.value = 5.5;

      const creakGain = ctx.createGain();
      creakGain.gain.setValueAtTime(0.0008, creakStart);
      creakGain.gain.linearRampToValueAtTime(0.042 * vol, creakStart + 0.06);
      creakGain.gain.linearRampToValueAtTime(0.026 * vol, creakStart + 0.19);
      creakGain.gain.exponentialRampToValueAtTime(0.0008, creakStart + 0.3);

      creakOsc.connect(creakFilter).connect(creakGain).connect(ctx.destination);
      creakOsc.start(creakStart);
      creakOsc.stop(creakStart + 0.32);

      // 3. Soft wooden stop knock when lid settles fully open
      const knockAt = now + 0.32;
      const knock = ctx.createOscillator();
      const kGain = ctx.createGain();
      knock.type = 'sine';
      knock.frequency.setValueAtTime(165, knockAt);
      knock.frequency.exponentialRampToValueAtTime(58, knockAt + 0.075);
      kGain.gain.setValueAtTime(0.11 * vol, knockAt);
      kGain.gain.exponentialRampToValueAtTime(0.001, knockAt + 0.085);
      knock.connect(kGain).connect(ctx.destination);
      knock.start(knockAt);
      knock.stop(knockAt + 0.09);
    } catch {
      // ignore if audio locked
    }
  }

  /**
   * Warm wooden box closing thump + brass latch snap.
   */
  public playBoxClose(): void {
    try {
      const ctx = this.ensureContext();
      const now = ctx.currentTime;
      const vol = Math.max(0.25, this.volume);

      const thump = ctx.createOscillator();
      const tGain = ctx.createGain();
      thump.type = 'sine';
      thump.frequency.setValueAtTime(155, now);
      thump.frequency.exponentialRampToValueAtTime(48, now + 0.1);
      tGain.gain.setValueAtTime(0.16 * vol, now);
      tGain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
      thump.connect(tGain).connect(ctx.destination);
      thump.start(now);
      thump.stop(now + 0.12);

      const latchAt = now + 0.065;
      const latch = ctx.createOscillator();
      const lGain = ctx.createGain();
      latch.type = 'triangle';
      latch.frequency.setValueAtTime(3100, latchAt);
      latch.frequency.exponentialRampToValueAtTime(1400, latchAt + 0.032);
      lGain.gain.setValueAtTime(0.065 * vol, latchAt);
      lGain.gain.exponentialRampToValueAtTime(0.001, latchAt + 0.036);
      latch.connect(lGain).connect(ctx.destination);
      latch.start(latchAt);
      latch.stop(latchAt + 0.04);
    } catch {
      // ignore
    }
  }

  /**
   * Tactile cassette dropped/slotted into a wooden box or shelf:
   * brief acrylic slide + warm wooden slot knock + crisp plastic settle click.
   */
  public playCassetteAdded(): void {
    try {
      const ctx = this.ensureContext();
      const now = ctx.currentTime;
      const vol = Math.max(0.25, this.volume);

      // 1. Short acrylic-against-wood glide brush (0..55ms)
      const slideLen = Math.floor(ctx.sampleRate * 0.065);
      const slideBuf = ctx.createBuffer(1, slideLen, ctx.sampleRate);
      const sd = slideBuf.getChannelData(0);
      for (let i = 0; i < slideLen; i++) {
        const env = Math.sin((i / slideLen) * Math.PI);
        sd[i] = (Math.random() * 2 - 1) * env;
      }
      const slide = ctx.createBufferSource();
      slide.buffer = slideBuf;
      const sFilter = ctx.createBiquadFilter();
      sFilter.type = 'bandpass';
      sFilter.frequency.setValueAtTime(1450, now);
      sFilter.frequency.exponentialRampToValueAtTime(2400, now + 0.055);
      sFilter.Q.value = 2.2;
      const sGain = ctx.createGain();
      sGain.gain.setValueAtTime(0.09 * vol, now);
      slide.connect(sFilter).connect(sGain).connect(ctx.destination);
      slide.start(now);

      // 2. Hollow wooden box seat knock at 48ms
      const seatAt = now + 0.048;
      const wood = ctx.createOscillator();
      const wGain = ctx.createGain();
      wood.type = 'sine';
      wood.frequency.setValueAtTime(215, seatAt);
      wood.frequency.exponentialRampToValueAtTime(76, seatAt + 0.075);
      wGain.gain.setValueAtTime(0.17 * vol, seatAt);
      wGain.gain.exponentialRampToValueAtTime(0.001, seatAt + 0.085);
      wood.connect(wGain).connect(ctx.destination);
      wood.start(seatAt);
      wood.stop(seatAt + 0.09);

      // 3. Crisp plastic cassette shell clack + tiny settle tick
      for (const [dt, freq, amp] of [
        [0.052, 1850, 0.095],
        [0.088, 2550, 0.05],
      ] as const) {
        const clk = ctx.createOscillator();
        const cGain = ctx.createGain();
        clk.type = 'triangle';
        clk.frequency.setValueAtTime(freq, now + dt);
        clk.frequency.exponentialRampToValueAtTime(freq * 0.34, now + dt + 0.024);
        cGain.gain.setValueAtTime(amp * vol, now + dt);
        cGain.gain.exponentialRampToValueAtTime(0.0008, now + dt + 0.028);
        clk.connect(cGain).connect(ctx.destination);
        clk.start(now + dt);
        clk.stop(now + dt + 0.03);
      }
    } catch {
      // ignore
    }
  }

  /**
   * Authentic analog cassette reeling / spooling sound when crafting a new tape:
   * DC capstan motor whir + rapid plastic reel sprocket ticks + magnetic tape whisper + stop clunk.
   */
  public playCassetteReeling(durationSec = 1.05): void {
    try {
      const ctx = this.ensureContext();
      const now = ctx.currentTime;
      const vol = Math.max(0.25, this.volume);
      const dur = Math.max(0.35, durationSec);

      // 1. Subtle DC capstan motor whir spinning up then slowing to a stop
      const motor = ctx.createOscillator();
      motor.type = 'triangle';
      motor.frequency.setValueAtTime(145, now);
      motor.frequency.exponentialRampToValueAtTime(295, now + dur * 0.22);
      motor.frequency.setValueAtTime(285, now + dur * 0.78);
      motor.frequency.exponentialRampToValueAtTime(115, now + dur);

      const motorFilter = ctx.createBiquadFilter();
      motorFilter.type = 'lowpass';
      motorFilter.frequency.value = 680;

      const motorGain = ctx.createGain();
      motorGain.gain.setValueAtTime(0.001, now);
      motorGain.gain.linearRampToValueAtTime(0.055 * vol, now + 0.08);
      motorGain.gain.setValueAtTime(0.05 * vol, now + dur * 0.8);
      motorGain.gain.exponentialRampToValueAtTime(0.001, now + dur);

      motor.connect(motorFilter).connect(motorGain).connect(ctx.destination);
      motor.start(now);
      motor.stop(now + dur + 0.02);

      // 2. Silky magnetic tape-over-roller friction hiss
      const hissLen = Math.floor(ctx.sampleRate * dur);
      const hissBuf = ctx.createBuffer(1, hissLen, ctx.sampleRate);
      const hd = hissBuf.getChannelData(0);
      for (let i = 0; i < hissLen; i++) {
        const tNorm = i / hissLen;
        // Subtle periodic reel flutter modulation (~28 Hz)
        const flutter = 0.72 + 0.28 * Math.sin(tNorm * dur * 28 * Math.PI * 2);
        hd[i] = (Math.random() * 2 - 1) * flutter;
      }
      const hiss = ctx.createBufferSource();
      hiss.buffer = hissBuf;
      const hFilter = ctx.createBiquadFilter();
      hFilter.type = 'bandpass';
      hFilter.frequency.setValueAtTime(2400, now);
      hFilter.frequency.linearRampToValueAtTime(3600, now + dur * 0.3);
      hFilter.frequency.linearRampToValueAtTime(1900, now + dur);
      hFilter.Q.value = 1.8;

      const hGain = ctx.createGain();
      hGain.gain.setValueAtTime(0.001, now);
      hGain.gain.linearRampToValueAtTime(0.065 * vol, now + 0.09);
      hGain.gain.setValueAtTime(0.06 * vol, now + dur * 0.82);
      hGain.gain.exponentialRampToValueAtTime(0.001, now + dur);

      hiss.connect(hFilter).connect(hGain).connect(ctx.destination);
      hiss.start(now);

      // 3. Tactile plastic reel-hub sprocket ticks accelerating & decelerating
      let t = 0.03;
      while (t < dur - 0.06) {
        const progress = t / dur;
        // Spin up fast in middle, slow down cleanly near the end
        const speed =
          progress < 0.2
            ? 0.55 + (progress / 0.2) * 0.45
            : progress > 0.78
              ? 1.0 - ((progress - 0.78) / 0.22) * 0.62
              : 1.0;
        const step = 0.026 / Math.max(0.32, speed);

        const tick = ctx.createOscillator();
        const tGain = ctx.createGain();
        tick.type = 'square';
        tick.frequency.setValueAtTime(1150 + speed * 520, now + t);
        tick.frequency.exponentialRampToValueAtTime(420, now + t + 0.011);
        tGain.gain.setValueAtTime(0.024 * vol * speed, now + t);
        tGain.gain.exponentialRampToValueAtTime(0.0005, now + t + 0.013);
        tick.connect(tGain).connect(ctx.destination);
        tick.start(now + t);
        tick.stop(now + t + 0.014);

        t += step;
      }

      // 4. Crisp mechanical reel-brake stop clunk when tape finishes spooling
      const stopAt = now + dur - 0.02;
      const stopThud = ctx.createOscillator();
      const sGain = ctx.createGain();
      stopThud.type = 'sine';
      stopThud.frequency.setValueAtTime(150, stopAt);
      stopThud.frequency.exponentialRampToValueAtTime(52, stopAt + 0.07);
      sGain.gain.setValueAtTime(0.14 * vol, stopAt);
      sGain.gain.exponentialRampToValueAtTime(0.001, stopAt + 0.08);
      stopThud.connect(sGain).connect(ctx.destination);
      stopThud.start(stopAt);
      stopThud.stop(stopAt + 0.085);
    } catch {
      // ignore
    }
  }

  private lastDetentMs = 0;

  /**
   * Subtle tactile UI button click:
   *  - 'paper'  : warm analog cardstock/typewriter tap for paper menus
   *  - 'linux'  : crisp retro X11 / terminal key blip for the Linux Screen FX menu
   *  - 'switch' : mechanical cassette-deck micro-switch click
   */
  public playUiClick(style: 'paper' | 'linux' | 'switch' = 'paper'): void {
    try {
      const ctx = this.ensureContext();
      const now = ctx.currentTime;
      const vol = Math.max(0.35, this.volume);

      if (style === 'linux') {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'square';
        osc.frequency.setValueAtTime(1520, now);
        osc.frequency.exponentialRampToValueAtTime(880, now + 0.02);
        g.gain.setValueAtTime(0.065 * vol, now);
        g.gain.exponentialRampToValueAtTime(0.0008, now + 0.024);
        osc.connect(g).connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.026);
        return;
      }

      // Crisp short transient noise + tactile pitched body
      const len = Math.floor(ctx.sampleRate * 0.022);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.25));
      }
      const n = ctx.createBufferSource();
      n.buffer = buf;
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = style === 'switch' ? 2400 : 1750;
      f.Q.value = 1.6;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime((style === 'switch' ? 0.13 : 0.095) * vol, now);
      n.connect(f).connect(ng).connect(ctx.destination);
      n.start(now);

      const body = ctx.createOscillator();
      const bg = ctx.createGain();
      body.type = 'triangle';
      body.frequency.setValueAtTime(style === 'switch' ? 920 : 660, now);
      body.frequency.exponentialRampToValueAtTime(style === 'switch' ? 230 : 200, now + 0.022);
      bg.gain.setValueAtTime((style === 'switch' ? 0.12 : 0.085) * vol, now);
      bg.gain.exponentialRampToValueAtTime(0.0008, now + 0.026);
      body.connect(bg).connect(ctx.destination);
      body.start(now);
      body.stop(now + 0.028);
    } catch {
      // ignore if audio locked
    }
  }

  /**
   * Authentic physical cassette-deck transport button mechanics:
   *  - 'play'  : weighty key press latch-down + brief capstan motor catch
   *  - 'pause' : crisp spring-loaded key pop-up release
   *  - 'eject' : heavy spring ka-chunk + bay door flip
   */
  public playDeckButton(action: 'play' | 'pause' | 'eject'): void {
    try {
      const ctx = this.ensureContext();
      const now = ctx.currentTime;
      const vol = Math.max(0.35, this.volume);

      if (action === 'play') {
        // Mechanical latch down thump
        const thump = ctx.createOscillator();
        const tg = ctx.createGain();
        thump.type = 'sine';
        thump.frequency.setValueAtTime(195, now);
        thump.frequency.exponentialRampToValueAtTime(56, now + 0.07);
        tg.gain.setValueAtTime(0.22 * vol, now);
        tg.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
        thump.connect(tg).connect(ctx.destination);
        thump.start(now);
        thump.stop(now + 0.085);

        // Crisp latch engagement click 24ms in
        const clk = ctx.createOscillator();
        const cg = ctx.createGain();
        clk.type = 'triangle';
        clk.frequency.setValueAtTime(1650, now + 0.024);
        clk.frequency.exponentialRampToValueAtTime(540, now + 0.048);
        cg.gain.setValueAtTime(0.13 * vol, now + 0.024);
        cg.gain.exponentialRampToValueAtTime(0.0008, now + 0.052);
        clk.connect(cg).connect(ctx.destination);
        clk.start(now + 0.024);
        clk.stop(now + 0.056);

        // Brief 65ms capstan roller spin-up hum
        const motor = ctx.createOscillator();
        const mg = ctx.createGain();
        motor.type = 'triangle';
        motor.frequency.setValueAtTime(120, now + 0.03);
        motor.frequency.exponentialRampToValueAtTime(240, now + 0.11);
        mg.gain.setValueAtTime(0.001, now + 0.03);
        mg.gain.linearRampToValueAtTime(0.045 * vol, now + 0.055);
        mg.gain.exponentialRampToValueAtTime(0.0008, now + 0.12);
        motor.connect(mg).connect(ctx.destination);
        motor.start(now + 0.03);
        motor.stop(now + 0.13);
        return;
      }

      if (action === 'pause') {
        // Spring-loaded pop-up release: higher crisp click -> light upward spring snap
        const pop = ctx.createOscillator();
        const pg = ctx.createGain();
        pop.type = 'triangle';
        pop.frequency.setValueAtTime(1280, now);
        pop.frequency.exponentialRampToValueAtTime(2150, now + 0.024);
        pg.gain.setValueAtTime(0.14 * vol, now);
        pg.gain.exponentialRampToValueAtTime(0.001, now + 0.032);
        pop.connect(pg).connect(ctx.destination);
        pop.start(now);
        pop.stop(now + 0.036);

        const body = ctx.createOscillator();
        const bg = ctx.createGain();
        body.type = 'sine';
        body.frequency.setValueAtTime(250, now + 0.012);
        body.frequency.exponentialRampToValueAtTime(92, now + 0.058);
        bg.gain.setValueAtTime(0.14 * vol, now + 0.012);
        bg.gain.exponentialRampToValueAtTime(0.001, now + 0.064);
        body.connect(bg).connect(ctx.destination);
        body.start(now + 0.012);
        body.stop(now + 0.068);
        return;
      }

      // 'eject': crisp spring release + double plastic door ka-chunk
      this.playMechanicalClunk('eject');
      const flip = ctx.createOscillator();
      const fg = ctx.createGain();
      flip.type = 'triangle';
      flip.frequency.setValueAtTime(1180, now + 0.065);
      flip.frequency.exponentialRampToValueAtTime(420, now + 0.115);
      fg.gain.setValueAtTime(0.11 * vol, now + 0.065);
      fg.gain.exponentialRampToValueAtTime(0.001, now + 0.125);
      flip.connect(fg).connect(ctx.destination);
      flip.start(now + 0.065);
      flip.stop(now + 0.13);
    } catch {
      // ignore
    }
  }

  /**
   * Analog rocker toggle switch sound (rising click for ON, deeper click for OFF).
   */
  public playToggleSwitch(turnedOn: boolean): void {
    try {
      const ctx = this.ensureContext();
      const now = ctx.currentTime;
      const vol = Math.max(0.32, this.volume);

      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      if (turnedOn) {
        osc.frequency.setValueAtTime(760, now);
        osc.frequency.exponentialRampToValueAtTime(1420, now + 0.026);
      } else {
        osc.frequency.setValueAtTime(1120, now);
        osc.frequency.exponentialRampToValueAtTime(520, now + 0.028);
      }
      g.gain.setValueAtTime(0.11 * vol, now);
      g.gain.exponentialRampToValueAtTime(0.0008, now + 0.032);
      osc.connect(g).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.035);
    } catch {
      // ignore
    }
  }

  /**
   * Subtle rotary knob / slider detent tick (throttled so dragging feels silky, not buzzy).
   */
  public playDetentTick(): void {
    const tMs = performance.now();
    if (tMs - this.lastDetentMs < 55) return;
    this.lastDetentMs = tMs;
    try {
      const ctx = this.ensureContext();
      const now = ctx.currentTime;
      const vol = Math.max(0.28, this.volume);
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(1350, now);
      osc.frequency.exponentialRampToValueAtTime(480, now + 0.012);
      g.gain.setValueAtTime(0.048 * vol, now);
      g.gain.exponentialRampToValueAtTime(0.0006, now + 0.015);
      osc.connect(g).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.018);
    } catch {
      // ignore
    }
  }

  /**
   * Soft curved CRT glass finger-tap + faint electrostatic ping for shockwave clicks.
   */
  public playCrtTap(): void {
    try {
      const ctx = this.ensureContext();
      const now = ctx.currentTime;
      const vol = Math.max(0.28, this.volume);

      const tap = ctx.createOscillator();
      const tg = ctx.createGain();
      tap.type = 'sine';
      tap.frequency.setValueAtTime(420, now);
      tap.frequency.exponentialRampToValueAtTime(140, now + 0.045);
      tg.gain.setValueAtTime(0.12 * vol, now);
      tg.gain.exponentialRampToValueAtTime(0.0008, now + 0.052);
      tap.connect(tg).connect(ctx.destination);
      tap.start(now);
      tap.stop(now + 0.056);

      const ping = ctx.createOscillator();
      const pg = ctx.createGain();
      ping.type = 'sine';
      ping.frequency.setValueAtTime(2200, now);
      ping.frequency.exponentialRampToValueAtTime(1650, now + 0.08);
      pg.gain.setValueAtTime(0.028 * vol, now);
      pg.gain.exponentialRampToValueAtTime(0.0005, now + 0.085);
      ping.connect(pg).connect(ctx.destination);
      ping.start(now);
      ping.stop(now + 0.09);
    } catch {
      // ignore
    }
  }

  /**
   * Paper crumple / low discard thud when deleting a custom tape or playlist box.
   */
  public playDeleteSfx(): void {
    try {
      const ctx = this.ensureContext();
      const now = ctx.currentTime;
      const vol = Math.max(0.3, this.volume);

      const len = Math.floor(ctx.sampleRate * 0.14);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.45));
      }
      const n = ctx.createBufferSource();
      n.buffer = buf;
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.setValueAtTime(1400, now);
      f.frequency.exponentialRampToValueAtTime(480, now + 0.13);
      f.Q.value = 1.4;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.11 * vol, now);
      n.connect(f).connect(ng).connect(ctx.destination);
      n.start(now);

      const thud = ctx.createOscillator();
      const tg = ctx.createGain();
      thud.type = 'sine';
      thud.frequency.setValueAtTime(140, now + 0.03);
      thud.frequency.exponentialRampToValueAtTime(46, now + 0.13);
      tg.gain.setValueAtTime(0.14 * vol, now + 0.03);
      tg.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      thud.connect(tg).connect(ctx.destination);
      thud.start(now + 0.03);
      thud.stop(now + 0.145);
    } catch {
      // ignore
    }
  }

  /**
   * Analog cassette fast-forward ('fwd') or rewind ('rew') scrub sound
   * when seeking along the track bar or skipping forward/backward.
   */
  public playTapeScrub(direction: 'fwd' | 'rew'): void {
    try {
      const ctx = this.ensureContext();
      const now = ctx.currentTime;
      const vol = Math.max(0.25, this.volume);
      const dur = 0.27;
      const isFwd = direction === 'fwd';

      // 1. Pitched sped-up tape spool zip (rising for FF, descending reverse-warble for REW)
      const whir = ctx.createOscillator();
      whir.type = 'sawtooth';
      if (isFwd) {
        whir.frequency.setValueAtTime(480, now);
        whir.frequency.exponentialRampToValueAtTime(1780, now + dur * 0.62);
        whir.frequency.exponentialRampToValueAtTime(1120, now + dur);
      } else {
        whir.frequency.setValueAtTime(1620, now);
        whir.frequency.exponentialRampToValueAtTime(430, now + dur * 0.68);
        whir.frequency.exponentialRampToValueAtTime(640, now + dur);
      }
      const wFilter = ctx.createBiquadFilter();
      wFilter.type = 'bandpass';
      wFilter.frequency.setValueAtTime(isFwd ? 1600 : 1150, now);
      wFilter.Q.value = 2.6;

      const wGain = ctx.createGain();
      wGain.gain.setValueAtTime(0.001, now);
      wGain.gain.linearRampToValueAtTime(0.052 * vol, now + 0.03);
      wGain.gain.exponentialRampToValueAtTime(0.001, now + dur);

      whir.connect(wFilter).connect(wGain).connect(ctx.destination);
      whir.start(now);
      whir.stop(now + dur + 0.02);

      // 2. High-speed tape-over-head hiss burst
      const hLen = Math.floor(ctx.sampleRate * dur);
      const hBuf = ctx.createBuffer(1, hLen, ctx.sampleRate);
      const hd = hBuf.getChannelData(0);
      for (let i = 0; i < hLen; i++) {
        const env = Math.sin((i / hLen) * Math.PI);
        hd[i] = (Math.random() * 2 - 1) * env;
      }
      const hiss = ctx.createBufferSource();
      hiss.buffer = hBuf;
      const hFilter = ctx.createBiquadFilter();
      hFilter.type = 'bandpass';
      hFilter.frequency.setValueAtTime(isFwd ? 2600 : 3800, now);
      hFilter.frequency.exponentialRampToValueAtTime(isFwd ? 4200 : 1900, now + dur);
      hFilter.Q.value = 1.9;
      const hGain = ctx.createGain();
      hGain.gain.setValueAtTime(0.08 * vol, now);
      hiss.connect(hFilter).connect(hGain).connect(ctx.destination);
      hiss.start(now);

      // 3. Rapid reel sprocket clicks (5 brisk pulses) + mechanical brake stop
      for (let i = 0; i < 5; i++) {
        const at = now + 0.02 + i * 0.042;
        const tOsc = ctx.createOscillator();
        const tGain = ctx.createGain();
        tOsc.type = 'triangle';
        const f0 = isFwd ? 1100 + i * 160 : 1750 - i * 165;
        tOsc.frequency.setValueAtTime(f0, at);
        tOsc.frequency.exponentialRampToValueAtTime(f0 * 0.45, at + 0.015);
        tGain.gain.setValueAtTime(0.035 * vol, at);
        tGain.gain.exponentialRampToValueAtTime(0.0006, at + 0.018);
        tOsc.connect(tGain).connect(ctx.destination);
        tOsc.start(at);
        tOsc.stop(at + 0.02);
      }

      // Crisp mechanical stop snap
      const stopAt = now + dur - 0.02;
      const snap = ctx.createOscillator();
      const sGain = ctx.createGain();
      snap.type = 'sine';
      snap.frequency.setValueAtTime(175, stopAt);
      snap.frequency.exponentialRampToValueAtTime(58, stopAt + 0.045);
      sGain.gain.setValueAtTime(0.095 * vol, stopAt);
      sGain.gain.exponentialRampToValueAtTime(0.001, stopAt + 0.05);
      snap.connect(sGain).connect(ctx.destination);
      snap.start(stopAt);
      snap.stop(stopAt + 0.055);
    } catch {
      // ignore
    }
  }

  /**
   * Vintage brass pull-chain lamp switch foley: tiny bead-chain jingle + crisp toggle snap.
   */
  public playLampSwitch(isOn: boolean): void {
    try {
      const ctx = this.ensureContext();
      const now = ctx.currentTime;
      const vol = Math.max(0.35, this.volume);

      // 1. Delicate brass pull-chain bead clink (2 tiny metallic ticks)
      for (let i = 0; i < 2; i++) {
        const at = now + i * 0.022;
        const bead = ctx.createOscillator();
        const bGain = ctx.createGain();
        bead.type = 'sine';
        bead.frequency.setValueAtTime(3400 + i * 620, at);
        bead.frequency.exponentialRampToValueAtTime(1900, at + 0.016);
        bGain.gain.setValueAtTime(0.022 * vol, at);
        bGain.gain.exponentialRampToValueAtTime(0.0005, at + 0.018);
        bead.connect(bGain).connect(ctx.destination);
        bead.start(at);
        bead.stop(at + 0.02);
      }

      // 2. Crisp mechanical rotary pull-switch click inside the socket
      const clickAt = now + 0.035;
      const len = Math.floor(ctx.sampleRate * 0.026);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.0045));
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = isOn ? 2350 : 1480;
      bp.Q.value = 2.6;
      const cGain = ctx.createGain();
      cGain.gain.setValueAtTime(0.24 * vol, clickAt);
      src.connect(bp).connect(cGain).connect(ctx.destination);
      src.start(clickAt);

      // 3. Tiny resonant socket body thump
      const body = ctx.createOscillator();
      const bodyGain = ctx.createGain();
      body.type = 'triangle';
      body.frequency.setValueAtTime(isOn ? 520 : 340, clickAt);
      body.frequency.exponentialRampToValueAtTime(115, clickAt + 0.032);
      bodyGain.gain.setValueAtTime(0.09 * vol, clickAt);
      bodyGain.gain.exponentialRampToValueAtTime(0.0008, clickAt + 0.035);
      body.connect(bodyGain).connect(ctx.destination);
      body.start(clickAt);
      body.stop(clickAt + 0.038);
    } catch {
      // ignore
    }
  }

  public stopSynth(): void {
    for (const o of this.synthOscs) {
      try {
        o.stop();
        o.disconnect();
      } catch {
        // ignore
      }
    }
    this.synthOscs = [];
    if (this.synthGain) {
      try {
        this.synthGain.disconnect();
      } catch {
        // ignore
      }
      this.synthGain = null;
    }
    this.isSynthPlaying = false;
  }

  /**
   * Sample current FFT into [bass, mid, treble], 48 spectrum bars, energy, and beat onset.
   */
  public sample(nowMs: number): AudioAnalysisFrame {
    if (!this.analyser || !this.isPlaying) {
      // Gentle decay when paused
      for (let i = 0; i < 3; i++) this.smoothBands[i] *= 0.88;
      for (let i = 0; i < BARS; i++) this.smoothBars[i] *= 0.9;
      return {
        bass: this.smoothBands[0],
        mid: this.smoothBands[1],
        treble: this.smoothBands[2],
        energy: 0.2,
        bars: this.smoothBars,
        beatStrength: 0,
      };
    }

    this.analyser.getByteFrequencyData(this.freqData);

    // 1. Compute raw 3 bands
    const rawBands = [0, 0, 0];
    for (let b = 0; b < 3; b++) {
      const [start, end] = this.bandBins[b];
      let sum = 0;
      for (let i = start; i < end; i++) {
        sum += this.freqData[i] / 255;
      }
      const mean = sum / Math.max(1, end - start);
      // Adaptive 95th-percentile-like tracking
      this.peakBand[b] = Math.max(mean, this.peakBand[b] * 0.996, 0.15);
      rawBands[b] = Math.min(1, mean / this.peakBand[b]);
    }

    // Fast attack, slow release (0.86 matches Python)
    for (let i = 0; i < 3; i++) {
      this.smoothBands[i] = Math.max(rawBands[i], this.smoothBands[i] * 0.86);
    }

    // 2. Compute 48 log-spaced bars
    for (let b = 0; b < BARS; b++) {
      const [start, end] = this.barBins[b];
      let sum = 0;
      for (let i = start; i < end; i++) {
        sum += this.freqData[i] / 255;
      }
      const mean = Math.sqrt(Math.min(1, (sum / Math.max(1, end - start)) * 1.45));
      this.smoothBars[b] = Math.max(mean, this.smoothBars[b] * 0.9);
    }

    // 3. Real-time spectral flux beat detection (ported from detect_beats)
    const bassEnd = this.bandBins[0][1];
    const broadEnd = this.bandBins[2][1];
    let bassFlux = 0;
    let broadFlux = 0;
    for (let i = 1; i < broadEnd; i++) {
      const val = this.freqData[i] / 255;
      const diff = Math.max(0, val - this.prevSpec[i]);
      if (i <= bassEnd) bassFlux += diff;
      broadFlux += diff;
      this.prevSpec[i] = val;
    }
    const flux =
      (bassFlux / Math.max(1, bassEnd)) * 2.5 +
      broadFlux / Math.max(1, broadEnd);

    this.fluxHistory[this.fluxIdx] = flux;
    this.fluxIdx = (this.fluxIdx + 1) % this.fluxHistory.length;

    let meanFlux = 0;
    for (let i = 0; i < this.fluxHistory.length; i++) {
      meanFlux += this.fluxHistory[i];
    }
    meanFlux /= this.fluxHistory.length;

    let beatStrength = 0;
    const minGapMs = 220;
    if (
      flux > meanFlux * 1.48 + 0.045 &&
      nowMs - this.lastBeatMs > minGapMs
    ) {
      this.lastBeatMs = nowMs;
      beatStrength = Math.min(1.0, Math.max(0.3, flux / (meanFlux * 2.6 + 0.08)));
    }

    const energy = Math.min(
      1.5,
      this.smoothBands[0] * 0.5 +
        this.smoothBands[1] * 0.35 +
        this.smoothBands[2] * 0.25
    );

    return {
      bass: this.smoothBands[0],
      mid: this.smoothBands[1],
      treble: this.smoothBands[2],
      energy,
      bars: this.smoothBars,
      beatStrength,
    };
  }
}
