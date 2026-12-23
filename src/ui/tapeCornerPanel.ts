import { SHELL_COLORS, SHELL_COLOR_LIST } from '../data/catalog';
import { saveCustomTape } from '../data/storage';
import { fetchLrclibLyrics } from '../engine/lrc';
import {
  MAX_BOX_CAPACITY,
  type PlaylistBox,
  type ShellColorId,
  type TapeItem,
} from '../types';

export interface TapeCornerDraft {
  title: string;
  artist: string;
  shellColor: ShellColorId;
  sideLabel: string;
  posterBlob: Blob | null;
}

export interface TapeCornerCallbacks {
  getBoxes: () => PlaylistBox[];
  onDraftChange: (draft: TapeCornerDraft) => void;
  onStartCrafting?: () => void;
  onTapeCreated: (tape: TapeItem) => void;
  onPlaceOnShelf: (tape: TapeItem) => void;
  onPlaceInBox: (tape: TapeItem, boxId: string) => void;
  onCreateBoxAndPlace: (tape: TapeItem) => void;
  onPlayNow: (tape: TapeItem) => void;
  onClose: () => void;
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

/**
 * Right-side slide-in creation menu for the 3D "Make a Tape" workbench corner.
 * Leaves the left/center open so the live 3D cassette stays prominently visible,
 * then offers seamless post-creation placement ("Put on Shelf" / "Put in a Box" / "Play Now").
 */
export class TapeCornerPanel {
  private el: HTMLElement;
  private form!: HTMLFormElement;
  private cb: TapeCornerCallbacks;
  private mode: MakerMode = 'audio';
  private selectedColor: ShellColorId = 'amber';

  private audioFile: File | null = null;
  private videoFile: File | null = null;
  private posterFile: File | null = null;
  private fetchedPosterBlob: Blob | null = null;
  private lrcFileText: string | null = null;
  private ytInfo: YtFetchedInfo | null = null;
  private createdTape: TapeItem | null = null;

  constructor(cb: TapeCornerCallbacks) {
    this.cb = cb;
    this.el = document.createElement('aside');
    this.el.className = 'corner-panel hidden';
    this.el.setAttribute('aria-label', 'Make a New Tape Workbench');
    this.renderShell();
    document.body.appendChild(this.el);
  }

  private renderShell(): void {
    this.el.innerHTML = `
      <header class="corner-panel-head">
        <div>
          <p class="eyebrow">TAPE WORKBENCH</p>
          <h2 data-panel-heading>Make a New Tape</h2>
        </div>
        <button type="button" class="icon-btn" data-close-corner aria-label="Back to shop">✕</button>
      </header>

      <!-- Step 1: Creation Form -->
      <div data-step-create>
        <div class="maker-tabs" data-maker-tabs>
          <button type="button" class="maker-tab active" data-mode="audio">Audio (MP3)</button>
          <button type="button" class="maker-tab" data-mode="video">YouTube / Video</button>
        </div>

        <form class="corner-form" novalidate>
          <div data-audio-section>
            <label class="field">
              <span>Audio file (MP3, WAV, M4A, OGG) *</span>
              <input type="file" name="audio" accept="audio/*" />
            </label>
          </div>

          <div data-video-section class="hidden">
            <div class="field">
              <span>YouTube video link</span>
              <div class="yt-input-row">
                <input type="url" name="ytUrl" placeholder="https://www.youtube.com/watch?v=..." autocomplete="off" />
                <button type="button" class="btn-primary" data-yt-fetch>Fetch</button>
              </div>
            </div>
            <div class="or-divider"><span>or local video (MP4 / WebM)</span></div>
            <label class="field">
              <input type="file" name="video" accept="video/*" />
            </label>
          </div>

          <label class="field">
            <span>Song name *</span>
            <input type="text" name="title" placeholder="e.g. Vienna" maxlength="64" required />
          </label>

          <label class="field">
            <span>Artist <em class="muted">(optional, helps lyrics)</em></span>
            <input type="text" name="artist" placeholder="e.g. Billy Joel" maxlength="64" />
          </label>

          <label class="field">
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
                    style="--swatch:${c.body}; --swatch-accent:${c.accent};"
                  >
                    <span class="swatch-dot"></span>
                    <span>${c.name.split(' ')[0]}</span>
                  </button>
                `
              ).join('')}
            </div>
          </div>

