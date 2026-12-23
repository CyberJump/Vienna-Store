/**
 * Ruled-paper Shop Field Guide / Tutorial modal explaining how to navigate Vienna
 * and what every control inside the Linux `>_ Screen FX` menu does.
 */
export class TutorialModal {
  private el: HTMLElement;
  private activeTab: 'nav' | 'fx' = 'nav';
  private keyHandler: (e: KeyboardEvent) => void;

  constructor() {
    this.el = document.createElement('div');
    this.el.className = 'guide-backdrop hidden';
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-modal', 'true');
    this.el.setAttribute('aria-label', 'Vienna Shop Guide & Screen FX Manual');

    this.el.innerHTML = `
      <div class="guide-card">
        <div class="guide-tape"></div>

        <header class="guide-head">
          <div>
            <p class="eyebrow">OWNER'S MANUAL · VIENNA</p>
            <h2>Shop Guide &amp; Screen FX</h2>
          </div>
          <button type="button" class="icon-btn" data-guide-close aria-label="Close guide">✕</button>
        </header>

        <div class="maker-tabs guide-tabs" data-guide-tabs>
          <button type="button" class="maker-tab active" data-guide-tab="nav">How to Navigate</button>
          <button type="button" class="maker-tab" data-guide-tab="fx">&gt;_ Screen FX Reference</button>
        </div>

        <div class="guide-body">
          <!-- TAB 1: NAVIGATION & SHOP WORKFLOW -->
          <div class="guide-pane" data-pane="nav">
            <div class="guide-grid">
              <section class="guide-item">
                <h3>1. The Shelf <kbd>1</kbd></h3>
                <p>Browse 10 preloaded cassettes (<em>About You</em> + 9 YouTube-linked tracks). <strong>Click</strong> any cassette to load and play it on the counter TV, or <strong>drag</strong> it directly onto the TV or into a wooden playlist box.</p>
              </section>

              <section class="guide-item">
                <h3>2. The Listening Counter <kbd>2</kbd></h3>
                <p>Watch audio-reactive ASCII art &amp; synced lyrics on the wide CRT. <strong>Click or drag across the CRT glass</strong> to launch shockwaves, press the 3D transport buttons, or drag the 3D volume knob up/down.</p>
              </section>

              <section class="guide-item">
                <h3>3. Wooden Playlist Boxes</h3>
                <p>Click any burned-wood crate on the bottom shelf (or <strong>+ New Box</strong>) to open the <strong>3D Open Box</strong> view. Each crate holds up to <strong>10 tapes</strong>. Moving a tape into a box takes it off the shelf; removing it returns it to the shelf. Click any 3D cassette inside to play, edit its handwritten name tag, or hit <strong>Play Box</strong> with Shuffle &amp; Repeat.</p>
              </section>

              <section class="guide-item">
                <h3>4. Make a Tape <kbd>3</kbd></h3>
                <p>Switch to the 3D workbench corner (or click <strong>+ YouTube</strong>) to craft your own cassette from a local <strong>MP3</strong>, local <strong>MP4/WebM</strong>, or <strong>YouTube link</strong> with custom poster art and shell colour. Once it finishes reeling, fly it onto the Shelf, into a Box, or straight onto the Counter.</p>
              </section>
            </div>

            <div class="guide-shortcuts">
              <div class="fx-section-label">KEYBOARD SHORTCUTS</div>
              <div class="shortcut-list">
                <span><kbd>Space</kbd> Play / Pause</span>
                <span><kbd>←</kbd> <kbd>→</kbd> Rewind / Forward 10s</span>
                <span><kbd>E</kbd> Eject tape</span>
                <span><kbd>L</kbd> Toggle ASCII lyrics</span>
                <span><kbd>V</kbd> Live Video ↔ Album Cover</span>
                <span><kbd>C</kbd> Calm mode</span>
                <span><kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd> Shelf / Counter / Workbench</span>
                <span><kbd>Esc</kbd> Close menus</span>
              </div>
            </div>
          </div>

          <!-- TAB 2: LINUX SCREEN FX REFERENCE -->
          <div class="guide-pane hidden" data-pane="fx">
            <p class="guide-intro">Click <strong>&gt;_ Screen FX</strong> in the top-right bar to open the Linux CRT controller (<code>vienna-crt-fx</code>). Here is what every section does:</p>

            <div class="guide-fx-list">
              <div class="guide-fx-row">
                <strong>[ CRT_SHADER ]</strong>
                <p>
                  <code>classic</code> crisp ASCII CRT ·
                  <code>vhs</code> bass-reactive tracking wobble, chroma bleed &amp; tape snow ·
                  <code>pvm</code> Sony Trinitron RGB subpixel mask &amp; glass glint ·
                  <code>glitch</code> beat-triggered horizontal slice bursts ·
                  <code>gameboy</code> 4-shade Bayer-dithered green DMG LCD ·
                  <code>thermal</code> infrared heat-map palette.
                </p>
              </div>

              <div class="guide-fx-row">
                <strong>[ GLYPH_ATLAS ]</strong>
                <p>
                  <code>ascii</code> classic punctuation &amp; letters ·
                  <code>blocks</code> bold retro <code>░▒▓█</code> mosaic tiles ·
                  <code>matrix</code> katakana glyphs with animated emerald digital rain.
                </p>
              </div>

              <div class="guide-fx-row">
                <strong>[ ROOM_ATMOSPHERE ]</strong>
                <p>
                  <code>auto</code> follows server time (sunlit <strong>golden</strong> by day 6am–7pm, starry <strong>midnight</strong> at night) with random passing rain showers ·
                  <code>golden</code> locks afternoon sunbeams &amp; swaying leaf shadows ·
                  <code>rainy</code> locks overcast skies &amp; sliding window raindrops ·
                  <code>midnight</code> locks the starry city skyline &amp; CRT wall glow ·
                  <code>[x] 3d_bloom</code> enables selective HDR bloom &amp; Kodak film grading.
                </p>
              </div>

              <div class="guide-fx-row">
                <strong>[ CRT_COLOUR_THEME ] &amp; [ SHADER_FX ]</strong>
                <p>
                  Pick <code>auto</code> (cycles palettes every 12s) or lock <code>mono</code>, <code>sunset</code>, <code>ocean</code>, <code>neon</code>, or <code>ember</code>. Toggle <code>[x] glow</code> (phosphor halo), <code>[x] sparks</code> (beat particles), <code>[x] eq</code> (mirrored bottom equalizer), and <code>[x] crt</code> (screen curve &amp; scanlines).
                </p>
              </div>

              <div class="guide-fx-row">
                <strong>[ VIDEO_SOURCE ]</strong>
                <p>
                  For YouTube &amp; video tapes: toggle <code>src:live_video</code> ↔ <code>src:album_cover</code> (shortcut <kbd>V</kbd>), switch <code>rgb:on</code> (true video colors) vs <code>rgb:theme</code>, and toggle <code>fit:fill</code> vs <code>fit:16:9</code> letterbox.
                </p>
              </div>

              <div class="guide-fx-row">
                <strong>[ LYRICS_HUD ] &amp; [ SIGNAL_GAIN ]</strong>
                <p>
                  Move ASCII lyrics to <code>top</code>, <code>center</code>, or <code>bottom</code>, resize with <code>size</code> (<code>0.6x–1.8x</code>), nudge timing with <code>sync</code> (<code>-0.5s</code> / <code>+0.5s</code> for video intros), and dial audio reactivity with <code>gain</code> (<code>0–2.5x</code>).
                </p>
              </div>
            </div>
          </div>
        </div>

        <footer class="guide-footer">
          <small>Everything you create (custom tapes, boxes &amp; names) is saved locally in your browser.</small>
          <button type="button" class="btn-primary" data-guide-ok>Got it</button>
        </footer>
      </div>
    `;

    document.body.appendChild(this.el);

    this.el.addEventListener('click', (e) => {
      if (e.target === this.el) this.close();
    });
    this.el.querySelector('[data-guide-close]')?.addEventListener('click', () => this.close());
    this.el.querySelector('[data-guide-ok]')?.addEventListener('click', () => this.close());

    this.el.querySelector('[data-guide-tabs]')?.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-guide-tab]');
      if (!btn) return;
      this.setTab(btn.dataset.guideTab as 'nav' | 'fx');
    });

    this.keyHandler = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !this.el.classList.contains('hidden')) {
        this.close();
      }
    };
    window.addEventListener('keydown', this.keyHandler);
  }

  private setTab(tab: 'nav' | 'fx'): void {
    this.activeTab = tab;
    this.el.querySelectorAll<HTMLButtonElement>('[data-guide-tab]').forEach((b) => {
      b.classList.toggle('active', b.dataset.guideTab === tab);
    });
    this.el.querySelectorAll<HTMLElement>('[data-pane]').forEach((p) => {
      p.classList.toggle('hidden', p.dataset.pane !== tab);
    });
  }

  public open(initialTab: 'nav' | 'fx' = 'nav'): void {
    this.setTab(initialTab);
    this.el.classList.remove('hidden');
  }

  public close(): void {
    this.el.classList.add('hidden');
  }

  public isOpen(): boolean {
    return !this.el.classList.contains('hidden');
  }

  public destroy(): void {
    window.removeEventListener('keydown', this.keyHandler);
    this.el.remove();
  }
}
