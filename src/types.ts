export type ShellColorId =
  | 'charcoal'
  | 'cream'
  | 'amber'
  | 'cobalt'
  | 'ruby'
  | 'sage'
  | 'smoke';

export interface ShellColorDef {
  id: ShellColorId;
  name: string;
  body: string;
  bodyDark: string;
  labelBg: string;
  labelInk: string;
  accent: string;
  translucent?: boolean;
}

export interface WordStamp {
  time: number;
  word: string;
}

export interface LyricLine {
  time: number;
  text: string;
  words: WordStamp[];
}

export type TapeMediaKind = 'audio' | 'youtube' | 'video-file';

export interface TapeItem {
  id: string;
  slug: string;
  title: string;
  artist: string;
  year?: string;
  sideLabel: string;
  durationHint?: number; // seconds, helps LRCLIB match
  shellColor: ShellColorId;
  source: 'shelf' | 'custom';
  mediaKind?: TapeMediaKind;
  /** YouTube metadata for video tapes */
  youtubeId?: string;
  youtubeUrl?: string;
  /** Static URLs for shelf tapes */
  audioUrl?: string;
  posterUrl?: string;
  asciiUrl?: string;
  lrcUrl?: string;
  /** Runtime or IndexedDB blobs */
  audioBlob?: Blob;
  videoBlob?: Blob;
  posterBlob?: Blob;
  coverBlob?: Blob; // official square album cover for Cover ASCII mode
  lrcText?: string;
  vttText?: string;
  lyricOffset?: number; // seconds nudge for music video intros
  /** Cached ASCII grid */
  asciiCols?: number;
  asciiRows?: number;
  asciiLevels?: Uint8Array;
  /** Procedural poster theme for shelf tapes without a poster file */
  artMotif?:
    | 'about-you'
    | 'american-pie'
    | 'vienna'
    | 'how-to-save-a-life'
    | 'hey-there-delilah'
    | 'iris'
    | 'american-wedding'
    | 'let-down'
    | 'somewhere-only-we-know'
    | 'dont-wanna-miss';
  createdAt?: number;
}

export interface ThemeDef {
  id: string;
  name: string;
  low: [number, number, number];
  high: [number, number, number];
  accent: [number, number, number];
}

export type CrtShaderMode =
  | 'classic'
  | 'vhs'
  | 'pvm'
  | 'glitch'
  | 'gameboy'
  | 'thermal';

export type GlyphSetId = 'ascii' | 'blocks' | 'matrix';

export type RoomMood = 'golden' | 'rainy' | 'midnight';

export interface VisualSettings {
  autoColor: boolean;
  themeIndex: number; // 0=mono, 1=sunset, 2=ocean, 3=neon, 4=ember
  glow: boolean;
  particles: boolean;
  spectrum: boolean;
  calm: boolean;
  lyricsEnabled: boolean;
  intensity: number; // 0.1 .. 3.0
  crtEffects: boolean;
  crtShaderMode: CrtShaderMode;
  glyphSet: GlyphSetId;
  roomMood: RoomMood;
  roomBloom: boolean;
  videoColor: boolean; // true = tint ASCII with live video RGB, false = Vienna theme
  videoFit: 'fill' | 'fit'; // fill = center-cropped square, fit = 16:9 letterbox
  videoDisplayMode: 'video' | 'cover'; // switch between live video ASCII and About-You-style album cover ASCII
  lyricPosition: 'top' | 'center' | 'bottom'; // vertical placement of ASCII lyrics on the CRT
  lyricScale: number; // 0.6 .. 1.8 multiplier for ASCII lyrics size
  lyricOffset: number; // seconds shift for syncing music video intros
}

export const MAX_BOX_CAPACITY = 10;

export interface PlaylistBox {
  id: string;
  name: string;
  tapeIds: string[];
  createdAt: number;
  updatedAt: number;
}

export type RepeatMode = 'off' | 'all' | 'one';

export interface AudioAnalysisFrame {
  bass: number;
  mid: number;
  treble: number;
  energy: number;
  bars: Float32Array; // length 48
  beatStrength: number; // >0 on beat onset frame
}
