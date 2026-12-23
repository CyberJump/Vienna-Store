import './hud.css';
import { SHELF_TAPES } from './data/catalog';
import {
  deleteCustomTape,
  deletePlaylistBox,
  getAllCustomTapes,
  getAllPlaylistBoxes,
  getAllShelfOverrides,
  savePlaylistBox,
  saveShelfOverride,
  updateCustomTapeLyrics,
  updateCustomTapePatch,
} from './data/storage';
import { imageToAsciiGrid, loadImageFromBlobOrUrl } from './engine/ascii';
import { AudioEngine } from './engine/audio';
import { fetchLrclibLyrics, parseLrc } from './engine/lrc';
import { CrtAsciiRenderer, THEMES } from './engine/renderer';
import { parseVtt } from './engine/vtt';
import type { PlayerButtonId } from './scene/player';
import { clearPosterCache, resolveTapeAsciiGrid } from './scene/posters';
import { ViennaStage, type CameraStation } from './scene/stage';
import { PlaylistBoxPanel } from './ui/playlistBoxPanel';
import { TapeCornerPanel } from './ui/tapeCornerPanel';
import { TutorialModal } from './ui/tutorialModal';
import { WelcomeScreen } from './ui/welcomeScreen';
import {
  MAX_BOX_CAPACITY,
  type CrtShaderMode,
  type GlyphSetId,
  type PlaylistBox,
  type RepeatMode,
  type RoomMood,
  type TapeItem,
  type VisualSettings,
} from './types';

const LS_LYRICS_KEY = 'vienna:lyricsEnabled';
const LS_LYRICS_POS_KEY = 'vienna:lyricPosition';
const LS_LYRICS_SCALE_KEY = 'vienna:lyricScale';
const LS_LYRIC_OFFSET_PREFIX = 'vienna:lyricOffset:';

function loadSavedTapeOffset(tapeId: string, fallback = 0): number {
  try {
    const raw = parseFloat(localStorage.getItem(`${LS_LYRIC_OFFSET_PREFIX}${tapeId}`) || '');
    if (Number.isFinite(raw) && raw >= -60 && raw <= 60) return raw;
  } catch {
    // ignore
  }
  return fallback;
}

