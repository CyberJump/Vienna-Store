import type { LyricLine, WordStamp } from '../types';

const CUE_TIME_RE =
  /(?:(\d{1,2}):)?(\d{2}):(\d{2})[.,](\d{1,3})\s*-->\s*(?:(\d{1,2}):)?(\d{2}):(\d{2})[.,](\d{1,3})/;
const INLINE_WORD_TIME_RE = /<(?:(\d{1,2}):)?(\d{2}):(\d{2})[.,](\d{1,3})>/g;

function toSeconds(h: string | undefined, m: string, s: string, ms: string): number {
  const hours = h ? parseInt(h, 10) : 0;
  const frac = ms.padEnd(3, '0').slice(0, 3);
  return hours * 3600 + parseInt(m, 10) * 60 + parseInt(s, 10) + parseInt(frac, 10) / 1000;
}

function stripTags(str: string): string {
  return str
    .replace(/<\/?[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\[[^\]]*\]/g, '') // drop [Music], [Applause]
    .trim();
}

/**
 * Parse WebVTT (.vtt) subtitles (including YouTube's word-timed <hh:mm:ss.mmm><c> auto-captions)
 * into Vienna's LyricLine[] format.
 */
export function parseVtt(rawVtt: string): LyricLine[] {
  if (!rawVtt || !rawVtt.trim()) return [];
  const blocks = rawVtt.replace(/\r/g, '').split(/\n{2,}/);
  const out: LyricLine[] = [];

  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    const timeIdx = lines.findIndex((l) => CUE_TIME_RE.test(l));
    if (timeIdx === -1) continue;

    const tm = lines[timeIdx].match(CUE_TIME_RE)!;
    const startSec = toSeconds(tm[1], tm[2], tm[3], tm[4]);
    const endSec = toSeconds(tm[5], tm[6], tm[7], tm[8]);
    const rawBody = lines.slice(timeIdx + 1).join(' ');
    if (!rawBody) continue;

    // Check for YouTube inline word timing tags <00:01.234>
    INLINE_WORD_TIME_RE.lastIndex = 0;
    const wordMatches = [...rawBody.matchAll(INLINE_WORD_TIME_RE)];
    const words: WordStamp[] = [];

    if (wordMatches.length > 0) {
      let cursor = 0;
      let curTime = startSec;
      for (const m of wordMatches) {
        const idx = m.index ?? cursor;
        const seg = stripTags(rawBody.slice(cursor, idx));
        if (seg) {
          for (const w of seg.split(/\s+/)) {
            if (w) words.push({ time: curTime, word: w });
          }
        }
        curTime = toSeconds(m[1], m[2], m[3], m[4]);
        cursor = idx + m[0].length;
      }
      const tail = stripTags(rawBody.slice(cursor));
      if (tail) {
        for (const w of tail.split(/\s+/)) {
          if (w) words.push({ time: curTime, word: w });
        }
      }
    } else {
      const clean = stripTags(rawBody);
      if (!clean) continue;
      const tokens = clean.split(/\s+/).filter(Boolean);
      const span = Math.max(0.5, Math.min(endSec - startSec, tokens.length * 0.4)) * 0.85;
      tokens.forEach((w, i) => {
        words.push({ time: startSec + (span * i) / Math.max(1, tokens.length), word: w });
      });
    }

    if (words.length === 0) continue;
    const text = words.map((w) => w.word).join(' ');

    // Deduplicate YouTube rolling-caption repeats
    const prev = out[out.length - 1];
    if (prev && prev.text.toLowerCase() === text.toLowerCase()) continue;
    if (prev && text.toLowerCase().startsWith(prev.text.toLowerCase()) && startSec - prev.time < 2.2) {
      out[out.length - 1] = { time: prev.time, text, words };
      continue;
    }

    out.push({ time: startSec, text, words });
  }

  out.sort((a, b) => a.time - b.time);
  return out;
}
