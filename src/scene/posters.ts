import {
  downsampleAsciiGrid,
  generateProceduralPosterCanvas,
  imageToAsciiGrid,
  loadImageFromBlobOrUrl,
  parseAsciiText,
  type AsciiGrid,
} from '../engine/ascii';
import type { TapeItem } from '../types';

const posterImageCache = new Map<string, Promise<CanvasImageSource>>();

/**
 * Returns a CanvasImageSource (HTMLImageElement or HTMLCanvasElement) for a tape's poster.
 * Used both for the small taped-on poster sticker on the 3D cassette label and ASCII conversion.
 */
export function getPosterImageSource(tape: TapeItem): Promise<CanvasImageSource> {
  const cached = posterImageCache.get(tape.id);
  if (cached) return cached;

  const promise = (async (): Promise<CanvasImageSource> => {
    if (tape.coverBlob) {
      try {
        return await loadImageFromBlobOrUrl(tape.coverBlob);
      } catch {
        // fall back
      }
    }

    if (tape.posterBlob) {
      try {
        return await loadImageFromBlobOrUrl(tape.posterBlob);
      } catch {
        // fall back to procedural
      }
    }

    if (tape.slug === 'about-you' && tape.posterUrl) {
      try {
        return await loadImageFromBlobOrUrl(tape.posterUrl);
      } catch {
        // fall back
      }
    }

    if (tape.posterUrl && tape.slug !== 'about-you') {
      try {
        const head = await fetch(tape.posterUrl, { method: 'HEAD' });
        const ct = head.headers.get('content-type') ?? '';
        if (head.ok && ct.startsWith('image/')) {
          return await loadImageFromBlobOrUrl(tape.posterUrl);
        }
      } catch {
        // use placeholder procedural art
      }
    }

    return generateProceduralPosterCanvas(
      tape.artMotif,
      tape.title,
      tape.artist,
      400
    );
  })();

  posterImageCache.set(tape.id, promise);
  return promise;
}

export function clearPosterCache(tapeId: string): void {
  posterImageCache.delete(tapeId);
}

/**
 * Resolve a tape's ASCII grid for the CRT screen (cached on the tape object).
 */
export async function resolveTapeAsciiGrid(
  tape: TapeItem,
  isMobile: boolean
): Promise<AsciiGrid> {
  if (tape.asciiLevels && tape.asciiCols && tape.asciiRows) {
    return {
      cols: tape.asciiCols,
      rows: tape.asciiRows,
      levels: tape.asciiLevels,
    };
  }

  const targetCols = isMobile ? 120 : 220;
  const targetRows = isMobile ? 56 : 102;

  // 1. Precomputed poster_ascii.txt (About You)
  if (tape.asciiUrl) {
    try {
      const res = await fetch(tape.asciiUrl);
      if (res.ok) {
        const txt = await res.text();
        if (!txt.trim().startsWith('<!DOCTYPE')) {
          let grid = parseAsciiText(txt);
          if (isMobile) {
            grid = downsampleAsciiGrid(grid, 140, 66);
          }
          tape.asciiCols = grid.cols;
          tape.asciiRows = grid.rows;
          tape.asciiLevels = grid.levels;
          return grid;
        }
      }
    } catch {
      // fall through
    }
  }

  // 2. Convert poster image source (uploaded blob, static poster, or placeholder art)
  const img = await getPosterImageSource(tape);
  const grid = imageToAsciiGrid(img, targetCols, targetRows);
  tape.asciiCols = grid.cols;
  tape.asciiRows = grid.rows;
  tape.asciiLevels = grid.levels;
  return grid;
}