          <label class="field">
            <span>Lyrics (.lrc) <em class="muted">(optional — auto-fetched otherwise)</em></span>
            <input type="file" name="lrc" accept=".lrc,text/plain" />
          </label>

          <p class="maker-error hidden" data-error></p>

          <div class="corner-actions">
            <button type="submit" class="btn-primary" style="width:100%;" data-submit>Create 3D Tape</button>
          </div>
        </form>
      </div>

      <!-- Step 2: Seamless Pick-Up & Place Flow after creating the tape -->
      <div data-step-place class="hidden">
        <div class="place-ready-card">
          <p class="eyebrow" style="color:var(--accent-green);">TAPE RECORDED &amp; READY</p>
          <strong class="place-title" data-placed-title></strong>
          <small class="place-sub" data-placed-sub></small>
          <p class="place-hint">
            Pick up your new 3D cassette — place it directly onto the shelf, tuck it into a playlist box, or drop it straight into the counter player:
          </p>

          <div class="place-btn-stack">
            <button type="button" class="btn-primary" data-place-shelf>Put on Shelf</button>
            <button type="button" class="btn-ghost" data-place-play>Play on Counter Now</button>
          </div>

          <div class="place-box-section">
            <div class="fx-section-label">OR PUT IN A PLAYLIST BOX</div>
            <div class="place-box-list" data-place-box-list></div>
          </div>

