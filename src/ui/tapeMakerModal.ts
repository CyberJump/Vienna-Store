import { SHELL_COLORS, SHELL_COLOR_LIST } from '../data/catalog';
import { saveCustomTape } from '../data/storage';
import {
  gridToPreviewText,
  imageToAsciiGrid,
  loadImageFromBlobOrUrl,
} from '../engine/ascii';
import { fetchLrclibLyrics } from '../engine/lrc';
import type { ShellColorId, TapeItem } from '../types';

export interface TapeMakerCallbacks {
  onCreated: (tape: TapeItem) => void;
}

type MakerMode = 'audio' | 'video';

interface YtFetchedInfo {
  videoId: string;
  rawTitle: string;
  title: string;
  artist: string;
  duration: number;
  year?: string;
  thumbnailUrl: string;
  streamUrl: string;
}

export class TapeMakerModal {
  private overlay: HTMLElement;
  private form!: HTMLFormElement;
  private mode: MakerMode = 'audio';

  private audioFile: File | null = null;
  private videoFile: File | null = null;
  private posterFile: File | null = null;
  private fetchedPosterBlob: Blob | null = null;
  private lrcFileText: string | null = null;
  private ytInfo: YtFetchedInfo | null = null;
  private ytBackendAvailable = true;
  private selectedColor: ShellColorId = 'amber';
  private callbacks: TapeMakerCallbacks;

  constructor(callbacks: TapeMakerCallbacks) {
    this.callbacks = callbacks;
    this.overlay = document.createElement('div');
    this.overlay.className = 'modal-backdrop hidden';
    this.overlay.setAttribute('role', 'dialog');
    this.overlay.setAttribute('aria-modal', 'true');
    this.overlay.setAttribute('aria-label', 'Make a Custom Cassette Tape');
    this.renderShell();
    document.body.appendChild(this.overlay);
    void this.checkYtHealth();
  }

  private async checkYtHealth(): Promise<void> {
    try {
      const res = await fetch('/api/yt/health');
      if (res.ok) {
        const data = (await res.json()) as { available?: boolean };
        this.ytBackendAvailable = Boolean(data.available);
      } else {
        this.ytBackendAvailable = false;
      }
    } catch {
      this.ytBackendAvailable = false;
    }
    this.updateYtStatusNote();
  }

  private updateYtStatusNote(): void {
    const note = this.overlay.querySelector<HTMLElement>('[data-yt-health]');
    if (!note) return;
    if (this.ytBackendAvailable) {
      note.textContent = 'YouTube companion active — paste any YouTube URL for live ASCII video + lyrics.';
      note.classList.remove('warn');
    } else {
      note.textContent =
        'YouTube companion offline (static mode) — upload a local .mp4 / .webm video below, or run the local dev server with yt-dlp.';
      note.classList.add('warn');
    }
  }