function saveTapeOffset(tapeId: string, offset: number): void {
  try {
    localStorage.setItem(`${LS_LYRIC_OFFSET_PREFIX}${tapeId}`, offset.toFixed(1));
  } catch {
    // ignore
  }
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function loadSavedLyricsPref(): boolean {
  try {
    const raw = localStorage.getItem(LS_LYRICS_KEY);
    if (raw === '0' || raw === 'false') return false;
  } catch {
    // ignore
  }
  return true;
}

function saveLyricsPref(enabled: boolean): void {
  try {
    localStorage.setItem(LS_LYRICS_KEY, enabled ? '1' : '0');
  } catch {
    // ignore
  }
}

function loadSavedLyricPos(): 'top' | 'center' | 'bottom' {
  try {
    const raw = localStorage.getItem(LS_LYRICS_POS_KEY);
    if (raw === 'center' || raw === 'bottom' || raw === 'top') return raw;
  } catch {
    // ignore
  }
  return 'top';
}

function saveLyricPos(pos: 'top' | 'center' | 'bottom'): void {
  try {
    localStorage.setItem(LS_LYRICS_POS_KEY, pos);
  } catch {
    // ignore
  }
}

function loadSavedLyricScale(): number {
  try {
    const raw = parseFloat(localStorage.getItem(LS_LYRICS_SCALE_KEY) || '');
    if (Number.isFinite(raw) && raw >= 0.6 && raw <= 1.8) return raw;
  } catch {
    // ignore
  }
  return 1.0;
}

function saveLyricScale(scale: number): void {
  try {
    localStorage.setItem(LS_LYRICS_SCALE_KEY, scale.toFixed(1));
  } catch {
    // ignore
  }
}

class Vienna3DApp {
  private root: HTMLElement;
  private audio = new AudioEngine();
  private crtGlCanvas: HTMLCanvasElement;
  private crtOverlayCanvas: HTMLCanvasElement;
  private crtRenderer: CrtAsciiRenderer;
  private stage!: ViennaStage;
  private cornerPanel!: TapeCornerPanel;
  private boxPanel!: PlaylistBoxPanel;
  private tutorialModal!: TutorialModal;
  private welcomeScreen: WelcomeScreen | null = null;
  private roomMoodAuto = true;
  private serverHourOffsetMs = 0;
  private weatherTimerId = 0;
  private theaterMode = false;
  private preTheaterStation: CameraStation = 'counter';
  private theaterIdleTimer = 0;
  private theaterPointerHandler: (() => void) | null = null;

  private shelfTapes: TapeItem[] = SHELF_TAPES.map((t) => ({ ...t }));
  private customTapes: TapeItem[] = [];
  private boxes: PlaylistBox[] = [];
  private activeTape: TapeItem | null = null;
  private isEntryAutoTape = false;
  private playableMap = new Map<string, boolean>();
  private activeTapeMissingAudio = false;
  private isSeeking = false;
  private lastFrameMs = performance.now();
  private lastCrtSyncMs = 0;
  private crtDirty = true;
  private rafId = 0;
  private destroyed = false;
  private docClickHandler: ((e: MouseEvent) => void) | null = null;

  // Playlist box playback queue
  private activeQueueBoxId: string | null = null;
  private activeQueueIds: string[] = [];
  private activeQueueIndex = -1;
  private shuffle = false;
  private repeat: RepeatMode = 'off';
  private endlessLoop = false;
  private loopRewindTimer = 0;
  private loopRewindStartMs = 0;
  private loopRewindDurMs = 1050;

  private isMobile = window.matchMedia('(max-width: 720px)').matches;
  // Keep album cover / poster effects minimal and subtle by default (user can boost anytime in Screen FX)
  private posterFxPreset = {
    glow: false,
    particles: false,
    spectrum: false,
    intensity: 0.3,
  };
  private settings: VisualSettings = {
    autoColor: true,
    themeIndex: 1,
    glow: false,
    particles: false,
    spectrum: false,
    calm: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    lyricsEnabled: loadSavedLyricsPref(),
    intensity: 0.3,
    crtEffects: true,
    crtShaderMode: 'classic',
    glyphSet: 'ascii',
    roomMood: 'golden',
    roomBloom: false,
    videoColor: true,
    videoFit: 'fill',
    videoDisplayMode: 'video',
    lyricPosition: loadSavedLyricPos(),
    lyricScale: loadSavedLyricScale(),
    lyricOffset: 0,
  };

  constructor(root: HTMLElement) {
    this.root = root;

    // Offscreen canvases matching the wide 1.45:1 3D CRT screen (crisp & fast GPU upload!)
    const crtW = this.isMobile ? 640 : 960;
    const crtH = this.isMobile ? 440 : 660;
    this.crtGlCanvas = document.createElement('canvas');
    this.crtOverlayCanvas = document.createElement('canvas');
    this.crtRenderer = new CrtAsciiRenderer(
      this.crtGlCanvas,
      this.crtOverlayCanvas
    );
    this.crtRenderer.setFixedSize(crtW, crtH);

    this.renderHud();
    this.initSidePanels();

    try {
      const viewport = this.root.querySelector<HTMLElement>('[data-viewport]')!;
      this.stage = new ViennaStage(viewport, this.isMobile, crtW, crtH, {
        onSelectTape: (tape) => {
          this.activeQueueBoxId = null;
          this.activeQueueIds = [];
          this.activeQueueIndex = -1;
          this.updateQueueBadge();
          void this.selectAndLoadTape(tape, true);
        },
        onBlankTapeClick: () => {
          this.openWorkbenchCorner('audio');
        },
        onSelectBox: (box) => {
          this.openBoxInspector(box.id);
        },
        onSelectBoxTape: (boxId, trackIdx) => {
          this.closeBoxInspector(false);
          this.startPlayingBox(boxId, trackIdx);
        },
        onNewBoxClick: () => {
          void this.createNewBoxAndOpen();
        },
        onDropTapeInBox: (tape, boxId) => {
          void this.addTapeToBox(boxId, tape.id, false);
        },
        onPlayerButton: (id) => {
          this.handleTransportButton(id);
        },
        onVolumeChange: (vol) => {
          this.audio.setVolume(vol);
          this.audio.playDetentTick();
          const slider = this.root.querySelector<HTMLInputElement>('[data-volume]');
          if (slider) slider.value = String(vol);
        },
        onScreenRipple: (nx, ny, power) => {
          this.crtRenderer.addRipple(nx, ny, power);
          if (power >= 1.0) this.audio.playCrtTap();
          this.crtDirty = true;
        },
        onScreenPointer: (nx, ny, active) => {
          this.crtRenderer.setPointer(nx, ny, active);
        },
        onStationChange: (station) => {
          this.syncStationButtons(station);
          if (station !== 'workbench') {
            this.cornerPanel.hide();
            this.stage?.setWorkbenchCreatedReady(false);
          }
          if (station !== 'box') {
            this.closeBoxInspector(false);
          }
        },
        onHoverTape: (tape, isBlank, sx, sy) => {
          this.updateHoverTooltip(tape, isBlank, sx, sy);
        },
        onHoverBox: (box, isNewSlot, sx, sy) => {
          if (box || isNewSlot) {
            this.updateBoxTooltip(box, isNewSlot, sx, sy);
          }
        },
        onToggleLamp: (isOn) => {
          this.audio.playLampSwitch(isOn);
          this.crtDirty = true;
          this.crtRenderer.showOsd(`OVERHEAD LAMP: ${isOn ? 'ON' : 'OFF'}`);
        },
        onHoverLamp: (hovering, isOn, sx, sy) => {
          this.updateLampTooltip(hovering, isOn, sx, sy);
        },
      });
    } catch (err) {
      this.showWebGlFallback(err);
      return;
    }

    this.applyCalmState();
    this.bindHudEvents();

    // Populate shop immediately on frame 1
    this.stage.setTapes(this.shelfTapes, this.customTapes);
    this.stage.setBoxes(this.boxes, this.getAllTapes());

    if (window.location.hash === '#counter') {
      this.stage.setStation('counter', true);
    } else if (window.location.hash === '#workbench') {
      this.openWorkbenchCorner('audio', true);
    } else if (window.location.hash === '#rainy') {
      this.roomMoodAuto = false;
      this.settings.roomMood = 'rainy';
      this.stage.setRoomMood('rainy');
      this.syncFxControls();
    } else if (window.location.hash === '#midnight') {
      this.roomMoodAuto = false;
      this.settings.roomMood = 'midnight';
      this.stage.setRoomMood('midnight');
      this.syncFxControls();
    } else if (window.location.hash === '#guide') {
      this.tutorialModal.open('nav');
    } else if (window.location.hash === '#guide-fx') {
      this.tutorialModal.open('fx');
    } else if (window.location.hash === '#box-demo') {
      const demoBox: PlaylistBox = {
        id: 'box-demo-preview',
        name: 'Late Night Mix',
        tapeIds: this.shelfTapes.slice(0, 7).map((t) => t.id),
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      this.boxes = [demoBox];
      this.syncShelfAndBoxes();
      this.openBoxInspector(demoBox.id, true);
    } else if (window.location.hash !== '#fx') {
      // Show the analog radio-static welcome screen on normal arrival (and #welcome)
      this.welcomeScreen = new WelcomeScreen(() => {
        this.audio.unlock();
        this.welcomeScreen = null;
        if (!this.activeTape) {
          this.startRandomShopTape();
        }
      });
    }

    if (this.roomMoodAuto) {
      this.initServerWeather();
    }

    if (document.fonts && document.fonts.ready) {
      void document.fonts.ready.then(() => {
        this.stage.redrawAllLabels();
      });
    }
    void this.bootstrap();
    this.rafId = requestAnimationFrame((t) => this.loop(t));
  }

  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.rafId) cancelAnimationFrame(this.rafId);
    try {
      this.audio.clearAudio();
    } catch {
      // ignore
    }
    this.stage?.dispose();
    this.crtRenderer?.dispose();
    this.cornerPanel?.destroy();
    this.boxPanel?.destroy();
    this.tutorialModal?.destroy();
    this.welcomeScreen?.destroy();
    if (this.weatherTimerId) window.clearTimeout(this.weatherTimerId);
    if (this.docClickHandler) {
      document.removeEventListener('click', this.docClickHandler, true);
      this.docClickHandler = null;
    }
    if (this.theaterPointerHandler) {
      window.removeEventListener('pointermove', this.theaterPointerHandler);
      window.removeEventListener('touchstart', this.theaterPointerHandler);
      this.theaterPointerHandler = null;
    }
    if (this.theaterIdleTimer) {
      window.clearTimeout(this.theaterIdleTimer);
      this.theaterIdleTimer = 0;
    }
    this.cancelEndlessRewind();
    document.body.classList.remove('theater-mode');
  }

  /** Determine base day ('golden') vs night ('midnight') from server clock. */
  private getBaseServerMood(): 'golden' | 'midnight' {
    const serverDate = new Date(Date.now() + this.serverHourOffsetMs);
    const h = serverDate.getHours();
    return h >= 6 && h < 19 ? 'golden' : 'midnight';
  }

  /** Sync day/midnight with server time and run occasional random passing rain showers in Auto mode. */
  private initServerWeather(): void {
    const applyAutoBase = (allowInitialRain: boolean) => {
      if (!this.roomMoodAuto || this.destroyed) return;
      const base = this.getBaseServerMood();
      const startRainy = allowInitialRain && Math.random() < 0.2;
      const next: RoomMood = startRainy ? 'rainy' : base;
      this.settings.roomMood = next;
      this.stage.setRoomMood(next);
      this.syncFxControls();
    };

    // Apply immediately using local clock, then refine with server /api/time
    applyAutoBase(false);

    void fetch('/api/time')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { iso?: string } | null) => {
        if (data?.iso) {
          const parsed = Date.parse(data.iso);
          if (Number.isFinite(parsed)) {
            this.serverHourOffsetMs = parsed - Date.now();
          }
        }
        applyAutoBase(true);
        this.scheduleNextWeatherTick();
      })
      .catch(() => {
        applyAutoBase(true);
        this.scheduleNextWeatherTick();
      });
  }

  private scheduleNextWeatherTick(): void {
    if (this.weatherTimerId) window.clearTimeout(this.weatherTimerId);
    if (this.destroyed || !this.roomMoodAuto) return;

    const currentlyRaining = this.settings.roomMood === 'rainy';
    // Passing rain showers last 35–65s; clear weather checks every 55–100s for random rain
    const delayMs = currentlyRaining
      ? (35 + Math.random() * 30) * 1000
      : (55 + Math.random() * 45) * 1000;

    this.weatherTimerId = window.setTimeout(() => {
      if (this.destroyed || !this.roomMoodAuto) return;
      if (this.settings.roomMood === 'rainy') {
        const base = this.getBaseServerMood();
        this.settings.roomMood = base;
        this.stage.setRoomMood(base);
        this.crtRenderer.showOsd(`WEATHER: ${base === 'golden' ? 'CLEARING UP' : 'CLEAR NIGHT'}`);
        this.syncFxControls();
      } else if (Math.random() < 0.28) {
        this.settings.roomMood = 'rainy';
        this.stage.setRoomMood('rainy');
        this.crtRenderer.showOsd('WEATHER: RAIN SHOWER');
        this.syncFxControls();
      } else {
        // Keep day/midnight synced if the hour rolled across 6am or 7pm
        const base = this.getBaseServerMood();
        if (this.settings.roomMood !== base) {
          this.settings.roomMood = base;
          this.stage.setRoomMood(base);
          this.syncFxControls();
        }
      }
      this.scheduleNextWeatherTick();
    }, delayMs);
  }

  private getAllTapes(): TapeItem[] {
    return [...this.customTapes, ...this.shelfTapes];
  }

  private getBoxedTapeIds(): Set<string> {
    const ids = new Set<string>();
    for (const b of this.boxes) {
      for (const tid of b.tapeIds) ids.add(tid);
    }
    return ids;
  }

  private getVisibleShelfTapes(): TapeItem[] {
    const boxed = this.getBoxedTapeIds();
    return this.shelfTapes.filter((t) => !boxed.has(t.id));
  }

  private getVisibleCustomTapes(): TapeItem[] {
    const boxed = this.getBoxedTapeIds();
    return this.customTapes.filter((t) => !boxed.has(t.id));
  }

  private getAvailableShelfTapes(): TapeItem[] {
    return [...this.getVisibleCustomTapes(), ...this.getVisibleShelfTapes()];
  }

  private syncShelfAndBoxes(): void {
    const all = this.getAllTapes();
    this.stage.setTapes(this.getVisibleShelfTapes(), this.getVisibleCustomTapes());
    this.stage.setBoxes(this.boxes, all);

    const openId = this.boxPanel.getOpenBoxId();
    if (openId) {
      const openBox = this.boxes.find((b) => b.id === openId) ?? null;
      this.stage.syncOpenBoxScene(openBox, all);
      if (openBox) this.boxPanel.update(openBox);
    }
    this.cornerPanel.refreshBoxButtons();
  }

  private findTapeById(id: string): TapeItem | undefined {
    return (
      this.customTapes.find((t) => t.id === id) ??
      this.shelfTapes.find((t) => t.id === id)
    );
  }

  private initSidePanels(): void {
    this.tutorialModal = new TutorialModal();

    this.cornerPanel = new TapeCornerPanel({
      getBoxes: () => this.boxes,
      onDraftChange: (draft) => {
        this.stage?.updateWorkbenchDraft(draft);
      },
      onStartCrafting: () => {
        // Audible & visual cassette fast-reeling while recording/crafting the new tape!
        this.audio.playCassetteReeling(1.1);
        this.stage.triggerWorkbenchReel(1.1);
      },
      onTapeCreated: (tape) => {
        this.customTapes.unshift(tape);
        this.playableMap.set(tape.id, true);
        this.syncShelfAndBoxes();
        this.stage.setWorkbenchCreatedReady(true);
      },
      onPlaceOnShelf: (tape) => {
        this.cornerPanel.hide();
        this.stage.setWorkbenchCreatedReady(false);
        this.audio.playCassetteAdded();
        this.stage.animateNewTapeToShelf(tape.id);
      },
      onPlaceInBox: (tape, boxId) => {
        this.cornerPanel.hide();
        this.stage.setWorkbenchCreatedReady(false);
        void this.addTapeToBox(boxId, tape.id, true);
      },
      onCreateBoxAndPlace: (tape) => {
        this.cornerPanel.hide();
        this.stage.setWorkbenchCreatedReady(false);
        void (async () => {
          const box = await this.createNewBox(`${tape.title} Mix`);
          await this.addTapeToBox(box.id, tape.id, true);
        })();
      },
      onPlayNow: (tape) => {
        this.cornerPanel.hide();
        this.stage.setWorkbenchCreatedReady(false);
        void this.selectAndLoadTape(tape, true);
      },
      onClose: () => {
        this.cornerPanel.hide();
        this.stage.setWorkbenchCreatedReady(false);
        this.stage.setStation('shelf');
      },
    });

    this.boxPanel = new PlaylistBoxPanel({
      getTapes: () => this.getAllTapes(),
      getAvailableShelfTapes: () => this.getAvailableShelfTapes(),
      getActiveTapeId: () => this.activeTape?.id ?? null,
      getShuffle: () => this.shuffle,
      getRepeat: () => this.repeat,
      onRename: (boxId, name) => {
        const box = this.boxes.find((b) => b.id === boxId);
        if (!box) return;
        box.name = name || 'Untitled Box';
        const all = this.getAllTapes();
        this.stage.updateSingleBoxVisual(box, all);
        if (this.boxPanel.getOpenBoxId() === box.id) {
          this.stage.syncOpenBoxScene(box, all);
        }
        this.updateQueueBadge();
        void savePlaylistBox(box);
      },
      onAddTape: (boxId, tapeId) => {
        void this.addTapeToBox(boxId, tapeId, false);
      },
      onReorderTape: (boxId, fromIdx, toIdx) => {
        const box = this.boxes.find((b) => b.id === boxId);
        if (!box) return;
        const next = [...box.tapeIds];
        const [moved] = next.splice(fromIdx, 1);
        next.splice(toIdx, 0, moved);
        box.tapeIds = next;
        this.audio.playCassetteAdded();
        const all = this.getAllTapes();
        this.stage.updateSingleBoxVisual(box, all);
        this.stage.syncOpenBoxScene(box, all);
        this.boxPanel.update(box);
        void savePlaylistBox(box);
      },
      onRemoveTape: (boxId, idx) => {
        const box = this.boxes.find((b) => b.id === boxId);
        if (!box) return;
        box.tapeIds = box.tapeIds.filter((_, i) => i !== idx);
        this.audio.playCassetteAdded();
        void savePlaylistBox(box);
        // Removing a tape from a box puts it physically back onto the shelf!
        this.syncShelfAndBoxes();
      },
      onPlayBox: (boxId, startIdx) => {
        this.closeBoxInspector(false);
        this.startPlayingBox(boxId, startIdx);
      },
      onToggleShuffle: () => {
        this.shuffle = !this.shuffle;
        this.audio.playToggleSwitch(this.shuffle);
      },
      onCycleRepeat: () => {
        this.repeat =
          this.repeat === 'off' ? 'all' : this.repeat === 'all' ? 'one' : 'off';
        this.audio.playToggleSwitch(this.repeat !== 'off');
      },
      onDeleteBox: (boxId) => {
        void (async () => {
          this.audio.playDeleteSfx();
          this.closeBoxInspector(true);
          this.boxes = this.boxes.filter((b) => b.id !== boxId);
          await deletePlaylistBox(boxId);
          if (this.activeQueueBoxId === boxId) {
            this.activeQueueBoxId = null;
            this.activeQueueIds = [];
            this.activeQueueIndex = -1;
            this.updateQueueBadge();
          }
          // All tapes inside the deleted box automatically return to the shelf!
          this.syncShelfAndBoxes();
        })();
      },
      onClose: () => {
        this.closeBoxInspector(true);
      },
    });
  }

  private openWorkbenchCorner(mode: 'audio' | 'video', immediate = false): void {
    this.closeBoxInspector(false);
    this.stage.setStation('workbench', immediate);
    this.cornerPanel.show(mode);
  }

  private openBoxInspector(boxId: string, immediate = false): void {
    const box = this.boxes.find((b) => b.id === boxId);
    if (!box) return;
    this.cornerPanel.hide();
    if (!immediate) this.audio.playBoxOpen();
    this.stage.setOpenBox(box.id);
    this.stage.syncOpenBoxScene(box, this.getAllTapes());
    this.stage.setStation('box', immediate);
    this.boxPanel.open(box);
  }

  private closeBoxInspector(returnToShelf = false): void {
    const wasOpen = this.stage?.getStation() === 'box';
    this.stage?.setOpenBox(null);
    this.boxPanel.close();
    if (returnToShelf && wasOpen) {
      this.audio.playBoxClose();
      this.stage.setStation('shelf');
    }
  }

  private async createNewBox(name?: string): Promise<PlaylistBox> {
    const box: PlaylistBox = {
      id: `box-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: name || `Playlist Box ${this.boxes.length + 1}`,
      tapeIds: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    this.boxes.push(box);
    await savePlaylistBox(box);
    this.syncShelfAndBoxes();
    return box;
  }

  private async createNewBoxAndOpen(): Promise<void> {
    this.audio.playMechanicalClunk('load');
    const box = await this.createNewBox();
    this.openBoxInspector(box.id);
  }

  private async addTapeToBox(
    boxId: string,
    tapeId: string,
    fromWorkbench: boolean
  ): Promise<void> {
    const box = this.boxes.find((b) => b.id === boxId);
    if (!box) return;

    if (!box.tapeIds.includes(tapeId) && box.tapeIds.length >= MAX_BOX_CAPACITY) {
      this.crtRenderer.showOsd(`BOX FULL (${MAX_BOX_CAPACITY}/${MAX_BOX_CAPACITY})`);
      window.alert(`"${box.name}" is full (max ${MAX_BOX_CAPACITY} tapes). Remove a tape or create a new box.`);
      return;
    }

    // Physical exclusivity: remove from any other box first
    for (const other of this.boxes) {
      if (other.id !== box.id && other.tapeIds.includes(tapeId)) {
        other.tapeIds = other.tapeIds.filter((id) => id !== tapeId);
        void savePlaylistBox(other);
      }
    }

    if (!box.tapeIds.includes(tapeId)) {
      box.tapeIds = [...box.tapeIds, tapeId];
    }
    await savePlaylistBox(box);

    // If user is already inspecting this box in the 3D Open Box scene, slot it in live immediately!
    if (this.stage.getStation() === 'box' && this.boxPanel.getOpenBoxId() === box.id) {
      this.audio.playCassetteAdded();
      this.syncShelfAndBoxes();
      return;
    }

    // Otherwise fly the tape smoothly into the wooden box on the shelf, play cassette-slotted foley on landing!
    this.stage.animateTapeIntoBox(
      tapeId,
      boxId,
      fromWorkbench,
      () => {
        this.audio.playCassetteAdded();
        this.syncShelfAndBoxes();
      },
      this.findTapeById(tapeId)
    );
  }

  private startPlayingBox(boxId: string, startIndex = 0): void {
    const box = this.boxes.find((b) => b.id === boxId);
    if (!box || box.tapeIds.length === 0) return;

    const ids = box.tapeIds.filter((id) => Boolean(this.findTapeById(id)));
    if (ids.length === 0) return;
    const prevIdx = this.activeQueueIndex;
    this.activeQueueBoxId = box.id;

    if (this.shuffle) {
      const first = ids[Math.min(startIndex, ids.length - 1)];
      const rest = ids.filter((_, i) => i !== Math.min(startIndex, ids.length - 1));
      for (let i = rest.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [rest[i], rest[j]] = [rest[j], rest[i]];
      }
      this.activeQueueIds = [first, ...rest];
      this.activeQueueIndex = 0;
    } else {
      this.activeQueueIds = ids;
      this.activeQueueIndex = Math.max(0, Math.min(ids.length - 1, startIndex));
    }

    if (this.activeTape) {
      this.audio.playTapeScrub(startIndex < prevIdx ? 'rew' : 'fwd');
    }

    this.updateQueueBadge();
    const tape = this.findTapeById(this.activeQueueIds[this.activeQueueIndex]);
    if (tape) void this.selectAndLoadTape(tape, true);
  }

  private playNextInQueue(manual: boolean): void {
    if (this.activeQueueIds.length === 0) return;
    let nextIdx = this.activeQueueIndex + 1;
    if (nextIdx >= this.activeQueueIds.length) {
      if (this.repeat === 'all' || manual) nextIdx = 0;
      else return;
    }
    this.activeQueueIndex = nextIdx;
    this.updateQueueBadge();
    const tape = this.findTapeById(this.activeQueueIds[nextIdx]);
    if (tape) void this.selectAndLoadTape(tape, true);
  }

  private playPrevInQueue(): void {
    if (this.activeQueueIds.length === 0) return;
    const prevIdx =
      (this.activeQueueIndex - 1 + this.activeQueueIds.length) %
      this.activeQueueIds.length;
    this.activeQueueIndex = prevIdx;
    this.updateQueueBadge();
    const tape = this.findTapeById(this.activeQueueIds[prevIdx]);
    if (tape) void this.selectAndLoadTape(tape, true);
  }

  private updateQueueBadge(): void {
    const el = this.root.querySelector<HTMLElement>('[data-queue-pill]');
    if (!el) return;
    const box = this.boxes.find((b) => b.id === this.activeQueueBoxId);
    if (!box || this.activeQueueIds.length === 0) {
      el.classList.add('hidden');
      return;
    }
    el.textContent = `BOX: ${box.name} (${this.activeQueueIndex + 1}/${this.activeQueueIds.length})`;
    el.classList.remove('hidden');
  }

  private showWebGlFallback(err: unknown): void {
    const msg = err instanceof Error ? err.message : 'WebGL initialization failed.';
    this.root.innerHTML = `
      <div class="webgl-fallback">
        <h1 style="font-family: var(--font-display); letter-spacing: 0.14em; margin-bottom: 8px;">VIENNA</h1>
        <p style="max-width: 480px; color: var(--ink-secondary); line-height: 1.6; margin: 0 0 12px;">
          The 3D record shop requires WebGL 2 to render. On Firefox, this usually happens when hardware acceleration is off, WebGL is disabled, or the GPU process needs a restart.
        </p>
        <code style="font-family: var(--font-mono); font-size: 0.74rem; color: var(--ink-muted); max-width: 560px; word-break: break-word; padding: 8px 12px; background: rgba(51,38,27,0.06); border: 1px solid var(--paper-border-soft);">${this.escapeHtml(msg)}</code>
        <div style="margin-top: 16px; display: flex; gap: 10px;">
          <button type="button" class="btn-primary" onclick="location.reload()">Retry</button>
        </div>
      </div>
    `;
  }

  private renderHud(): void {
    this.root.innerHTML = `
      <div class="stage-viewport" data-viewport></div>
      <div class="film-vignette"></div>
      <div class="film-grain"></div>

      <div class="tape-tooltip hidden" data-tooltip></div>

      <button
        type="button"
        class="theater-exit-pill hidden"
        data-theater-exit
        title="Exit Theater Mode (Esc / T)"
      >
        × Exit Theater <kbd>ESC</kbd>
      </button>

      <div class="hud-layer">
        <!-- Top HUD Bar -->
        <header class="hud-top">
          <div class="hud-pill-group">
            <span class="hud-brand">VIENNA</span>
            <span class="hud-divider"></span>
            <button type="button" class="btn-toggle active" data-station="shelf">Shelf</button>
            <button type="button" class="btn-toggle" data-station="counter">Counter</button>
            <button type="button" class="btn-toggle" data-station="workbench">Make a Tape</button>
            <span class="hud-divider"></span>
            <button type="button" class="btn-ghost" data-new-box-top>+ New Box</button>
            <button type="button" class="btn-ghost" data-guide-btn title="Shop tutorial & Screen FX guide">? Guide</button>
          </div>

          <div class="hud-pill-group">
            <button
              type="button"
              class="btn-toggle active hidden"
              data-video-mode-top
              title="Switch between Live Video ASCII and Album Cover ASCII (V)"
            >
              CRT: VIDEO
            </button>
            <button
              type="button"
              class="btn-toggle ${this.settings.lyricsEnabled ? 'lyrics-on' : ''}"
              data-lyrics-toggle
              title="Toggle API-fetched ASCII lyrics (L)"
            >
              LYRICS: <strong data-lyrics-state>${this.settings.lyricsEnabled ? 'ON' : 'OFF'}</strong>
            </button>
            <span class="lyric-chip" data-lyric-chip>${this.settings.lyricsEnabled ? 'standby' : 'off'}</span>
            <span class="hud-divider"></span>
            <button
              type="button"
              class="btn-toggle ${this.settings.calm ? 'active' : ''}"
              data-calm-btn
              title="Reduce motion, parallax and flicker (C)"
            >
              Calm
            </button>
            <button
              type="button"
              class="btn-toggle"
              data-theater-btn
              title="Theater mode — hide all UI & zoom to CRT (T)"
            >
              ⛶ Theater
            </button>
            <button type="button" class="btn-ghost btn-linux-trigger" data-fx-popover-btn>&gt;_ Screen FX</button>
            <button type="button" class="btn-primary" data-open-youtube>+ YouTube</button>
          </div>
        </header>

        <!-- Screen FX Popover (Linux X11 / TUI Terminal Menu) -->
        <div class="fx-popover linux-menu hidden" data-fx-popover role="dialog" aria-label="vienna-crt-fx Linux menu">
          <div class="linux-titlebar">
            <span class="linux-title-text">■ vienna-crt-fx — /dev/crt0</span>
            <span class="linux-wm-btns">
              <button type="button" class="linux-wm-btn" data-fx-close title="Close (Esc)">×</button>
            </span>
          </div>
          <div class="linux-menubar">
            <span><u>F</u>ile</span>
            <span><u>S</u>hader</span>
            <span><u>V</u>ideo</span>
            <span><u>L</u>yrics</span>
            <button type="button" class="linux-menu-help" data-fx-help><u>H</u>elp</button>
          </div>

          <div class="linux-body">
            <div class="linux-group">
              <div class="fx-section-label">[ CRT_SHADER ]</div>
              <div class="fx-row" data-shader-mode-bar>
                <button type="button" class="btn-toggle active" data-shader-mode="classic">classic</button>
                <button type="button" class="btn-toggle" data-shader-mode="vhs">vhs</button>
                <button type="button" class="btn-toggle" data-shader-mode="pvm">pvm</button>
                <button type="button" class="btn-toggle" data-shader-mode="glitch">glitch</button>
                <button type="button" class="btn-toggle" data-shader-mode="gameboy">gameboy</button>
                <button type="button" class="btn-toggle" data-shader-mode="thermal">thermal</button>
              </div>
            </div>

            <div class="linux-group">
              <div class="fx-section-label">[ GLYPH_ATLAS ]</div>
              <div class="fx-row" data-glyph-bar>
                <button type="button" class="btn-toggle active" data-glyph="ascii">ascii</button>
                <button type="button" class="btn-toggle" data-glyph="blocks">blocks</button>
                <button type="button" class="btn-toggle" data-glyph="matrix">matrix</button>
              </div>
            </div>

            <div class="linux-group">
              <div class="fx-section-label">[ ROOM_ATMOSPHERE ]</div>
              <div class="fx-row" data-mood-bar>
                <button type="button" class="btn-toggle active" data-mood="auto">auto</button>
                <button type="button" class="btn-toggle" data-mood="golden">golden</button>
                <button type="button" class="btn-toggle" data-mood="rainy">rainy</button>
                <button type="button" class="btn-toggle" data-mood="midnight">midnight</button>
              </div>
              <div class="fx-row linux-checks" style="margin-top:6px;">
                <button type="button" class="btn-toggle ${this.settings.roomBloom ? 'active' : ''}" data-room-bloom>3d_bloom</button>
              </div>
            </div>

            <div class="linux-group">
              <div class="fx-section-label">[ CRT_COLOUR_THEME ]</div>
              <div class="fx-row" data-theme-bar>
                <button type="button" class="btn-toggle active" data-theme="auto">auto</button>
                ${THEMES.map(
                  (th, idx) =>
                    `<button type="button" class="btn-toggle" data-theme="${idx}">${th.name.toLowerCase()}</button>`
                ).join('')}
              </div>
            </div>

            <div class="linux-group">
              <div class="fx-section-label">[ SHADER_FX ]</div>
              <div class="fx-row linux-checks" data-fx-bar>
                <button type="button" class="btn-toggle ${this.settings.glow ? 'active' : ''}" data-fx="glow">glow</button>
                <button type="button" class="btn-toggle ${this.settings.particles ? 'active' : ''}" data-fx="particles">sparks</button>
                <button type="button" class="btn-toggle ${this.settings.spectrum ? 'active' : ''}" data-fx="spectrum">eq</button>
                <button type="button" class="btn-toggle ${this.settings.crtEffects ? 'active' : ''}" data-fx="crt">crt</button>
              </div>
            </div>

            <div class="linux-group" data-video-fx-section>
              <div class="fx-section-label">[ VIDEO_SOURCE ]</div>
              <div class="fx-row">
                <button type="button" class="btn-toggle active" data-video-mode-fx>src:live_video</button>
                <button type="button" class="btn-toggle active" data-video-color>rgb:on</button>
                <button type="button" class="btn-toggle" data-video-fit>fit:fill</button>
              </div>
            </div>

            <div class="linux-group">
              <div class="fx-section-label">[ LYRICS_HUD ]</div>
              <div class="fx-row" data-lyric-pos-bar>
                <button type="button" class="btn-toggle ${this.settings.lyricPosition === 'top' ? 'active' : ''}" data-lyric-pos="top">top</button>
                <button type="button" class="btn-toggle ${this.settings.lyricPosition === 'center' ? 'active' : ''}" data-lyric-pos="center">center</button>
                <button type="button" class="btn-toggle ${this.settings.lyricPosition === 'bottom' ? 'active' : ''}" data-lyric-pos="bottom">bottom</button>
              </div>
              <label class="slider-inline" style="margin-top:7px;">
                <span>size</span>
                <input type="range" min="0.6" max="1.8" step="0.1" value="${this.settings.lyricScale}" data-lyric-scale />
                <span data-lyric-scale-val>${this.settings.lyricScale.toFixed(1)}x</span>
              </label>
              <div class="fx-row" style="align-items: center; margin-top:6px;">
                <span class="linux-inline-lbl">sync:</span>
                <button type="button" class="btn-toggle" data-offset="-5" title="Pull lyrics 5s earlier">-5s</button>
                <button type="button" class="btn-toggle" data-offset="-0.5" title="Pull lyrics 0.5s earlier">-0.5s</button>
                <button type="button" class="btn-toggle" data-offset="0" title="Reset sync to 0.0s">0s</button>
                <button type="button" class="btn-toggle" data-offset="0.5" title="Delay lyrics 0.5s later">+0.5s</button>
                <button type="button" class="btn-toggle" data-offset="5" title="Delay lyrics 5s later">+5s</button>
                <span class="lyric-chip" data-offset-val>0.0s</span>
              </div>
              <label class="slider-inline" style="margin-top:5px;" title="Negative = lyrics earlier · Positive = lyrics later">
                <span>shift</span>
                <input type="range" min="-30" max="30" step="0.5" value="0" data-offset-slider />
                <span style="font-size:0.6rem; opacity:0.75;">-early/+late</span>
              </label>
            </div>

            <div class="linux-group">
              <div class="fx-section-label">[ SIGNAL_GAIN ]</div>
              <label class="slider-inline">
                <span>gain</span>
                <input type="range" min="0" max="2.5" step="0.1" value="${this.settings.intensity}" data-intensity />
                <span data-intensity-val>${this.settings.intensity.toFixed(1)}x</span>
              </label>
            </div>
          </div>

          <div class="linux-statusbar">
            <span>tty1 · vienna@crt:~#</span>
            <span>[ESC] close · 60Hz</span>
          </div>
        </div>

        <!-- Bottom Transport Dock -->
        <footer class="hud-bottom-wrap">
          <div class="attach-banner hidden" data-attach-banner>
            <div>
              <strong>No MP3 attached to this shelf tape yet</strong>
              <small data-attach-hint>Attach an MP3 (saved privately in your browser) to play with ASCII visuals &amp; API lyrics.</small>
            </div>
            <button type="button" class="btn-primary" data-attach-btn>Attach MP3</button>
            <input type="file" accept="audio/*" class="hidden" data-attach-input />
          </div>

          <div class="transport-dock">
            <div class="now-playing">
              <span class="status-dot" data-status-dot></span>
              <div class="now-playing-text">
                <div class="now-playing-title">
                  <span data-np-title>Pick a cassette or playlist box</span>
                  <span class="queue-pill hidden" data-queue-pill></span>
                </div>
                <div class="now-playing-sub" data-np-sub>Click a tape to play, or drag it into a wooden playlist box</div>
              </div>
            </div>

            <div class="dock-controls">
              <button type="button" class="dock-btn" data-btn="rew" disabled title="Rewind 10s / Previous">◄◄</button>
              <button type="button" class="dock-btn primary" data-btn="play" disabled title="Play / Pause (Space)">► PLAY</button>
              <button type="button" class="dock-btn" data-btn="fwd" disabled title="Forward 10s / Next">►►</button>
              <button type="button" class="dock-btn" data-btn="eject" disabled title="Eject tape (E)">⏏</button>
              <button type="button" class="dock-btn" data-loop-btn title="Endless loop — auto-rewind with reeling sound &amp; replay (R)">↻ LOOP</button>
            </div>

            <div class="dock-seek">
              <span data-time-cur>00:00</span>
              <input type="range" min="0" max="1000" value="0" disabled data-seek />
              <span data-time-dur>00:00</span>
            </div>

            <div class="dock-right">
              <label class="vol-inline">
                <span>VOL</span>
                <input type="range" min="0" max="1" step="0.02" value="0.85" data-volume />
              </label>
              <button type="button" class="link-btn hidden" data-upload-lrc>Upload .lrc</button>
              <input type="file" accept=".lrc,text/plain" class="hidden" data-lrc-input />
              <button type="button" class="btn-danger hidden" data-delete-custom>Delete tape</button>
            </div>
          </div>
        </footer>
      </div>
    `;
  }

  private async bootstrap(): Promise<void> {
    const [customs, overrides, boxes] = await Promise.all([
      getAllCustomTapes(),
      getAllShelfOverrides(),
      getAllPlaylistBoxes(),
    ]);
    this.customTapes = customs;
    this.boxes = boxes;
    for (const c of customs) this.playableMap.set(c.id, true);

    for (const tape of this.shelfTapes) {
      const ov = overrides.get(tape.id);
      if (ov?.audioBlob) tape.audioBlob = ov.audioBlob;
      if (ov?.posterBlob) tape.posterBlob = ov.posterBlob;
      if (ov?.lrcText) tape.lrcText = ov.lrcText;

      if (tape.audioBlob || tape.slug === 'about-you' || tape.youtubeId) {
        this.playableMap.set(tape.id, true);
      } else if (tape.audioUrl) {
        void fetch(tape.audioUrl, { method: 'HEAD' })
          .then((res) => {
            const ct = res.headers.get('content-type') ?? '';
            if (res.ok && !ct.includes('text/html')) {
              this.playableMap.set(tape.id, true);
            }
          })
          .catch(() => {});
      }
    }

    // Enforce max 10 capacity defensively on loaded boxes
    for (const b of this.boxes) {
      if (b.tapeIds.length > MAX_BOX_CAPACITY) {
        b.tapeIds = b.tapeIds.slice(0, MAX_BOX_CAPACITY);
        void savePlaylistBox(b);
      }
    }

    // Seed one empty starter wooden playlist box on the shelf if none exist yet
    // (kept empty so all 10 preloaded shelf tapes stay visibly on the shelf until moved in!)
    if (this.boxes.length === 0) {
      const starter: PlaylistBox = {
        id: 'box-starter-late-night',
        name: 'Late Night Mix',
        tapeIds: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      this.boxes.push(starter);
      void savePlaylistBox(starter);
    }

    if (window.location.hash === '#box-demo') {
      return;
    }
    this.syncShelfAndBoxes();

    if (window.location.hash === '#box' && this.boxes.length > 0) {
      this.openBoxInspector(this.boxes[0].id, true);
    }
  }

  private bindHudEvents(): void {
    window.addEventListener('resize', () => this.stage.resize());

    // Station buttons (Shelf / Counter / Make a Tape)
    this.root.querySelectorAll<HTMLButtonElement>('[data-station]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const st = btn.dataset.station as CameraStation;
        if (st === 'workbench') {
          this.openWorkbenchCorner('audio');
        } else {
          this.stage.setStation(st);
        }
      });
    });

    this.root.querySelector('[data-new-box-top]')?.addEventListener('click', () => {
      void this.createNewBoxAndOpen();
    });

    this.root.querySelector('[data-guide-btn]')?.addEventListener('click', () => {
      this.tutorialModal.open('nav');
    });

    this.root.querySelector('[data-fx-help]')?.addEventListener('click', () => {
      this.root.querySelector('[data-fx-popover]')?.classList.add('hidden');
      this.tutorialModal.open('fx');
    });

    this.root.querySelector('[data-open-youtube]')?.addEventListener('click', () => {
      this.openWorkbenchCorner('video');
    });

    this.root.querySelector('[data-lyrics-toggle]')?.addEventListener('click', () => {
      this.toggleLyrics();
    });

    this.root.querySelector('[data-calm-btn]')?.addEventListener('click', () => {
      this.toggleCalm();
    });

    this.root.querySelector('[data-theater-btn]')?.addEventListener('click', () => {
      this.setTheaterMode(!this.theaterMode);
    });

    this.root.querySelector('[data-theater-exit]')?.addEventListener('click', () => {
      this.setTheaterMode(false);
    });

    this.theaterPointerHandler = () => {
      if (this.theaterMode) this.wakeTheaterExitPill();
    };
    window.addEventListener('pointermove', this.theaterPointerHandler, { passive: true });
    window.addEventListener('touchstart', this.theaterPointerHandler, { passive: true });

    const fxBtn = this.root.querySelector('[data-fx-popover-btn]')!;
    const fxPop = this.root.querySelector('[data-fx-popover]')!;
    fxBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      fxPop.classList.toggle('hidden');
    });
    this.root.querySelector('[data-fx-close]')?.addEventListener('click', () => {
      fxPop.classList.add('hidden');
    });
    if (window.location.hash === '#fx') {
      fxPop.classList.remove('hidden');
    }
    document.addEventListener('click', (e) => {
      if (
        !fxPop.classList.contains('hidden') &&
        !fxPop.contains(e.target as Node) &&
        e.target !== fxBtn
      ) {
        fxPop.classList.add('hidden');
      }
    });

    this.root.querySelector('[data-shader-mode-bar]')?.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-shader-mode]');
      if (!btn) return;
      const mode = btn.dataset.shaderMode as CrtShaderMode;
      this.settings.crtShaderMode = mode;
      this.crtRenderer.showOsd(`SHADER: ${mode.toUpperCase()}`);
      this.syncFxControls();
    });

    this.root.querySelector('[data-glyph-bar]')?.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-glyph]');
      if (!btn) return;
      const g = btn.dataset.glyph as GlyphSetId;
      this.settings.glyphSet = g;
      this.crtRenderer.showOsd(`ATLAS: ${g.toUpperCase()}`);
      this.syncFxControls();
    });

    this.root.querySelector('[data-mood-bar]')?.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-mood]');
      if (!btn) return;
      const val = btn.dataset.mood!;
      if (val === 'auto') {
        this.roomMoodAuto = true;
        const base = this.getBaseServerMood();
        this.settings.roomMood = base;
        this.stage.setRoomMood(base);
        this.scheduleNextWeatherTick();
        this.crtRenderer.showOsd(`ROOM: AUTO (${base.toUpperCase()})`);
      } else {
        this.roomMoodAuto = false;
        if (this.weatherTimerId) window.clearTimeout(this.weatherTimerId);
        const mood = val as RoomMood;
        this.settings.roomMood = mood;
        this.stage.setRoomMood(mood);
        this.crtRenderer.showOsd(`ROOM: ${mood.toUpperCase()}`);
      }
      this.syncFxControls();
    });

    this.root.querySelector('[data-room-bloom]')?.addEventListener('click', () => {
      this.settings.roomBloom = !this.settings.roomBloom;
      this.stage.setRoomBloom(this.settings.roomBloom);
      this.syncFxControls();
    });

    this.root.querySelector('[data-theme-bar]')?.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-theme]');
      if (!btn) return;
      const val = btn.dataset.theme!;
      this.settings.videoColor = false;
      if (val === 'auto') {
        this.settings.autoColor = true;
        this.crtRenderer.showOsd('COLOUR: AUTO CYCLE');
      } else {
        this.settings.autoColor = false;
        this.settings.themeIndex = parseInt(val, 10);
        this.crtRenderer.showOsd(
          `THEME: ${THEMES[this.settings.themeIndex].name.toUpperCase()}`
        );
      }
      this.syncFxControls();
    });

    this.root.querySelector('[data-video-mode-top]')?.addEventListener('click', () => {
      this.toggleVideoDisplayMode();
    });
    this.root.querySelector('[data-video-mode-fx]')?.addEventListener('click', () => {
      this.toggleVideoDisplayMode();
    });

    this.root.querySelector('[data-video-color]')?.addEventListener('click', () => {
      this.settings.videoColor = !this.settings.videoColor;
      this.crtRenderer.showOsd(
        this.settings.videoColor ? 'VIDEO COLOUR: ON' : 'VIDEO COLOUR: THEME'
      );
      this.syncFxControls();
    });
    this.root.querySelector('[data-video-fit]')?.addEventListener('click', () => {
      this.settings.videoFit = this.settings.videoFit === 'fill' ? 'fit' : 'fill';
      this.crtRenderer.showOsd(`FRAME: ${this.settings.videoFit.toUpperCase()}`);
      this.syncFxControls();
    });

    this.root.querySelector('[data-lyric-pos-bar]')?.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-lyric-pos]');
      if (!btn) return;
      const pos = btn.dataset.lyricPos as 'top' | 'center' | 'bottom';
      this.settings.lyricPosition = pos;
      saveLyricPos(pos);
      this.crtRenderer.showOsd(`LYRICS POS: ${pos.toUpperCase()}`);
      this.syncFxControls();
    });

    const lyricScaleSlider = this.root.querySelector<HTMLInputElement>('[data-lyric-scale]')!;
    lyricScaleSlider.addEventListener('input', () => {
      this.audio.playDetentTick();
      this.settings.lyricScale = parseFloat(lyricScaleSlider.value);
      saveLyricScale(this.settings.lyricScale);
      this.root.querySelector('[data-lyric-scale-val]')!.textContent =
        `${this.settings.lyricScale.toFixed(1)}x`;
      this.crtRenderer.invalidateLyrics();
      this.crtDirty = true;
      this.crtRenderer.showOsd(`LYRICS SIZE: ${this.settings.lyricScale.toFixed(1)}x`);
    });

    const applyLyricOffset = (nextOffset: number) => {
      const clamped = Math.max(-60, Math.min(60, Math.round(nextOffset * 10) / 10));
      this.settings.lyricOffset = clamped;
      this.syncOffsetUi();
      this.crtRenderer.invalidateLyrics();
      this.crtDirty = true;
      this.crtRenderer.showOsd(
        `LYRICS SYNC: ${clamped >= 0 ? '+' : ''}${clamped.toFixed(1)}s`
      );
      if (this.activeTape) {
        this.activeTape.lyricOffset = clamped;
        saveTapeOffset(this.activeTape.id, clamped);
        if (this.activeTape.source === 'custom') {
          void updateCustomTapePatch(this.activeTape.id, { lyricOffset: clamped });
        }
      }
    };

    this.root.querySelectorAll<HTMLButtonElement>('[data-offset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const delta = parseFloat(btn.dataset.offset!);
        applyLyricOffset(delta === 0 ? 0 : this.settings.lyricOffset + delta);
      });
    });

    const offsetSlider = this.root.querySelector<HTMLInputElement>('[data-offset-slider]');
    offsetSlider?.addEventListener('input', () => {
      this.audio.playDetentTick();
      applyLyricOffset(parseFloat(offsetSlider.value));
    });

    this.root.querySelector('[data-fx-bar]')?.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-fx]');
      if (!btn) return;
      const key = btn.dataset.fx!;
      if (key === 'glow') this.settings.glow = !this.settings.glow;
      if (key === 'particles') this.settings.particles = !this.settings.particles;
      if (key === 'spectrum') this.settings.spectrum = !this.settings.spectrum;
      if (key === 'crt') this.settings.crtEffects = !this.settings.crtEffects;
      if (!this.isShowingLiveVideo()) this.capturePosterFxPreset();
      this.syncFxControls();
    });

    const intSlider = this.root.querySelector<HTMLInputElement>('[data-intensity]')!;
    intSlider.addEventListener('input', () => {
      this.audio.playDetentTick();
      this.settings.intensity = parseFloat(intSlider.value);
      this.root.querySelector('[data-intensity-val]')!.textContent =
        `${this.settings.intensity.toFixed(1)}x`;
      if (!this.isShowingLiveVideo()) this.capturePosterFxPreset();
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-btn]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.btn as PlayerButtonId;
        this.stage.player.pressButtonVisual(id);
        this.handleTransportButton(id);
      });
    });

    this.root.querySelector('[data-loop-btn]')?.addEventListener('click', () => {
      this.toggleEndlessLoop();
    });

    // Global subtle tactile click SFX for all paper & Linux menu buttons
    this.docClickHandler = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (target.closest('.welcome-overlay')) return;
      const btn = target.closest<HTMLButtonElement>('button:not(:disabled)');
      if (!btn) return;
      // Dedicated foley buttons handle their own sound
      if (
        btn.hasAttribute('data-btn') ||
        btn.hasAttribute('data-loop-btn') ||
        btn.hasAttribute('data-close-box') ||
        btn.hasAttribute('data-lyrics-toggle') ||
        btn.hasAttribute('data-calm-btn') ||
        btn.hasAttribute('data-video-mode-top') ||
        btn.hasAttribute('data-shuf') ||
        btn.hasAttribute('data-rep') ||
        btn.hasAttribute('data-del-box') ||
        btn.hasAttribute('data-delete-custom')
      ) {
        return;
      }
      if (btn.closest('.linux-menu') || btn.classList.contains('btn-linux-trigger')) {
        this.audio.playUiClick('linux');
      } else {
        this.audio.playUiClick('paper');
      }
    };
    document.addEventListener('click', this.docClickHandler, true);

    const seek = this.root.querySelector<HTMLInputElement>('[data-seek]')!;
    seek.addEventListener('pointerdown', () => {
      this.isSeeking = true;
    });
    seek.addEventListener('input', () => {
      const dur = this.audio.duration;
      if (dur > 0) {
        const target = (parseFloat(seek.value) / 1000) * dur;
        this.root.querySelector('[data-time-cur]')!.textContent = formatTime(target);
      }
    });
    const commitSeek = () => {
      if (!this.isSeeking) return;
      this.isSeeking = false;
      const dur = this.audio.duration;
      if (dur > 0) {
        const targetSec = (parseFloat(seek.value) / 1000) * dur;
        const dir = targetSec < this.audio.currentTime ? 'rew' : 'fwd';
        this.audio.playTapeScrub(dir);
        this.audio.seek(targetSec);
        this.crtRenderer.invalidateLyrics();
        this.crtDirty = true;
      }
    };
    seek.addEventListener('change', commitSeek);
    seek.addEventListener('pointerup', commitSeek);

    const vol = this.root.querySelector<HTMLInputElement>('[data-volume]')!;
    vol.addEventListener('input', () => {
      const v = parseFloat(vol.value);
      this.audio.setVolume(v);
      this.stage.setVolumeState(v);
      this.audio.playDetentTick();
    });

    const attachBtn = this.root.querySelector('[data-attach-btn]')!;
    const attachInput = this.root.querySelector<HTMLInputElement>('[data-attach-input]')!;
    attachBtn.addEventListener('click', () => attachInput.click());
    attachInput.addEventListener('change', async () => {
      const file = attachInput.files?.[0];
      if (!file || !this.activeTape) return;
      await this.attachAudioToActiveTape(file);
      attachInput.value = '';
    });

    window.addEventListener('dragover', (e) => {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
    });
    window.addEventListener('drop', async (e) => {
      const file = e.dataTransfer?.files?.[0];
      if (file && file.type.startsWith('audio/') && this.activeTape) {
        e.preventDefault();
        await this.attachAudioToActiveTape(file);
      }
    });

    const lrcBtn = this.root.querySelector('[data-upload-lrc]')!;
    const lrcInput = this.root.querySelector<HTMLInputElement>('[data-lrc-input]')!;
    lrcBtn.addEventListener('click', () => lrcInput.click());
    lrcInput.addEventListener('change', async () => {
      const file = lrcInput.files?.[0];
      if (!file || !this.activeTape) return;
      const text = await file.text();
      this.activeTape.lrcText = text;
      const parsed = parseLrc(text);
      this.crtRenderer.setLyrics(parsed);
      if (!this.settings.lyricsEnabled) {
        this.settings.lyricsEnabled = true;
        saveLyricsPref(true);
        this.syncLyricsToggleUi();
      }
      this.setLyricChip(parsed.length ? `custom (${parsed.length})` : 'invalid .lrc');
      if (this.activeTape.source === 'custom') {
        await updateCustomTapeLyrics(this.activeTape.id, text);
      } else {
        await saveShelfOverride(this.activeTape.id, { lrcText: text });
      }
      lrcInput.value = '';
    });

    this.root.querySelector('[data-delete-custom]')?.addEventListener('click', async () => {
      const tape = this.activeTape;
      if (!tape || tape.source !== 'custom') return;
      if (!window.confirm(`Delete "${tape.title}" from My Tapes?`)) return;
      this.audio.playDeleteSfx();
      await deleteCustomTape(tape.id);
      clearPosterCache(tape.id);
      this.customTapes = this.customTapes.filter((t) => t.id !== tape.id);
      for (const b of this.boxes) {
        if (b.tapeIds.includes(tape.id)) {
          b.tapeIds = b.tapeIds.filter((id) => id !== tape.id);
          await savePlaylistBox(b);
        }
      }
      this.ejectCurrentTape(true);
      this.syncShelfAndBoxes();
    });

    this.audio.onPlayStateChange = (playing) => {
      if (playing) this.crtRenderer.setBuffering(false);
      this.updatePlaybackUi(playing);
    };
    this.audio.onEnded = () => {
      if ((this.endlessLoop || this.repeat === 'one') && this.activeTape) {
        this.startEndlessRewindAndReplay(this.activeTape);
      } else if (this.activeQueueIds.length > 0) {
        this.playNextInQueue(false);
      }
    };
    this.audio.onBufferingChange = (buffering) => {
      this.crtRenderer.setBuffering(buffering);
      if (buffering && this.activeTape) {
        this.updateNowPlaying(this.activeTape.title, `${this.activeTape.artist} · buffering video...`);
      } else if (!buffering && this.activeTape) {
        this.updatePlaybackUi(this.audio.isPlaying);
      }
    };
    this.audio.onMediaError = (msg) => {
      this.crtRenderer.setBuffering(false);
      const failedTape = this.activeTape;
      if (!failedTape) return;

      // If the auto-picked random shop-entry YouTube tape is blocked on a cloud IP,
      // seamlessly fall back to the bundled local tape ("About You") so the shop opens with music!
      if (this.isEntryAutoTape && failedTape.slug !== 'about-you') {
        this.isEntryAutoTape = false;
        const localFallback = this.shelfTapes.find((t) => t.slug === 'about-you');
        if (localFallback) {
          void this.selectAndLoadTape(localFallback, true, {
            stayOnStation: true,
            immediate: true,
          });
          return;
        }
      }

      this.updateNowPlaying(failedTape.title, msg);
      this.crtRenderer.showOsd('STREAM ERROR');

      // Fetch the exact server-side yt-dlp error reason (e.g. cloud IP bot-check needing cookies.txt)
      if (failedTape.mediaKind === 'youtube' && failedTape.youtubeId) {
        void fetch(`/api/yt/last-error?id=${encodeURIComponent(failedTape.youtubeId)}`)
          .then((r) => (r.ok ? r.json() : null))
          .then((data: { error?: string | null } | null) => {
            if (data?.error && this.activeTape?.id === failedTape.id) {
              this.updateNowPlaying(failedTape.title, data.error);
            }
          })
          .catch(() => {});
      }
    };

    window.addEventListener('keydown', (e) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.key === 'Escape') {
        if (this.theaterMode) {
          this.setTheaterMode(false);
          return;
        }
        const fxPop = this.root.querySelector('[data-fx-popover]');
        if (fxPop && !fxPop.classList.contains('hidden')) {
          fxPop.classList.add('hidden');
          this.audio.playUiClick('linux');
        }
        return;
      }
      if (e.key === 't' || e.key === 'T') {
        this.setTheaterMode(!this.theaterMode);
        return;
      }
      if (e.key === 'r' || e.key === 'R') {
        this.toggleEndlessLoop();
        return;
      }
      if (e.code === 'Space') {
        if (!this.activeTape || this.activeTapeMissingAudio) return;
        e.preventDefault();
        this.stage.player.pressButtonVisual('play');
        this.handleTransportButton('play');
      } else if (e.code === 'ArrowRight') {
        this.handleTransportButton('fwd');
      } else if (e.code === 'ArrowLeft') {
        this.handleTransportButton('rew');
      } else if (e.key === 'e' || e.key === 'E') {
        if (this.activeTape) this.handleTransportButton('eject');
      } else if (e.key === 'l' || e.key === 'L') {
        this.toggleLyrics();
      } else if (e.key === 'c' || e.key === 'C') {
        this.toggleCalm();
      } else if (e.key === 'v' || e.key === 'V') {
        if (this.isActiveTapeVideo()) this.toggleVideoDisplayMode();
      } else if (e.key === '1') {
        this.audio.playUiClick('paper');
        this.stage.setStation('shelf');
      } else if (e.key === '2') {
        this.audio.playUiClick('paper');
        this.stage.setStation('counter');
      } else if (e.key === '3') {
        this.audio.playUiClick('paper');
        this.openWorkbenchCorner('audio');
      }
    });
  }

  private toggleEndlessLoop(): void {
    this.endlessLoop = !this.endlessLoop;
    this.audio.playToggleSwitch(this.endlessLoop);
    const btn = this.root.querySelector<HTMLButtonElement>('[data-loop-btn]');
    if (btn) {
      btn.classList.toggle('active', this.endlessLoop);
      btn.textContent = this.endlessLoop ? '↻ LOOP: ON' : '↻ LOOP';
    }
    this.crtDirty = true;
    this.crtRenderer.showOsd(
      this.endlessLoop ? 'ENDLESS LOOP: ON' : 'ENDLESS LOOP: OFF'
    );
  }

  private cancelEndlessRewind(): void {
    if (this.loopRewindTimer) {
      window.clearTimeout(this.loopRewindTimer);
      this.loopRewindTimer = 0;
    }
    this.loopRewindStartMs = 0;
    this.stage?.cancelLoadedRewind();
  }

  private startEndlessRewindAndReplay(tape: TapeItem): void {
    this.cancelEndlessRewind();
    const durSec = this.loopRewindDurMs / 1000;
    this.loopRewindStartMs = performance.now();
    this.audio.playCassetteReeling(durSec);
    this.stage.triggerLoadedRewind(durSec);
    this.updateNowPlaying(tape.title, `${tape.artist} · ◄◄ REWINDING...`);
    this.crtRenderer.showOsd('◄◄ REWINDING TAPE...');
    this.crtDirty = true;

    this.loopRewindTimer = window.setTimeout(() => {
      this.loopRewindTimer = 0;
      this.loopRewindStartMs = 0;
      if (this.activeTape?.id !== tape.id || this.destroyed) return;
      this.audio.playDeckButton('play');
      this.audio.seek(0);
      this.crtRenderer.invalidateLyrics();
      this.crtDirty = true;
      void this.audio.play();
      this.crtRenderer.showOsd(`↻ REPLAY · ${tape.title.toUpperCase()}`);
    }, this.loopRewindDurMs);
  }

  private handleTransportButton(id: PlayerButtonId): void {
    this.cancelEndlessRewind();
    if (id === 'eject') {
      if (this.activeTape) {
        this.audio.playDeckButton('eject');
        this.ejectCurrentTape(true);
      }
      return;
    }
    if (!this.activeTape || this.activeTapeMissingAudio) return;

    if (id === 'play') {
      // Distinct mechanical deck sounds: weighty latch-down for Play vs spring pop-up for Pause!
      this.audio.playDeckButton(this.audio.isPlaying ? 'pause' : 'play');
      this.audio.togglePlay();
    } else if (id === 'rew') {
      this.audio.playTapeScrub('rew');
      if (this.activeQueueIds.length > 0 && this.audio.currentTime < 3) {
        this.playPrevInQueue();
      } else {
        this.audio.seek(this.audio.currentTime - 10);
        this.crtRenderer.showOsd('◄◄ -10s');
      }
    } else if (id === 'fwd') {
      this.audio.playTapeScrub('fwd');
      if (this.activeQueueIds.length > 0) {
        this.playNextInQueue(true);
      } else {
        this.audio.seek(this.audio.currentTime + 10);
        this.crtRenderer.showOsd('►► +10s');
      }
    }
  }

  private toggleLyrics(): void {
    this.settings.lyricsEnabled = !this.settings.lyricsEnabled;
    this.audio.playToggleSwitch(this.settings.lyricsEnabled);
    saveLyricsPref(this.settings.lyricsEnabled);
    this.syncLyricsToggleUi();
    this.crtRenderer.showOsd(
      this.settings.lyricsEnabled ? 'LYRICS: ON' : 'LYRICS: OFF'
    );

    if (!this.settings.lyricsEnabled) {
      this.setLyricChip('off');
    } else if (this.activeTape) {
      void this.resolveLyrics(this.activeTape);
    } else {
      this.setLyricChip('standby');
    }
  }

  private syncLyricsToggleUi(): void {
    const btn = this.root.querySelector('[data-lyrics-toggle]')!;
    btn.classList.toggle('lyrics-on', this.settings.lyricsEnabled);
    this.root.querySelector('[data-lyrics-state]')!.textContent = this.settings
      .lyricsEnabled
      ? 'ON'
      : 'OFF';
  }

  private setLyricChip(text: string): void {
    const chip = this.root.querySelector('[data-lyric-chip]');
    if (chip) chip.textContent = text;
  }

  private wakeTheaterExitPill(): void {
    const pill = this.root.querySelector<HTMLElement>('[data-theater-exit]');
    if (!pill || !this.theaterMode) return;
    pill.classList.add('awake');
    if (this.theaterIdleTimer) window.clearTimeout(this.theaterIdleTimer);
    this.theaterIdleTimer = window.setTimeout(() => {
      pill.classList.remove('awake');
    }, 2200);
  }

  private setTheaterMode(enabled: boolean): void {
    if (this.theaterMode === enabled) return;
    this.theaterMode = enabled;
    const exitPill = this.root.querySelector<HTMLElement>('[data-theater-exit]');
    const theaterBtn = this.root.querySelector<HTMLButtonElement>('[data-theater-btn]');

    if (enabled) {
      const cur = this.stage.getStation();
      this.preTheaterStation =
        cur === 'shelf' || cur === 'counter' ? cur : 'counter';

      // Close any open menus, panels, or tooltips for pure distraction-free viewing
      this.root.querySelector('[data-fx-popover]')?.classList.add('hidden');
      this.root.querySelector('[data-tooltip]')?.classList.add('hidden');
      this.cornerPanel.hide();
      this.closeBoxInspector(false);

      document.body.classList.add('theater-mode');
      theaterBtn?.classList.add('active');
      if (exitPill) {
        exitPill.classList.remove('hidden');
        this.wakeTheaterExitPill();
      }
      this.stage.setStation('theater');
      this.crtDirty = true;
      this.crtRenderer.showOsd('THEATER MODE · ESC TO EXIT');
    } else {
      document.body.classList.remove('theater-mode');
      theaterBtn?.classList.remove('active');
      if (this.theaterIdleTimer) {
        window.clearTimeout(this.theaterIdleTimer);
        this.theaterIdleTimer = 0;
      }
      if (exitPill) {
        exitPill.classList.remove('awake');
        exitPill.classList.add('hidden');
      }
      this.stage.setStation(this.preTheaterStation);
      this.crtDirty = true;
    }
  }

  private toggleCalm(): void {
    this.settings.calm = !this.settings.calm;
    this.audio.playToggleSwitch(this.settings.calm);
    this.applyCalmState();
    this.crtRenderer.showOsd(this.settings.calm ? 'CALM MODE: ON' : 'CALM MODE: OFF');
  }

  private applyCalmState(): void {
    document.body.classList.toggle('calm-mode', this.settings.calm);
    this.stage.setCalm(this.settings.calm);
    this.root
      .querySelector('[data-calm-btn]')
      ?.classList.toggle('active', this.settings.calm);
  }

  private syncStationButtons(station: CameraStation): void {
    this.root.querySelectorAll<HTMLButtonElement>('[data-station]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.station === station);
    });
  }

  private isActiveTapeVideo(): boolean {
    if (this.activeTape?.audioBlob) return false;
    const k = this.activeTape?.mediaKind;
    return k === 'youtube' || k === 'video-file';
  }

  private isShowingLiveVideo(): boolean {
    return this.isActiveTapeVideo() && this.settings.videoDisplayMode === 'video';
  }

  private capturePosterFxPreset(): void {
    this.posterFxPreset = {
      glow: this.settings.glow,
      particles: this.settings.particles,
      spectrum: this.settings.spectrum,
      intensity: this.settings.intensity,
    };
  }

  private applyFxDefaultsForCurrentMode(): void {
    if (this.isShowingLiveVideo()) {
      this.settings.glow = false;
      this.settings.particles = false;
      this.settings.spectrum = false;
      this.settings.intensity = 0;
      this.settings.crtEffects = true;
    } else {
      this.settings.glow = this.posterFxPreset.glow;
      this.settings.particles = this.posterFxPreset.particles;
      this.settings.spectrum = this.posterFxPreset.spectrum;
      this.settings.intensity = this.posterFxPreset.intensity;
    }
    this.syncFxControls();
  }

  private toggleVideoDisplayMode(): void {
    if (!this.isActiveTapeVideo()) return;
    this.settings.videoDisplayMode =
      this.settings.videoDisplayMode === 'video' ? 'cover' : 'video';
    this.audio.playToggleSwitch(this.settings.videoDisplayMode === 'video');
    this.applyFxDefaultsForCurrentMode();
    this.crtRenderer.showOsd(
      this.settings.videoDisplayMode === 'video'
        ? 'CRT: LIVE VIDEO ASCII'
        : 'CRT: ALBUM COVER ASCII'
    );
  }

  private syncFxControls(): void {
    this.crtDirty = true;
    this.root.querySelectorAll<HTMLButtonElement>('[data-theme]').forEach((btn) => {
      const val = btn.dataset.theme!;
      const active =
        val === 'auto'
          ? this.settings.autoColor
          : !this.settings.autoColor &&
            parseInt(val, 10) === this.settings.themeIndex;
      btn.classList.toggle('active', active);
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-fx]').forEach((btn) => {
      const key = btn.dataset.fx!;
      const on =
        key === 'glow'
          ? this.settings.glow
          : key === 'particles'
            ? this.settings.particles
            : key === 'spectrum'
              ? this.settings.spectrum
              : this.settings.crtEffects;
      btn.classList.toggle('active', on);
    });

    const isVid = this.isActiveTapeVideo();
    const topModeBtn = this.root.querySelector('[data-video-mode-top]');
    if (topModeBtn) {
      topModeBtn.classList.toggle('hidden', !isVid);
      topModeBtn.classList.toggle('active', this.settings.videoDisplayMode === 'video');
      topModeBtn.textContent =
        this.settings.videoDisplayMode === 'video'
          ? 'CRT: VIDEO'
          : 'CRT: ALBUM COVER';
    }

    const fxModeBtn = this.root.querySelector('[data-video-mode-fx]');
    if (fxModeBtn) {
      fxModeBtn.classList.toggle('active', true);
      fxModeBtn.textContent =
        this.settings.videoDisplayMode === 'video'
          ? 'src:live_video'
          : 'src:album_cover';
    }

    const vcBtn = this.root.querySelector('[data-video-color]');
    if (vcBtn) {
      vcBtn.classList.toggle('active', this.settings.videoColor);
      vcBtn.textContent = this.settings.videoColor ? 'rgb:on' : 'rgb:theme';
    }
    const vfBtn = this.root.querySelector('[data-video-fit]');
    if (vfBtn) {
      vfBtn.classList.toggle('active', this.settings.videoFit === 'fit');
      vfBtn.textContent =
        this.settings.videoFit === 'fit' ? 'fit:16:9' : 'fit:fill';
    }
    this.root.querySelectorAll<HTMLButtonElement>('[data-shader-mode]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.shaderMode === this.settings.crtShaderMode);
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-glyph]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.glyph === this.settings.glyphSet);
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-mood]').forEach((btn) => {
      const val = btn.dataset.mood!;
      const active =
        val === 'auto'
          ? this.roomMoodAuto
          : !this.roomMoodAuto && val === this.settings.roomMood;
      btn.classList.toggle('active', active);
    });
    this.root
      .querySelector('[data-room-bloom]')
      ?.classList.toggle('active', this.settings.roomBloom);
    this.root.querySelectorAll<HTMLButtonElement>('[data-lyric-pos]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.lyricPos === this.settings.lyricPosition);
    });
    const intSlider = this.root.querySelector<HTMLInputElement>('[data-intensity]');
    if (intSlider) intSlider.value = String(this.settings.intensity);
    const intVal = this.root.querySelector('[data-intensity-val]');
    if (intVal) intVal.textContent = `${this.settings.intensity.toFixed(1)}x`;
  }

  private syncOffsetUi(): void {
    const o = this.settings.lyricOffset;
    const el = this.root.querySelector('[data-offset-val]');
    if (el) {
      el.textContent = `${o >= 0 ? '+' : ''}${o.toFixed(1)}s`;
    }
    const slider = this.root.querySelector<HTMLInputElement>('[data-offset-slider]');
    if (slider) {
      slider.value = String(Math.max(-30, Math.min(30, o)));
    }
  }

  private updateHoverTooltip(
    tape: TapeItem | null,
    isBlank: boolean,
    sx: number,
    sy: number
  ): void {
    const tip = this.root.querySelector<HTMLElement>('[data-tooltip]')!;
    if (!tape && !isBlank) {
      tip.classList.add('hidden');
      return;
    }

    if (isBlank) {
      tip.innerHTML = `
        <strong>Make a Tape Corner</strong>
        <small>Open the 3D tape workbench</small>
        <span class="tip-badge ready">CLICK TO CRAFT</span>
      `;
    } else if (tape) {
      const ready = Boolean(this.playableMap.get(tape.id));
      const isVid = tape.mediaKind === 'youtube' || tape.mediaKind === 'video-file';
      const badgeText = isVid
        ? tape.mediaKind === 'youtube'
          ? 'YOUTUBE · LIVE ASCII'
          : 'VIDEO TAPE · ASCII'
        : ready
          ? 'CLICK TO PLAY · DRAG TO BOX'
          : 'ADD MP3 ON DECK';
      tip.innerHTML = `
        <strong>${this.escapeHtml(tape.title)}</strong>
        <small>${this.escapeHtml(tape.artist)}${tape.year ? ` · ${tape.year}` : ''}</small>
        <span class="tip-badge ${ready || isVid ? 'ready' : ''}">${badgeText}</span>
      `;
    }

    const clampedX = Math.min(window.innerWidth - 250, Math.max(12, sx));
    const clampedY = Math.min(window.innerHeight - 90, Math.max(60, sy));
    tip.style.left = `${clampedX}px`;
    tip.style.top = `${clampedY}px`;
    tip.classList.remove('hidden');
  }

  private updateBoxTooltip(
    box: PlaylistBox | null,
    isNewSlot: boolean,
    sx: number,
    sy: number
  ): void {
    const tip = this.root.querySelector<HTMLElement>('[data-tooltip]')!;
    if (isNewSlot) {
      tip.innerHTML = `
        <strong>+ New Playlist Box</strong>
        <small>Place a vintage wooden cassette box on the shelf</small>
        <span class="tip-badge ready">CLICK TO ADD BOX</span>
      `;
    } else if (box) {
      tip.innerHTML = `
        <strong>📦 ${this.escapeHtml(box.name)}</strong>
        <small>${box.tapeIds.length} / ${MAX_BOX_CAPACITY} tapes inside</small>
        <span class="tip-badge ready">CLICK TO OPEN BOX</span>
      `;
    }
    const clampedX = Math.min(window.innerWidth - 250, Math.max(12, sx));
    const clampedY = Math.min(window.innerHeight - 90, Math.max(60, sy));
    tip.style.left = `${clampedX}px`;
    tip.style.top = `${clampedY}px`;
    tip.classList.remove('hidden');
  }

  private updateLampTooltip(
    hovering: boolean,
    isOn: boolean,
    sx: number,
    sy: number
  ): void {
    const tip = this.root.querySelector<HTMLElement>('[data-tooltip]')!;
    if (!hovering) {
      tip.classList.add('hidden');
      return;
    }
    tip.innerHTML = `
      <strong>Overhead Lamp</strong>
      <small>${isOn ? 'Click pull-chain to turn off' : 'Click pull-chain to turn on'}</small>
      <span class="tip-badge ${isOn ? 'ready' : ''}">${isOn ? 'LAMP: ON' : 'LAMP: OFF'}</span>
    `;
    const clampedX = Math.min(window.innerWidth - 250, Math.max(12, sx));
    const clampedY = Math.min(window.innerHeight - 90, Math.max(60, sy));
    tip.style.left = `${clampedX}px`;
    tip.style.top = `${clampedY}px`;
    tip.classList.remove('hidden');
  }

  /** Pick one random playable cassette from the shop and have it playing on entry. */
  private startRandomShopTape(): void {
    const pool = this.getAllTapes().filter(
      (t) =>
        Boolean(t.audioBlob) ||
        Boolean(this.playableMap.get(t.id)) ||
        t.slug === 'about-you' ||
        (t.mediaKind === 'youtube' && Boolean(t.youtubeId)) ||
        (t.mediaKind === 'video-file' && Boolean(t.videoBlob))
    );
    if (pool.length === 0) return;
    const pick = pool[Math.floor(Math.random() * pool.length)];
    this.isEntryAutoTape = true;
    void this.selectAndLoadTape(pick, true, {
      stayOnStation: true,
      immediate: true,
    });
  }

  private async selectAndLoadTape(
    tape: TapeItem,
    autoPlay: boolean,
    options?: { stayOnStation?: boolean; immediate?: boolean }
  ): Promise<void> {
    this.cancelEndlessRewind();
    if (!options?.immediate) {
      this.isEntryAutoTape = false;
    }
    this.audio.unlock();
    this.activeTape = tape;
    this.activeTapeMissingAudio = false;
    this.audio.clearAudio();

    const isVideoTape =
      !tape.audioBlob &&
      (tape.mediaKind === 'youtube' || tape.mediaKind === 'video-file');
    this.settings.lyricOffset = loadSavedTapeOffset(tape.id, tape.lyricOffset ?? 0);
    this.applyFxDefaultsForCurrentMode();
    this.syncOffsetUi();

    this.updateNowPlaying(
      tape.title,
      isVideoTape ? `${tape.artist} · preparing video stream...` : `${tape.artist} · loading...`
    );
    this.root
      .querySelector('[data-delete-custom]')
      ?.classList.toggle('hidden', tape.source !== 'custom');
    this.root.querySelector('[data-upload-lrc]')?.classList.remove('hidden');

    let inserted = false;
    const insertDone = new Promise<void>((resolve) => {
      this.stage.animateLoadTape(
        tape.id,
        () => {
          inserted = true;
          if (!options?.immediate) {
            this.audio.playMechanicalClunk('load');
          }
          resolve();
        },
        tape,
        options
      );
    });

    const gridPromise = resolveTapeAsciiGrid(tape, this.isMobile);

    let mediaOk = false;
    const preferLocalAudio = Boolean(tape.audioBlob);
    if (preferLocalAudio && tape.audioBlob) {
      this.audio.loadFromBlob(tape.audioBlob);
      mediaOk = true;
    } else if (tape.mediaKind === 'youtube' && tape.youtubeId) {
      const streamUrl = `/api/yt/stream?id=${encodeURIComponent(tape.youtubeId)}`;
      this.audio.loadVideoFromUrl(streamUrl);
      mediaOk = true;
    } else if (tape.mediaKind === 'video-file' && tape.videoBlob) {
      this.audio.loadVideoFromBlob(tape.videoBlob);
      mediaOk = true;
    } else if (tape.audioUrl) {
      mediaOk = await this.audio.loadFromUrl(tape.audioUrl);
    }

    // Start playback immediately inside the user-gesture turn on shop entry so autoplay never blocks
    let startedEarly = false;
    const banner = this.root.querySelector<HTMLElement>('[data-attach-banner]')!;
    if (mediaOk && autoPlay && options?.immediate) {
      startedEarly = true;
      this.activeTapeMissingAudio = false;
      this.playableMap.set(tape.id, true);
      banner.classList.add('hidden');
      this.setTransportEnabled(true, true);
      void this.audio.play();
    }

    const grid = await gridPromise;
    if (!inserted) await insertDone;
    if (this.activeTape?.id !== tape.id) return;

    this.crtRenderer.setAsciiGrid(grid);
    if (isVideoTape && mediaOk) {
      this.crtRenderer.setVideoSource(
        this.audio.getVideoElement(),
        grid.cols,
        grid.rows
      );
      this.crtRenderer.setBuffering(this.audio.getVideoElement().readyState < 2);
      this.crtRenderer.showOsd(
        this.settings.videoDisplayMode === 'video'
          ? `VIDEO ASCII · ${tape.title.toUpperCase()}`
          : `ALBUM COVER · ${tape.title.toUpperCase()}`
      );
      if (!tape.coverBlob) void this.fetchAlbumCoverForTape(tape);
    } else {
      this.crtRenderer.showOsd(
        options?.immediate
          ? `NOW PLAYING · ${tape.title.toUpperCase()}`
          : `LOAD · ${tape.title.toUpperCase()}`
      );
    }
    this.crtDirty = true;

    if (mediaOk) {
      this.activeTapeMissingAudio = false;
      this.playableMap.set(tape.id, true);
      banner.classList.add('hidden');
      this.setTransportEnabled(true, true);
      if (autoPlay && !startedEarly) {
        await this.audio.play();
      } else if (!autoPlay) {
        this.updatePlaybackUi(false);
      }
    } else {
      this.audio.clearAudio();
      this.activeTapeMissingAudio = true;
      banner.classList.remove('hidden');
      this.root.querySelector('[data-attach-hint]')!.textContent =
        `Drop an MP3 anywhere or click Attach MP3 (or place audio.mp3 in public/tapes/${tape.slug}/).`;
      this.setTransportEnabled(false, true);
      this.updatePlaybackUi(false);
    }

    if (this.settings.lyricsEnabled) {
      void this.resolveLyrics(tape);
    } else {
      this.crtRenderer.setLyrics([]);
      this.setLyricChip('off');
    }
  }

  private async fetchAlbumCoverForTape(tape: TapeItem): Promise<void> {
    try {
      const params = new URLSearchParams({
        title: tape.title,
        artist: tape.artist,
      });
      if (tape.youtubeId) params.set('id', tape.youtubeId);
      const res = await fetch(`/api/yt/cover?${params.toString()}`);
      if (!res.ok) return;
      const blob = await res.blob();
      if (blob.size < 1000) return;

      tape.coverBlob = blob;
      clearPosterCache(tape.id);

      const img = await loadImageFromBlobOrUrl(blob);
      const newGrid = imageToAsciiGrid(
        img,
        this.isMobile ? 120 : 220,
        this.isMobile ? 56 : 102
      );
      tape.asciiCols = newGrid.cols;
      tape.asciiRows = newGrid.rows;
      tape.asciiLevels = newGrid.levels;

      if (tape.source === 'custom') {
        void updateCustomTapePatch(tape.id, { coverBlob: blob });
      }
      if (this.activeTape?.id === tape.id) {
        this.crtRenderer.setCoverAsciiGrid(newGrid);
      }
    } catch {
      // ignore
    }
  }

  private async resolveLyrics(tape: TapeItem): Promise<void> {
    if (!this.settings.lyricsEnabled) {
      this.setLyricChip('off');
      return;
    }

    this.setLyricChip('loading...');
    let rawLrc = tape.lrcText;
    let sourceLabel = 'synced';

    if (!rawLrc && tape.lrcUrl) {
      try {
        const res = await fetch(tape.lrcUrl);
        if (res.ok) {
          const txt = await res.text();
          if (!txt.trim().startsWith('<!DOCTYPE')) {
            rawLrc = txt;
            sourceLabel = 'bundled';
          }
        }
      } catch {
        // ignore
      }
    }

    if (!rawLrc) {
      const fetched = await fetchLrclibLyrics(
        tape.title,
        tape.artist,
        tape.durationHint
      );
      if (fetched) {
        rawLrc = fetched;
        tape.lrcText = fetched;
        sourceLabel = 'synced';
        if (tape.source === 'custom') {
          void updateCustomTapeLyrics(tape.id, fetched);
        } else {
          void saveShelfOverride(tape.id, { lrcText: fetched });
        }
      }
    }

    if (this.activeTape?.id !== tape.id) return;

    if (rawLrc) {
      const parsed = parseLrc(rawLrc);
      this.crtRenderer.setLyrics(parsed);
      this.crtDirty = true;
      this.setLyricChip(parsed.length ? `${sourceLabel} (${parsed.length})` : 'not found');
      return;
    }

    if (tape.mediaKind === 'youtube' && tape.youtubeId) {
      let rawVtt = tape.vttText;
      if (!rawVtt) {
        try {
          const capRes = await fetch(
            `/api/yt/captions?id=${encodeURIComponent(tape.youtubeId)}`
          );
          if (capRes.ok) {
            rawVtt = await capRes.text();
            if (rawVtt.trim()) {
              tape.vttText = rawVtt;
              if (tape.source === 'custom') {
                void updateCustomTapePatch(tape.id, { vttText: rawVtt });
              }
            }
          }
        } catch {
          // ignore
        }
      }
      if (this.activeTape?.id !== tape.id) return;
      if (rawVtt) {
        const parsedVtt = parseVtt(rawVtt);
        if (parsedVtt.length > 0) {
          this.crtRenderer.setLyrics(parsedVtt);
          this.crtDirty = true;
          this.setLyricChip(`captions (${parsedVtt.length})`);
          return;
        }
      }
    }

    this.crtRenderer.setLyrics([]);
    this.setLyricChip('not found');
  }

  private async attachAudioToActiveTape(file: File): Promise<void> {
    const tape = this.activeTape;
    if (!tape) return;
    tape.audioBlob = file;
    this.playableMap.set(tape.id, true);
    if (tape.source === 'shelf') {
      await saveShelfOverride(tape.id, { audioBlob: file });
    }
    this.activeTapeMissingAudio = false;
    this.root.querySelector('[data-attach-banner]')?.classList.add('hidden');
    this.audio.loadFromBlob(file);
    this.setTransportEnabled(true, true);
    await this.audio.play();
    this.crtRenderer.showOsd(`PLAY ► ${tape.title.toUpperCase()}`);
  }

  private ejectCurrentTape(returnToShelf: boolean): void {
    this.cancelEndlessRewind();
    this.audio.playMechanicalClunk('eject');
    this.audio.clearAudio();
    this.activeTape = null;
    this.activeTapeMissingAudio = false;
    this.crtRenderer.clearTape();
    this.stage.animateEjectTape(returnToShelf);

    this.root.querySelector('[data-attach-banner]')?.classList.add('hidden');
    this.root.querySelector('[data-upload-lrc]')?.classList.add('hidden');
    this.root.querySelector('[data-delete-custom]')?.classList.add('hidden');
    this.applyFxDefaultsForCurrentMode();
    this.setTransportEnabled(false, false);
    this.updatePlaybackUi(false);
    this.setLyricChip(this.settings.lyricsEnabled ? 'standby' : 'off');
    this.root.querySelector('[data-time-cur]')!.textContent = '00:00';
    this.root.querySelector('[data-time-dur]')!.textContent = '00:00';
    this.root.querySelector<HTMLInputElement>('[data-seek]')!.value = '0';
  }

  private setTransportEnabled(playbackOk: boolean, ejectOk: boolean): void {
    const setDis = (sel: string, dis: boolean) => {
      const el = this.root.querySelector<HTMLButtonElement | HTMLInputElement>(sel);
      if (el) el.disabled = dis;
    };
    setDis('[data-btn="play"]', !playbackOk);
    setDis('[data-btn="rew"]', !playbackOk);
    setDis('[data-btn="fwd"]', !playbackOk);
    setDis('[data-seek]', !playbackOk);
    setDis('[data-btn="eject"]', !ejectOk);
  }

  private updateNowPlaying(title: string, sub: string): void {
    const tEl = this.root.querySelector('[data-np-title]');
    const sEl = this.root.querySelector('[data-np-sub]');
    if (tEl) tEl.textContent = title;
    if (sEl) sEl.textContent = sub;
  }

  private updatePlaybackUi(playing: boolean): void {
    const dot = this.root.querySelector('[data-status-dot]')!;
    const playBtn = this.root.querySelector('[data-btn="play"]')!;

    dot.classList.toggle('playing', playing);
    dot.classList.toggle('ready', !playing && Boolean(this.activeTape));

    if (playing && this.activeTape) {
      playBtn.textContent = '❚❚ PAUSE';
      this.updateNowPlaying(this.activeTape.title, `${this.activeTape.artist} · PLAYING`);
      this.stage.player.setPlayingState('playing');
    } else if (this.activeTape) {
      playBtn.textContent = '► PLAY';
      this.updateNowPlaying(
        this.activeTape.title,
        this.activeTapeMissingAudio
          ? `${this.activeTape.artist} · Attach MP3 to play`
          : `${this.activeTape.artist} · READY`
      );
      this.stage.player.setPlayingState('ready');
    } else {
      playBtn.textContent = '► PLAY';
      this.updateNowPlaying(
        'Pick a cassette or playlist box',
        'Click a tape to play, or drag it into a wooden playlist box'
      );
      this.stage.player.setPlayingState('off');
    }
  }

  private escapeHtml(str: string): string {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  private loop(nowMs: number): void {
    if (this.destroyed) return;
    const dt = Math.min(0.1, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000));
    this.lastFrameMs = nowMs;

    const audioFrame = this.audio.sample(nowMs);
    const cur = this.audio.currentTime;
    const dur = this.audio.duration;
    const progress = dur > 0 ? cur / dur : 0;

    if (this.loopRewindStartMs > 0 && dur > 0) {
      // Smoothly wind the seek bar & elapsed clock backward while the cassette reels back to 00:00
      const frac = Math.min(
        1,
        Math.max(0, (nowMs - this.loopRewindStartMs) / this.loopRewindDurMs)
      );
      const rewProgress = 1 - frac;
      const seekEl = this.root.querySelector<HTMLInputElement>('[data-seek]');
      if (seekEl) seekEl.value = String(Math.round(rewProgress * 1000));
      const curEl = this.root.querySelector('[data-time-cur]');
      if (curEl) curEl.textContent = formatTime(dur * rewProgress);
    } else if (!this.isSeeking && dur > 0) {
      const seekEl = this.root.querySelector<HTMLInputElement>('[data-seek]');
      if (seekEl) seekEl.value = String(Math.round(progress * 1000));
      const curEl = this.root.querySelector('[data-time-cur]');
      const durEl = this.root.querySelector('[data-time-dur]');
      if (curEl) curEl.textContent = formatTime(cur);
      if (durEl) durEl.textContent = formatTime(dur);
    }

    const station = this.stage.getStation();
    const crtVisible =
      station === 'counter' || station === 'shelf' || station === 'theater';
    // Avoid expensive 60Hz WebGL->Canvas2D->WebGL readback stalls when idle or off-screen!
    const crtIntervalMs = this.audio.isPlaying
      ? station === 'theater'
        ? 24 // ~42 fps crisp cinema visuals in Theater Mode
        : station === 'counter'
          ? 28 // ~35 fps smooth live visuals on Counter
          : 65 // ~15 fps background CRT glow while browsing Shelf
      : 180; // gentle low-cost refresh when paused/OSD fading

    const shouldRenderCrt =
      this.crtDirty ||
      (crtVisible &&
        (this.activeTape !== null || this.audio.isPlaying) &&
        nowMs - this.lastCrtSyncMs >= crtIntervalMs);

    if (shouldRenderCrt) {
      this.crtDirty = false;
      this.lastCrtSyncMs = nowMs;

      this.crtRenderer.render(
        audioFrame,
        cur,
        dur,
        nowMs / 1000,
        dt,
        this.audio.isPlaying,
        this.settings
      );

      const darkRoom =
        this.settings.roomMood !== 'golden' && !this.stage.isOverheadLampOn();
      const crtBoost =
        this.settings.roomMood === 'midnight'
          ? darkRoom
            ? 4.6
            : 2.1
          : this.settings.roomMood === 'rainy'
            ? darkRoom
              ? 3.0
              : 1.35
            : 1.0;

      this.stage.player.syncScreen(
        this.crtGlCanvas,
        this.crtOverlayCanvas,
        audioFrame.energy,
        this.settings.calm,
        this.crtRenderer.getActiveGlowColor(),
        audioFrame.bass,
        crtBoost,
        darkRoom
      );
    }

    this.stage.render(dt, nowMs / 1000, this.audio.isPlaying, progress);

    this.rafId = requestAnimationFrame((t) => this.loop(t));
  }
}

declare global {
  interface Window {
    __viennaApp?: Vienna3DApp;
  }
}

const appRoot = document.getElementById('app');
if (appRoot) {
  window.__viennaApp?.destroy();
  window.__viennaApp = new Vienna3DApp(appRoot);
}

const hot = (
  import.meta as unknown as { hot?: { dispose: (cb: () => void) => void } }
).hot;
if (hot) {
  hot.dispose(() => {
    window.__viennaApp?.destroy();
    window.__viennaApp = undefined;
  });
}