          <button type="button" class="link-btn" style="margin-top:12px;" data-make-another>+ Make another tape</button>
        </div>
      </div>
    `;

    this.form = this.el.querySelector('form')!;

    this.el.querySelector('[data-close-corner]')?.addEventListener('click', () => {
      this.cb.onClose();
    });

    this.el.querySelector('[data-maker-tabs]')?.addEventListener('click', (e) => {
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

    titleInput.addEventListener('input', () => this.emitDraft());
    artistInput.addEventListener('input', () => this.emitDraft());

    this.el.querySelector('[data-yt-fetch]')?.addEventListener('click', () => {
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
        titleInput.value = f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 64);
      }
      this.emitDraft();
    });

    videoInput.addEventListener('change', async () => {
      const f = videoInput.files?.[0] ?? null;
      this.videoFile = f;
      if (f) {
        this.ytInfo = null;
        if (!titleInput.value.trim()) {
          titleInput.value = f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 64);
        }
        const thumb = await this.captureLocalVideoThumb(f);
        if (thumb) this.fetchedPosterBlob = thumb;
      }
      this.emitDraft();
    });

    posterInput.addEventListener('change', () => {
      this.posterFile = posterInput.files?.[0] ?? null;
      this.emitDraft();
    });

    lrcInput.addEventListener('change', async () => {
      const f = lrcInput.files?.[0] ?? null;
      this.lrcFileText = f ? await f.text() : null;
    });

    this.el.querySelector('[data-swatches]')?.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-color]');
      if (!btn) return;
      this.selectedColor = btn.dataset.color as ShellColorId;
      this.el
        .querySelectorAll('.swatch-btn')
        .forEach((b) => b.classList.toggle('active', b === btn));
      this.emitDraft();
    });

    this.form.addEventListener('submit', (e) => {
      e.preventDefault();
      void this.handleSubmit();
    });

    // Post-creation placement actions
    this.el.querySelector('[data-place-shelf]')?.addEventListener('click', () => {
      if (!this.createdTape) return;
      const t = this.createdTape;
      this.resetForm();
      this.cb.onPlaceOnShelf(t);
    });
    this.el.querySelector('[data-place-play]')?.addEventListener('click', () => {
      if (!this.createdTape) return;
      const t = this.createdTape;
      this.resetForm();
      this.cb.onPlayNow(t);
    });
    this.el.querySelector('[data-make-another]')?.addEventListener('click', () => {
      this.resetForm();
      this.emitDraft();
    });
  }

  private setMode(mode: MakerMode): void {
    this.mode = mode;
    this.clearError();
    this.el.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b) => {
      b.classList.toggle('active', b.dataset.mode === mode);
    });
    this.el.querySelector('[data-audio-section]')?.classList.toggle('hidden', mode !== 'audio');
    this.el.querySelector('[data-video-section]')?.classList.toggle('hidden', mode !== 'video');
    const lbl = this.el.querySelector('[data-poster-label]');
    if (lbl) {
      lbl.innerHTML =
        mode === 'video'
          ? 'Custom poster sticker <em class="muted">(optional — auto album cover)</em>'
          : 'Poster image (PNG, JPG, WebP) *';
    }
    this.emitDraft();
  }

  private emitDraft(): void {
    const title =
      this.form.querySelector<HTMLInputElement>('input[name="title"]')?.value.trim() ||
      'Untitled Tape';
    const artist =
      this.form.querySelector<HTMLInputElement>('input[name="artist"]')?.value.trim() ||
      (this.mode === 'video' ? 'YouTube / Video' : 'Custom Recording');

    this.cb.onDraftChange({
      title,
      artist,
      shellColor: this.selectedColor,
      sideLabel: this.mode === 'video' ? 'VIDEO TAPE · CRT' : 'MY TAPE · SIDE A',
      posterBlob: this.posterFile ?? this.fetchedPosterBlob,
    });
  }

  private captureLocalVideoThumb(file: File): Promise<Blob | null> {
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
          ctx.drawImage(
            vid,
            (vid.videoWidth - side) / 2,
            (vid.videoHeight - side) / 2,
            side,
            side,
            0,
            0,
            400,
            400
          );
          c.toBlob((b) => {
            URL.revokeObjectURL(url);
            resolve(b);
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
      this.showError('Paste a YouTube link first.');
      return;
    }

    const btn = this.el.querySelector<HTMLButtonElement>('[data-yt-fetch]')!;
    btn.disabled = true;
    btn.textContent = '...';

    try {
      const res = await fetch(`/api/yt/info?url=${encodeURIComponent(rawUrl)}`);
      const data = (await res.json()) as YtFetchedInfo & { error?: string };
      if (!res.ok) {
        this.showError(data.error || 'Could not fetch YouTube info.');
        return;
      }
      this.ytInfo = data;
      this.videoFile = null;
      this.form.querySelector<HTMLInputElement>('input[name="title"]')!.value = data.title;
      this.form.querySelector<HTMLInputElement>('input[name="artist"]')!.value = data.artist;

      try {
        const coverRes = await fetch(
          `/api/yt/cover?title=${encodeURIComponent(data.title)}&artist=${encodeURIComponent(data.artist)}&id=${encodeURIComponent(data.videoId)}`
        );
        if (coverRes.ok) {
          this.fetchedPosterBlob = await coverRes.blob();
        }
      } catch {
        // ignore
      }
      this.emitDraft();
    } catch {
      this.showError('Could not reach local YouTube server. Upload a local video file instead.');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Fetch';
    }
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

    if (this.mode === 'video' && !this.videoFile && !this.ytInfo && ytInput.value.trim()) {
      await this.handleFetchYoutube();
      if (!this.ytInfo) return;
    }

    const title = titleInput.value.trim();
    const artist = artistInput.value.trim();

    if (this.mode === 'audio') {
      if (!this.audioFile) return this.showError('Please choose an audio file.');
      if (!title) return this.showError('Please enter a song name.');
      if (!this.posterFile) return this.showError('Please choose a poster image.');
    } else {
      if (!this.ytInfo && !this.videoFile) {
        return this.showError('Paste a YouTube link (and click Fetch) or choose a local video.');
      }
      if (!title) return this.showError('Please enter a song name.');
    }

    const submitBtn = this.el.querySelector<HTMLButtonElement>('[data-submit]')!;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Recording...';
    this.cb.onStartCrafting?.();

    try {
      const id = `custom-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const slug =
        title
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || 'custom-tape';

