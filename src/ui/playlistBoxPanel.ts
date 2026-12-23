import { MAX_BOX_CAPACITY, type PlaylistBox, type RepeatMode, type TapeItem } from '../types';

export interface BoxPanelCallbacks {
  getTapes: () => TapeItem[];
  getAvailableShelfTapes: () => TapeItem[];
  getActiveTapeId: () => string | null;
  getShuffle: () => boolean;
  getRepeat: () => RepeatMode;
  onRename: (boxId: string, name: string) => void;
  onAddTape: (boxId: string, tapeId: string) => void;
  onReorderTape: (boxId: string, fromIdx: number, toIdx: number) => void;
  onRemoveTape: (boxId: string, idx: number) => void;
  onPlayBox: (boxId: string, startIdx: number) => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onDeleteBox: (boxId: string) => void;
  onClose: () => void;
}

/**
 * Right-side slide-in inspector when a 3D wooden Playlist Box on the shelf is clicked open.
 */
export class PlaylistBoxPanel {
  private el: HTMLElement;
  private cb: BoxPanelCallbacks;
  private box: PlaylistBox | null = null;

  constructor(cb: BoxPanelCallbacks) {
    this.cb = cb;
    this.el = document.createElement('aside');
    this.el.className = 'corner-panel hidden';
    this.el.setAttribute('aria-label', 'Playlist Box Inspector');
    document.body.appendChild(this.el);
  }

  public open(box: PlaylistBox): void {
    this.box = box;
    this.render();
    this.el.classList.remove('hidden');
  }

  public update(box: PlaylistBox): void {
    if (this.box?.id === box.id) {
      this.box = box;
      this.render();
    }
  }

  public close(): void {
    this.box = null;
    this.el.classList.add('hidden');
  }

  public destroy(): void {
    this.box = null;
    this.el.remove();
  }

  public getOpenBoxId(): string | null {
    return this.box?.id ?? null;
  }

