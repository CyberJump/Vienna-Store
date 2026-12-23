import type { LyricLine, WordStamp } from '../types';

const LINE_STAMP_RE = /\[(\d+):(\d{2})(?:\.(\d{1,3}))?\]/g;
const WORD_STAMP_RE = /<(\d+):(\d{2})(?:\.(\d{1,3}))?>/g;
const OFFSET_RE = /^\[offset:([+-]?\d+)\]/i;

function parseStampSeconds(
  minStr: string,
  secStr: string,
  fracStr: string | undefined,
  offsetMs: number
): number {
  const frac = (fracStr ?? '0').padEnd(3, '0').slice(0, 3);
  return (
    parseInt(minStr, 10) * 60 +
    parseInt(secStr, 10) +
    parseInt(frac, 10) / 1000 +
    offsetMs / 1000
  );
}

/**
 * Port of load_lrc() from ascii_beat_poster.py.
 * Supports both standard [mm:ss.xx] LRC and enhanced word-level <mm:ss.xx> LRC.
 */
export function parseLrc(rawText: string): LyricLine[] {
  if (!rawText || !rawText.trim()) return [];
  const entries: LyricLine[] = [];
  let offsetMs = 0;

  const lines = rawText.replace(/^\uFEFF/, '').split(/\r?\n/);
  for (const line of lines) {
    const offsetMatch = line.match(OFFSET_RE);
    if (offsetMatch) {
      offsetMs = parseInt(offsetMatch[1], 10);
      continue;
    }

    LINE_STAMP_RE.lastIndex = 0;
    const matches = [...line.matchAll(LINE_STAMP_RE)];
    if (matches.length === 0) continue;

    const body = line.replace(LINE_STAMP_RE, '');
    for (const match of matches) {
      const lineTime = Math.max(
        0,
        parseStampSeconds(match[1], match[2], match[3], offsetMs)
      );
      const words: WordStamp[] = [];
      let cursor = 0;
      let wordTime = lineTime;

      WORD_STAMP_RE.lastIndex = 0;
      for (const tag of body.matchAll(WORD_STAMP_RE)) {
        const tagIdx = tag.index ?? cursor;
        const segment = body.slice(cursor, tagIdx).trim();
        if (segment) {
          for (const w of segment.split(/\s+/)) {
            words.push({ time: wordTime, word: w });
          }
        }
        wordTime = Math.max(
          0,
          parseStampSeconds(tag[1], tag[2], tag[3], offsetMs)
        );
        cursor = tagIdx + tag[0].length;
      }

      const tail = body.slice(cursor).trim();
      if (tail) {
        for (const w of tail.split(/\s+/)) {
          words.push({ time: wordTime, word: w });
        }
      }

      const text = words.map((w) => w.word).join(' ');
      entries.push({ time: lineTime, text, words });
    }
  }

  entries.sort((a, b) => a.time - b.time);

  // Line-level lyrics (e.g. from LRCLIB) have no word stamps: spread the words
  // across the line so the ASCII banner reveals them one by one.
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (e.words.length > 1 && e.words.every((w) => w.time === e.words[0].time)) {
      const next = i + 1 < entries.length ? entries[i + 1].time : e.time + 4;
      const span = Math.max(0.8, Math.min(next - e.time, e.words.length * 0.42)) * 0.85;
      e.words.forEach((w, j) => {
        w.time = e.time + (span * j) / e.words.length;
      });
    }
  }
  return entries;
}

export interface ActiveLyricState {
  lineIndex: number;
  line: LyricLine | null;
  revealedWords: number;
  nextLine: LyricLine | null;
}

/**
 * Binary search active lyric line and revealed word count for the current playback time.
 */
export function getActiveLyric(
  lyrics: LyricLine[],
  seconds: number,
  offset = 0
): ActiveLyricState {
  if (!lyrics.length) {
    return { lineIndex: -1, line: null, revealedWords: 0, nextLine: null };
  }

  let lo = 0;
  let hi = lyrics.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (lyrics[mid].time + offset <= seconds) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  const idx = lo - 1;
  if (idx < 0) {
    return {
      lineIndex: -1,
      line: null,
      revealedWords: 0,
      nextLine: lyrics[0] ?? null,
    };
  }

  const line = lyrics[idx];
  const nextLine = idx + 1 < lyrics.length ? lyrics[idx + 1] : null;
  if (!line.words.length) {
    return { lineIndex: idx, line: null, revealedWords: 0, nextLine };
  }

  let revealed = 0;
  for (const w of line.words) {
    if (w.time + offset <= seconds) revealed++;
  }

  return { lineIndex: idx, line, revealedWords: revealed, nextLine };
}

/**
 * Fetch synced lyrics from LRCLIB directly from the browser.
 * Never throws; returns null if not found or offline.
 */
export async function fetchLrclibLyrics(
  title: string,
  artist?: string,
  durationSec?: number
): Promise<string | null> {
  const cleanTitle = title.trim();
  const cleanArtist = (artist ?? '').trim();
  if (!cleanTitle) return null;

  try {
    // 1. Try exact match via /api/get when artist is provided
    if (cleanArtist) {
      const params = new URLSearchParams({
        track_name: cleanTitle,
        artist_name: cleanArtist,
      });
      if (durationSec && Number.isFinite(durationSec) && durationSec > 10) {
        params.set('duration', String(Math.round(durationSec)));
      }
      const res = await fetch(`https://lrclib.net/api/get?${params.toString()}`, {
        headers: { Accept: 'application/json' },
      });
      if (res.ok) {
        const data = (await res.json()) as { syncedLyrics?: string | null };
        if (data.syncedLyrics) return data.syncedLyrics;
      }
    }

    // 2. Fallback to /api/search
    const searchParams = new URLSearchParams({
      track_name: cleanTitle,
    });
    if (cleanArtist) {
      searchParams.set('artist_name', cleanArtist);
    }
    const searchRes = await fetch(
      `https://lrclib.net/api/search?${searchParams.toString()}`,
      { headers: { Accept: 'application/json' } }
    );
    if (!searchRes.ok) return null;

    const results = (await searchRes.json()) as Array<{
      syncedLyrics?: string | null;
      duration?: number;
    }>;
    if (!Array.isArray(results) || results.length === 0) return null;

    const withSynced = results.filter((r) => Boolean(r.syncedLyrics));
    if (withSynced.length === 0) return null;

    if (durationSec && Number.isFinite(durationSec)) {
      withSynced.sort(
        (a, b) =>
          Math.abs((a.duration ?? durationSec) - durationSec) -
          Math.abs((b.duration ?? durationSec) - durationSec)
      );
    }
    return withSynced[0].syncedLyrics ?? null;
  } catch {
    return null;
  }
}