      const mediaKind =
        this.mode === 'audio' ? 'audio' : this.ytInfo ? 'youtube' : 'video-file';

      const durationHint =
        mediaKind === 'youtube'
          ? this.ytInfo?.duration || undefined
          : mediaKind === 'video-file' && this.videoFile
            ? await this.readMediaDuration(this.videoFile)
            : this.audioFile
              ? await this.readMediaDuration(this.audioFile)
              : undefined;

      const posterBlob = this.posterFile ?? this.fetchedPosterBlob ?? undefined;
      const coverBlob = posterBlob;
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

      this.createdTape = tape;
      this.cb.onTapeCreated(tape);
      this.showPlacementStep(tape);
    } catch (err) {
      this.showError(err instanceof Error ? err.message : 'Failed to create tape.');
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Create 3D Tape';
    }
  }

  private showPlacementStep(tape: TapeItem): void {
    this.el.querySelector('[data-step-create]')?.classList.add('hidden');
    this.el.querySelector('[data-step-place]')?.classList.remove('hidden');
    this.el.querySelector('[data-panel-heading]')!.textContent = 'Pick Up & Place';
    this.el.querySelector('[data-placed-title]')!.textContent = tape.title;
    this.el.querySelector('[data-placed-sub]')!.textContent =
      `${tape.artist} · ${SHELL_COLORS[tape.shellColor].name}`;

    this.refreshBoxButtons();
  }

  public refreshBoxButtons(): void {
    if (!this.createdTape) return;
    const tape = this.createdTape;
    const list = this.el.querySelector<HTMLElement>('[data-place-box-list]')!;
    const boxes = this.cb.getBoxes();

    list.innerHTML = '';
    for (const b of boxes) {
      const full = b.tapeIds.length >= MAX_BOX_CAPACITY;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'place-box-btn';
      btn.disabled = full;
      btn.innerHTML = `<span>📦 ${this.esc(b.name)}</span><small>${b.tapeIds.length}/${MAX_BOX_CAPACITY}${full ? ' full' : ''}</small>`;
      btn.addEventListener('click', () => {
        if (full) return;
        this.resetForm();
        this.cb.onPlaceInBox(tape, b.id);
      });
      list.appendChild(btn);
    }

    const newBtn = document.createElement('button');
    newBtn.type = 'button';
    newBtn.className = 'place-box-btn new-box';
    newBtn.innerHTML = `<span>+ Put in a New Box</span><small>creates box</small>`;
    newBtn.addEventListener('click', () => {
      this.resetForm();
      this.cb.onCreateBoxAndPlace(tape);
    });
    list.appendChild(newBtn);
  }

  private resetForm(): void {
    this.createdTape = null;
    this.form.reset();
    this.audioFile = null;
    this.videoFile = null;
    this.posterFile = null;
    this.fetchedPosterBlob = null;
    this.lrcFileText = null;
    this.ytInfo = null;
    this.clearError();
    this.el.querySelector('[data-step-create]')?.classList.remove('hidden');
    this.el.querySelector('[data-step-place]')?.classList.add('hidden');
    this.el.querySelector('[data-panel-heading]')!.textContent = 'Make a New Tape';
  }

  private showError(msg: string): void {
    const el = this.el.querySelector<HTMLElement>('[data-error]')!;
    el.textContent = msg;
    el.classList.remove('hidden');
  }

  private clearError(): void {
    this.el.querySelector<HTMLElement>('[data-error]')?.classList.add('hidden');
  }

  public show(initialMode: MakerMode = 'audio'): void {
    this.resetForm();
    this.setMode(initialMode);
    this.el.classList.remove('hidden');
    this.emitDraft();
  }

  public hide(): void {
    this.el.classList.add('hidden');
  }

  public destroy(): void {
    this.el.remove();
  }

  public getCreatedTape(): TapeItem | null {
    return this.createdTape;
  }

  private esc(s: string): string {
    return s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
}