  public render(): void {
    const box = this.box;
    if (!box) return;

    const allTapes = this.cb.getTapes();
    const availableTapes = this.cb.getAvailableShelfTapes();
    const tapeMap = new Map(allTapes.map((t) => [t.id, t]));
    const activeId = this.cb.getActiveTapeId();
    const shuffle = this.cb.getShuffle();
    const repeat = this.cb.getRepeat();
    const isFull = box.tapeIds.length >= MAX_BOX_CAPACITY;

    this.el.innerHTML = `
      <header class="corner-panel-head">
        <div>
          <p class="eyebrow">PLAYLIST BOX · ${box.tapeIds.length} / ${MAX_BOX_CAPACITY} TAPES${isFull ? ' (FULL)' : ''}</p>
          <h2>Wooden Crate</h2>
        </div>
        <button type="button" class="icon-btn" data-close-box aria-label="Close box">✕</button>
      </header>

      <label class="field" style="margin-bottom:12px;">
        <span>Name tag on box</span>
        <input
          type="text"
          class="box-tag-input"
          data-box-name
          value="${this.esc(box.name)}"
          maxlength="28"
          placeholder="Write playlist name..."
        />
      </label>

      <div class="fx-row" style="margin-bottom:12px;">
        <button type="button" class="btn-primary" data-play-box ${box.tapeIds.length === 0 ? 'disabled' : ''}>► Play Box</button>
        <button type="button" class="btn-toggle ${shuffle ? 'active' : ''}" data-shuf>Shuffle: ${shuffle ? 'ON' : 'OFF'}</button>
        <button type="button" class="btn-toggle ${repeat !== 'off' ? 'active' : ''}" data-rep>Repeat: ${repeat.toUpperCase()}</button>
      </div>

      <div class="yt-input-row" style="margin-bottom:14px;">
        <select data-add-select class="box-select" ${isFull || availableTapes.length === 0 ? 'disabled' : ''}>
          <option value="">${
            isFull
              ? `Box full (${MAX_BOX_CAPACITY}/${MAX_BOX_CAPACITY} max)`
              : availableTapes.length === 0
                ? 'No tapes left on shelf'
                : '+ Move tape from shelf into box...'
          }</option>
          ${availableTapes
            .map(
              (t) =>
                `<option value="${t.id}">${this.esc(t.title)} — ${this.esc(t.artist)}</option>`
            )
            .join('')}
        </select>
        <button type="button" class="btn-ghost" data-add-btn ${isFull || availableTapes.length === 0 ? 'disabled' : ''}>Add</button>
      </div>

      <div class="box-track-list" data-track-list></div>

      <div class="box-panel-footer">
        <small style="color:var(--ink-muted); font-size:0.72rem;">Click any 3D cassette inside the box to play it. Removing a tape returns it to the shelf.</small>
        <button type="button" class="btn-danger" data-del-box>Delete Box</button>
      </div>
    `;

    this.el.querySelector('[data-close-box]')?.addEventListener('click', () => {
      this.cb.onClose();
    });

    const nameInput = this.el.querySelector<HTMLInputElement>('[data-box-name]')!;
    nameInput.addEventListener('input', () => {
      this.cb.onRename(box.id, nameInput.value);
    });

    this.el.querySelector('[data-play-box]')?.addEventListener('click', () => {
      this.cb.onPlayBox(box.id, 0);
    });
    this.el.querySelector('[data-shuf]')?.addEventListener('click', () => {
      this.cb.onToggleShuffle();
      this.render();
    });
    this.el.querySelector('[data-rep]')?.addEventListener('click', () => {
      this.cb.onCycleRepeat();
      this.render();
    });

    const sel = this.el.querySelector<HTMLSelectElement>('[data-add-select]')!;
    this.el.querySelector('[data-add-btn]')?.addEventListener('click', () => {
      if (!sel.value) return;
      this.cb.onAddTape(box.id, sel.value);
    });

    this.el.querySelector('[data-del-box]')?.addEventListener('click', () => {
      if (!window.confirm(`Delete playlist box "${box.name}"? (Your tapes stay on the shelf.)`)) {
        return;
      }
      this.cb.onDeleteBox(box.id);
    });

    const listEl = this.el.querySelector<HTMLElement>('[data-track-list]')!;
    if (box.tapeIds.length === 0) {
      listEl.innerHTML = `<p style="color:var(--ink-muted); font-size:0.8rem; text-align:center; padding:18px 8px;">Empty box — pick a tape above or drag one from the shelf onto this crate.</p>`;
    } else {
      box.tapeIds.forEach((tid, idx) => {
        const tape = tapeMap.get(tid);
        if (!tape) return;
        const row = document.createElement('div');
        row.className = `box-track-row${activeId === tape.id ? ' playing' : ''}`;
        row.innerHTML = `
          <span class="box-track-num">${idx + 1}</span>
          <div class="box-track-meta">
            <strong>${this.esc(tape.title)}</strong>
            <small>${this.esc(tape.artist)}</small>
          </div>
          <div class="box-track-btns">
            <button type="button" class="mini-act" data-play-i title="Play from here">►</button>
            <button type="button" class="mini-act" data-up ${idx === 0 ? 'disabled' : ''} title="Move up">↑</button>
            <button type="button" class="mini-act" data-dn ${idx === box.tapeIds.length - 1 ? 'disabled' : ''} title="Move down">↓</button>
            <button type="button" class="mini-act danger" data-rm title="Return tape to shelf">✕</button>
          </div>
        `;
        row.querySelector('[data-play-i]')?.addEventListener('click', () => {
          this.cb.onPlayBox(box.id, idx);
        });
        row.querySelector('[data-up]')?.addEventListener('click', () => {
          this.cb.onReorderTape(box.id, idx, idx - 1);
        });
        row.querySelector('[data-dn]')?.addEventListener('click', () => {
          this.cb.onReorderTape(box.id, idx, idx + 1);
        });
        row.querySelector('[data-rm]')?.addEventListener('click', () => {
          this.cb.onRemoveTape(box.id, idx);
        });
        listEl.appendChild(row);
      });
    }
  }

  private esc(s: string): string {
    return s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
}