  private renderShell(): void {
    this.overlay.innerHTML = `
      <div class="modal-card">
        <header class="modal-header">
          <div>
            <p class="eyebrow">RECORDING BOOTH</p>
            <h2>Make Your Own Tape</h2>
          </div>
          <button type="button" class="icon-btn" data-close aria-label="Close">✕</button>
        </header>

        <div class="maker-tabs" data-maker-tabs>
          <button type="button" class="maker-tab active" data-mode="audio">Audio Tape (MP3)</button>
          <button type="button" class="maker-tab" data-mode="video">YouTube / Video ASCII</button>
        </div>

        <form class="maker-form" novalidate>
          <div class="maker-grid">
            <div class="maker-fields">
              <!-- Audio-only fields -->
              <div data-audio-section>
                <label class="field">
                  <span>Audio file (MP3, WAV, M4A, OGG) *</span>
                  <input type="file" name="audio" accept="audio/*" />
                </label>
              </div>

              <!-- YouTube / Video fields -->
              <div data-video-section class="hidden">
                <p class="yt-health-note" data-yt-health>Checking YouTube companion...</p>
                <div class="field">
                  <span>YouTube video link</span>
                  <div class="yt-input-row">
                    <input
                      type="url"
                      name="ytUrl"
                      placeholder="https://www.youtube.com/watch?v=..."
                      autocomplete="off"
                    />
                    <button type="button" class="btn-primary" data-yt-fetch>Fetch</button>
                  </div>
                </div>
                <div class="or-divider"><span>or use a local video file (works offline / static)</span></div>
                <label class="field">
                  <span>Local video file (MP4, WebM)</span>
                  <input type="file" name="video" accept="video/*" />
                </label>
              </div>

              <div class="field-row">
                <label class="field">
                  <span>Song name *</span>
                  <input type="text" name="title" placeholder="e.g. Vienna" maxlength="64" required />
                </label>
                <label class="field">
                  <span>Artist <em class="muted">(optional, helps lyrics)</em></span>
                  <input type="text" name="artist" placeholder="e.g. Billy Joel" maxlength="64" />
                </label>
              </div>

              <label class="field" data-poster-field>
                <span data-poster-label>Poster image (PNG, JPG, WebP) *</span>
                <input type="file" name="poster" accept="image/*" />
              </label>

              <div class="field">
                <span>Cassette shell colour</span>
                <div class="swatch-row" data-swatches>
                  ${SHELL_COLOR_LIST.map(
                    (c) => `
                    <button
                      type="button"
                      class="swatch-btn ${c.id === this.selectedColor ? 'active' : ''}"
                      data-color="${c.id}"
                      title="${c.name}"
                      style="--swatch:${c.body}; --swatch-accent:${c.accent};"
                    >
                      <span class="swatch-dot"></span>
                      <span class="swatch-name">${c.name.split(' ')[0]}</span>
                    </button>
                  `
                  ).join('')}
                </div>
              </div>

              <label class="field">
                <span>Synced lyrics (.lrc) <em class="muted">(optional — auto-fetched from LRCLIB or YouTube captions)</em></span>
                <input type="file" name="lrc" accept=".lrc,text/plain" />
              </label>
            </div>

            <div class="maker-preview-col">
              <div class="preview-cassette" data-cassette-preview>
                <div class="preview-label">
                  <span class="preview-side" data-prev-side>MY TAPE · SIDE A</span>
                  <strong data-prev-title>UNTITLED TAPE</strong>
                  <small data-prev-artist>CUSTOM RECORDING</small>
                </div>
                <div class="preview-window">
                  <span class="mini-reel"></span>
                  <span class="mini-reel"></span>
                </div>
              </div>

              <div class="ascii-preview-box">
                <div class="ascii-preview-header">CRT ASCII PREVIEW</div>
                <pre class="ascii-preview-pre" data-ascii-preview>Choose a poster or fetch a YouTube
video to preview its ASCII map...</pre>
              </div>
            </div>
          </div>

          <p class="maker-notice">
            Saved locally in your browser (IndexedDB). Audio &amp; local videos never leave your device — YouTube links stream via your local companion server.
          </p>

          <p class="maker-error hidden" data-error></p>

          <footer class="modal-footer">
            <button type="button" class="btn-ghost" data-close>Cancel</button>
            <button type="submit" class="btn-primary" data-submit>Record to My Tapes</button>
          </footer>
        </form>
      </div>
    `;

    this.form = this.overlay.querySelector('form')!;
    this.updateCassettePreview();

    this.overlay.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      if (target === this.overlay || target.closest('[data-close]')) {
        this.close();
      }
    });

    // Mode tabs
    this.overlay.querySelector('[data-maker-tabs]')?.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-mode]');
      if (!btn) return;
      this.setMode(btn.dataset.mode as MakerMode);
    });

    const titleInput = this.form.querySelector<HTMLInputElement>('input[name="title"]')!;
    const artistInput = this.form.querySelector<HTMLInputElement>('input[name="artist"]')!;
    const audioInput = this.form.querySelector<HTMLInputElement>('input[name="audio"]')!;
    const videoInput = this.form.querySelector<HTMLInputElement>('input[name="video"]')!;
    const ytInput = this.form.querySelector<HTMLInputElement>('input[name="ytUrl"]')!;
    const posterInput = this.form.querySelector<HTMLInputElement>('input[name="poster"]')!;
    const lrcInput = this.form.querySelector<HTMLInputElement>('input[name="lrc"]')!;

    titleInput.addEventListener('input', () => this.updateCassettePreview());
    artistInput.addEventListener('input', () => this.updateCassettePreview());

    // Fetch YouTube info button & Enter key
    this.overlay.querySelector('[data-yt-fetch]')?.addEventListener('click', () => {
      void this.handleFetchYoutube();
    });
    ytInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        void this.handleFetchYoutube();
      }
    });

    audioInput.addEventListener('change', () => {
      const f = audioInput.files?.[0] ?? null;
      this.audioFile = f;
      if (f && !titleInput.value.trim()) {
        const clean = f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
        titleInput.value = clean.slice(0, 64);
        this.updateCassettePreview();
      }
    });

    videoInput.addEventListener('change', async () => {
      const f = videoInput.files?.[0] ?? null;
      this.videoFile = f;
      if (f) {
        this.ytInfo = null;
        if (!titleInput.value.trim()) {
          const clean = f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
          titleInput.value = clean.slice(0, 64);
          this.updateCassettePreview();
        }
        // Extract a frame thumbnail from the local video for the cassette sticker & ASCII preview!
        const thumbBlob = await this.captureLocalVideoThumbnail(f);
        if (thumbBlob) {
          this.fetchedPosterBlob = thumbBlob;
          await this.previewAsciiFromBlob(thumbBlob);
        }
      }
    });

    posterInput.addEventListener('change', async () => {
      const f = posterInput.files?.[0] ?? null;
      this.posterFile = f;
      const pre = this.overlay.querySelector<HTMLPreElement>('[data-ascii-preview]')!;
      if (!f) {
        pre.textContent = 'Choose a poster image to\nsee its live ASCII map...';
        return;
      }
      await this.previewAsciiFromBlob(f);
    });

    lrcInput.addEventListener('change', async () => {
      const f = lrcInput.files?.[0] ?? null;
      this.lrcFileText = f ? await f.text() : null;
    });

    this.overlay.querySelector('[data-swatches]')?.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-color]');
      if (!btn) return;
      this.selectedColor = btn.dataset.color as ShellColorId;
      this.overlay
        .querySelectorAll('.swatch-btn')
        .forEach((b) => b.classList.toggle('active', b === btn));
      this.updateCassettePreview();
    });

    this.form.addEventListener('submit', (e) => {
      e.preventDefault();
      void this.handleSubmit();
    });
  }

  private setMode(mode: MakerMode): void {
    this.mode = mode;
    this.clearError();
    this.overlay.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b) => {
      b.classList.toggle('active', b.dataset.mode === mode);
    });
    this.overlay
      .querySelector('[data-audio-section]')
      ?.classList.toggle('hidden', mode !== 'audio');
    this.overlay
      .querySelector('[data-video-section]')
      ?.classList.toggle('hidden', mode !== 'video');

    const posterLabel = this.overlay.querySelector('[data-poster-label]');
    if (posterLabel) {
      posterLabel.innerHTML =
        mode === 'video'
          ? 'Custom cassette sticker <em class="muted">(optional — uses video thumbnail automatically)</em>'
          : 'Poster image (PNG, JPG, WebP) *';
    }
    this.updateCassettePreview();
  }

  private async previewAsciiFromBlob(blob: Blob): Promise<void> {
    const pre = this.overlay.querySelector<HTMLPreElement>('[data-ascii-preview]')!;
    pre.textContent = 'Converting to ASCII...';
    try {
      const img = await loadImageFromBlobOrUrl(blob);
      const grid = imageToAsciiGrid(img, 140, 64);
      pre.textContent = gridToPreviewText(grid, 56, 24);
    } catch {
      pre.textContent = 'Could not read image preview.';
    }
  }

  private captureLocalVideoThumbnail(file: File): Promise<Blob | null> {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(file);
      const vid = document.createElement('video');
      vid.muted = true;
      vid.preload = 'metadata';
      vid.onloadeddata = () => {
        vid.currentTime = Math.min(2, (vid.duration || 0) * 0.15);
      };
      vid.onseeked = () => {
        try {
          const c = document.createElement('canvas');
          c.width = 400;
          c.height = 400;
          const ctx = c.getContext('2d')!;
          const side = Math.min(vid.videoWidth, vid.videoHeight);
          const sx = (vid.videoWidth - side) / 2;
          const sy = (vid.videoHeight - side) / 2;
          ctx.drawImage(vid, sx, sy, side, side, 0, 0, 400, 400);
          c.toBlob((blob) => {
            URL.revokeObjectURL(url);
            resolve(blob);
          }, 'image/jpeg', 0.85);
        } catch {
          URL.revokeObjectURL(url);
          resolve(null);
        }
      };
      vid.onerror = () => {
        URL.revokeObjectURL(url);
        resolve(null);
      };
      vid.src = url;
    });
  }

  private async handleFetchYoutube(): Promise<void> {
    this.clearError();
    const ytInput = this.form.querySelector<HTMLInputElement>('input[name="ytUrl"]')!;
    const rawUrl = ytInput.value.trim();
    if (!rawUrl) {
      this.showError('Paste a YouTube video link first.');
      return;
    }

    const fetchBtn = this.overlay.querySelector<HTMLButtonElement>('[data-yt-fetch]')!;
    fetchBtn.disabled = true;
    fetchBtn.textContent = 'Fetching...';

    try {
      const res = await fetch(`/api/yt/info?url=${encodeURIComponent(rawUrl)}`);
      const data = (await res.json()) as YtFetchedInfo & { error?: string };
      if (!res.ok) {
        this.showError(data.error || 'Could not fetch YouTube video details.');
        return;
      }

      this.ytInfo = data;
      this.videoFile = null;

      const titleInput = this.form.querySelector<HTMLInputElement>('input[name="title"]')!;
      const artistInput = this.form.querySelector<HTMLInputElement>('input[name="artist"]')!;
      titleInput.value = data.title;
      artistInput.value = data.artist;
      this.updateCassettePreview();

      // Fetch crisp square official album cover (falls back to YouTube thumbnail automatically)
      try {
        const coverUrl = `/api/yt/cover?title=${encodeURIComponent(data.title)}&artist=${encodeURIComponent(data.artist)}&id=${encodeURIComponent(data.videoId)}`;
        const coverRes = await fetch(coverUrl);
        if (coverRes.ok) {
          this.fetchedPosterBlob = await coverRes.blob();
          await this.previewAsciiFromBlob(this.fetchedPosterBlob);
        }
      } catch {
        // ignore cover error
      }
    } catch {
      this.showError(
        'Could not reach local YouTube companion. Make sure the Vite dev server is running locally, or upload a local MP4 file.'
      );
    } finally {
      fetchBtn.disabled = false;
      fetchBtn.textContent = 'Fetch';
    }
  }

  private updateCassettePreview(): void {
    const title =
      this.form.querySelector<HTMLInputElement>('input[name="title"]')?.value.trim() ||
      'UNTITLED TAPE';
    const artist =
      this.form.querySelector<HTMLInputElement>('input[name="artist"]')?.value.trim() ||
      (this.mode === 'video' ? 'YOUTUBE / VIDEO' : 'CUSTOM RECORDING');

    const def = SHELL_COLORS[this.selectedColor];
    const shell = this.overlay.querySelector<HTMLElement>('[data-cassette-preview]')!;
    shell.style.setProperty('--shell-body', def.body);
    shell.style.setProperty('--shell-dark', def.bodyDark);
    shell.style.setProperty('--label-bg', def.labelBg);
    shell.style.setProperty('--label-ink', def.labelInk);
    shell.style.setProperty('--shell-accent', def.accent);

    this.overlay.querySelector('[data-prev-side]')!.textContent =
      this.mode === 'video' ? 'VIDEO TAPE · CRT' : 'MY TAPE · SIDE A';
    this.overlay.querySelector('[data-prev-title]')!.textContent = title;
    this.overlay.querySelector('[data-prev-artist]')!.textContent = artist;
  }

  private showError(msg: string): void {
    const el = this.overlay.querySelector<HTMLElement>('[data-error]')!;
    el.textContent = msg;
    el.classList.remove('hidden');
  }

  private clearError(): void {
    this.overlay.querySelector<HTMLElement>('[data-error]')?.classList.add('hidden');
  }

  private async readMediaDuration(file: File): Promise<number | undefined> {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(file);
      const el = document.createElement(file.type.startsWith('video/') ? 'video' : 'audio');
      el.preload = 'metadata';
      el.onloadedmetadata = () => {
        const d = Number.isFinite(el.duration) ? el.duration : undefined;
        URL.revokeObjectURL(url);
        resolve(d);
      };
      el.onerror = () => {
        URL.revokeObjectURL(url);
        resolve(undefined);
      };
      el.src = url;
    });
  }

  private async handleSubmit(): Promise<void> {
    this.clearError();
    const titleInput = this.form.querySelector<HTMLInputElement>('input[name="title"]')!;
    const artistInput = this.form.querySelector<HTMLInputElement>('input[name="artist"]')!;
    const ytInput = this.form.querySelector<HTMLInputElement>('input[name="ytUrl"]')!;

    // If user pasted a YouTube URL and hit Submit directly without clicking Fetch first, auto-fetch!
    if (this.mode === 'video' && !this.videoFile && !this.ytInfo && ytInput.value.trim()) {
      await this.handleFetchYoutube();
      if (!this.ytInfo) return;
    }

    const title = titleInput.value.trim();
    const artist = artistInput.value.trim();

    if (this.mode === 'audio') {
      if (!this.audioFile) {
        this.showError('Please choose an audio file (MP3, WAV, M4A, or OGG).');
        return;
      }
      if (!title) {
        this.showError('Please enter a song name.');
        return;
      }
      if (!this.posterFile) {
        this.showError('Please choose a poster image for the CRT ASCII display.');
        return;
      }
    } else {
      if (!this.ytInfo && !this.videoFile) {
        this.showError('Paste a YouTube link (and click Fetch) or choose a local MP4/WebM video.');
        return;
      }
      if (!title) {
        this.showError('Please enter a song name.');
        return;
      }
    }

    const submitBtn = this.overlay.querySelector<HTMLButtonElement>('[data-submit]')!;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Recording tape...';

    try {
      const id = `custom-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const slug =
        title
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || 'custom-tape';

      const mediaKind =
        this.mode === 'audio'
          ? 'audio'
          : this.ytInfo
            ? 'youtube'
            : 'video-file';

      const durationHint =
        mediaKind === 'youtube'
          ? this.ytInfo?.duration || undefined
          : mediaKind === 'video-file' && this.videoFile
            ? await this.readMediaDuration(this.videoFile)
            : this.audioFile
              ? await this.readMediaDuration(this.audioFile)
              : undefined;

      const posterBlob = this.posterFile ?? this.fetchedPosterBlob ?? undefined;
      const coverBlob = this.posterFile ?? this.fetchedPosterBlob ?? undefined;

      let lrcText = this.lrcFileText ?? undefined;
      if (!lrcText) {
        const fetched = await fetchLrclibLyrics(title, artist, durationHint);
        if (fetched) lrcText = fetched;
      }

      const finalArtist =
        artist || (mediaKind === 'youtube' ? 'YouTube' : 'Custom Recording');

      await saveCustomTape({
        id,
        slug,
        title,
        artist: finalArtist,
        year: this.ytInfo?.year,
        shellColor: this.selectedColor,
        mediaKind,
        youtubeId: this.ytInfo?.videoId,
        youtubeUrl: this.ytInfo ? ytInput.value.trim() : undefined,
        audioBlob: mediaKind === 'audio' ? this.audioFile ?? undefined : undefined,
        videoBlob: mediaKind === 'video-file' ? this.videoFile ?? undefined : undefined,
        posterBlob,
        coverBlob,
        lrcText,
        lyricOffset: 0,
        durationHint,
        createdAt: Date.now(),
      });

      const tape: TapeItem = {
        id,
        slug,
        title,
        artist: finalArtist,
        year: this.ytInfo?.year,
        sideLabel: mediaKind === 'audio' ? 'MY TAPE · SIDE A' : 'VIDEO TAPE · CRT',
        shellColor: this.selectedColor,
        source: 'custom',
        mediaKind,
        youtubeId: this.ytInfo?.videoId,
        youtubeUrl: this.ytInfo ? ytInput.value.trim() : undefined,
        audioBlob: mediaKind === 'audio' ? this.audioFile ?? undefined : undefined,
        videoBlob: mediaKind === 'video-file' ? this.videoFile ?? undefined : undefined,
        posterBlob,
        coverBlob,
        lrcText,
        lyricOffset: 0,
        durationHint,
        createdAt: Date.now(),
      };

      this.callbacks.onCreated(tape);
      this.reset();
      this.close();
    } catch (err) {
      this.showError(
        err instanceof Error ? err.message : 'Failed to save custom tape.'
      );
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Record to My Tapes';
    }
  }

  private reset(): void {
    this.form.reset();
    this.audioFile = null;
    this.videoFile = null;
    this.posterFile = null;
    this.fetchedPosterBlob = null;
    this.lrcFileText = null;
    this.ytInfo = null;
    this.selectedColor = 'amber';
    this.clearError();
    const pre = this.overlay.querySelector<HTMLPreElement>('[data-ascii-preview]')!;
    pre.textContent = 'Choose a poster or fetch a YouTube\nvideo to preview its ASCII map...';
    this.updateCassettePreview();
  }

  public open(initialMode: MakerMode = 'audio'): void {
    this.setMode(initialMode);
    this.overlay.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    void this.checkYtHealth();
  }

  public close(): void {
    this.overlay.classList.add('hidden');
    document.body.style.overflow = '';
  }
}
