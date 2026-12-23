import type { TapeItem } from '../types';

export const PALETTE = ' .,:;-=+*xX#%&@';

const LEVEL_MAP = new Uint8Array(128);
for (let i = 0; i < PALETTE.length; i++) {
  LEVEL_MAP[PALETTE.charCodeAt(i)] = i;
}

export interface AsciiGrid {
  cols: number;
  rows: number;
  levels: Uint8Array;
}

/**
 * Parse a pre-generated poster_ascii.txt file directly into a level grid.
 */
export function parseAsciiText(text: string): AsciiGrid {
  const lines = text
    .replace(/\r/g, '')
    .split('\n')
    .filter((l) => l.length > 0);
  const rows = lines.length;
  const cols = lines[0]?.length ?? 0;
  const levels = new Uint8Array(rows * cols);
  for (let y = 0; y < rows; y++) {
    const line = lines[y];
    const rowOff = y * cols;
    for (let x = 0; x < cols; x++) {
      const code = line.charCodeAt(x);
      levels[rowOff + x] = code < 128 ? LEVEL_MAP[code] : 0;
    }
  }
  return { cols, rows, levels };
}

/**
 * Downsample an AsciiGrid cleanly if mobile/performance mode requests fewer cells.
 */
export function downsampleAsciiGrid(
  grid: AsciiGrid,
  targetCols: number,
  targetRows: number
): AsciiGrid {
  if (grid.cols <= targetCols && grid.rows <= targetRows) return grid;
  const out = new Uint8Array(targetCols * targetRows);
  for (let y = 0; y < targetRows; y++) {
    const sy = Math.min(
      grid.rows - 1,
      Math.floor((y / targetRows) * grid.rows)
    );
    for (let x = 0; x < targetCols; x++) {
      const sx = Math.min(
        grid.cols - 1,
        Math.floor((x / targetCols) * grid.cols)
      );
      out[y * targetCols + x] = grid.levels[sy * grid.cols + sx];
    }
  }
  return { cols: targetCols, rows: targetRows, levels: out };
}

/**
 * Convert any Image / HTMLCanvasElement to an ASCII level grid.
 * Uses a 2.25:1 character aspect ratio (CW=4, CH=9) so square posters stay square.
 */
export function imageToAsciiGrid(
  source: CanvasImageSource,
  cols = 200,
  rows = 92
): AsciiGrid {
  const canvas = document.createElement('canvas');
  canvas.width = cols;
  canvas.height = rows;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return { cols, rows, levels: new Uint8Array(cols * rows) };
  }

  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, cols, rows);

  // Center-crop cover draw
  const sw =
    'naturalWidth' in source
      ? (source as HTMLImageElement).naturalWidth || cols
      : 'width' in source
        ? Number(source.width) || cols
        : cols;
  const sh =
    'naturalHeight' in source
      ? (source as HTMLImageElement).naturalHeight || rows
      : 'height' in source
        ? Number(source.height) || rows
        : rows;

  const side = Math.min(sw, sh);
  const sx = (sw - side) / 2;
  const sy = (sh - side) / 2;
  ctx.drawImage(source, sx, sy, side, side, 0, 0, cols, rows);

  const img = ctx.getImageData(0, 0, cols, rows).data;
  const lum = new Float32Array(cols * rows);
  let minL = 1;
  let maxL = 0;

  for (let i = 0; i < cols * rows; i++) {
    const r = img[i * 4] / 255;
    const g = img[i * 4 + 1] / 255;
    const b = img[i * 4 + 2] / 255;
    const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    lum[i] = l;
    if (l < minL) minL = l;
    if (l > maxL) maxL = l;
  }

  const range = Math.max(0.08, maxL - minL);
  const levels = new Uint8Array(cols * rows);
  const maxIdx = PALETTE.length - 1;

  for (let i = 0; i < lum.length; i++) {
    // Contrast stretch + slight gamma curve so dark skies stay clean black
    const norm = Math.max(0, Math.min(1, (lum[i] - minL) / range));
    const shaped = Math.pow(norm, 1.15);
    const level = shaped < 0.07 ? 0 : Math.round(shaped * maxIdx);
    levels[i] = level;
  }

  return { cols, rows, levels };
}

export function loadImageFromBlobOrUrl(src: Blob | string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const isBlob = typeof src !== 'string';
    const url = isBlob ? URL.createObjectURL(src) : src;
    img.onload = () => {
      if (isBlob) URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = (err) => {
      if (isBlob) URL.revokeObjectURL(url);
      reject(err);
    };
    img.src = url;
  });
}

/**
 * Render an ASCII preview string (smaller grid) for the Custom Tape Maker UI.
 */
export function gridToPreviewText(grid: AsciiGrid, maxCols = 64, maxRows = 28): string {
  const small = downsampleAsciiGrid(grid, maxCols, maxRows);
  const lines: string[] = [];
  for (let y = 0; y < small.rows; y++) {
    let row = '';
    for (let x = 0; x < small.cols; x++) {
      row += PALETTE[small.levels[y * small.cols + x]] ?? ' ';
    }
    lines.push(row);
  }
  return lines.join('\n');
}

/**
 * Generates high-contrast evocative vintage poster art on a canvas for preloaded
 * shelf tapes that don't have a PNG poster file on disk yet.
 * Produces both a crisp cassette cover dataURL and rich ASCII CRT artwork!
 */
export function generateProceduralPosterCanvas(
  motif: TapeItem['artMotif'],
  title: string,
  artist: string,
  size = 420
): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;

  // Dark atmospheric sky
  const bg = ctx.createLinearGradient(0, 0, 0, size);
  bg.addColorStop(0, '#070709');
  bg.addColorStop(0.55, '#14151c');
  bg.addColorStop(1, '#09090c');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);

  const cx = size * 0.5;
  const cy = size * 0.56;

  ctx.save();
  switch (motif) {
    case 'vienna': {
      // Viennese clocktower / cathedral spire & warm glowing moon
      const moon = ctx.createRadialGradient(cx, cy - 55, 8, cx, cy - 55, 110);
      moon.addColorStop(0, '#fff7e6');
      moon.addColorStop(0.45, '#d4b483');
      moon.addColorStop(1, 'rgba(20,20,24,0)');
      ctx.fillStyle = moon;
      ctx.beginPath();
      ctx.arc(cx, cy - 55, 110, 0, Math.PI * 2);
      ctx.fill();
      // Spire silhouette + lit arched windows
      ctx.fillStyle = '#09090d';
      ctx.beginPath();
      ctx.moveTo(cx, cy - 135);
      ctx.lineTo(cx + 38, cy + 40);
      ctx.lineTo(cx + 95, cy + 60);
      ctx.lineTo(cx + 95, size);
      ctx.lineTo(cx - 95, size);
      ctx.lineTo(cx - 95, cy + 60);
      ctx.lineTo(cx - 38, cy + 40);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#f2e8d5';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(cx, cy - 5, 22, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx, cy - 5);
      ctx.lineTo(cx, cy - 20);
      ctx.moveTo(cx, cy - 5);
      ctx.lineTo(cx + 12, cy + 2);
      ctx.stroke();
      break;
    }
    case 'american-pie': {
      // Classic desert highway vanishing into a radiant sun & vinyl horizon
      const sun = ctx.createRadialGradient(cx, cy - 15, 10, cx, cy - 15, 125);
      sun.addColorStop(0, '#ffffff');
      sun.addColorStop(0.4, '#f5c26b');
      sun.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = sun;
      ctx.beginPath();
      ctx.arc(cx, cy - 15, 125, 0, Math.PI * 2);
      ctx.fill();
      // Horizon + perspective road
      ctx.fillStyle = '#111';
      ctx.fillRect(0, cy + 25, size, size - cy);
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(cx - 12, cy + 25);
      ctx.lineTo(cx - 160, size);
      ctx.moveTo(cx + 12, cy + 25);
      ctx.lineTo(cx + 160, size);
      ctx.stroke();
      ctx.setLineDash([14, 14]);
      ctx.beginPath();
      ctx.moveTo(cx, cy + 28);
      ctx.lineTo(cx, size);
      ctx.stroke();
      ctx.setLineDash([]);
      break;
    }
    case 'how-to-save-a-life': {
      // Glowing EKG heartbeat pulse cutting across a glowing sphere
      const halo = ctx.createRadialGradient(cx, cy, 12, cx, cy, 130);
      halo.addColorStop(0, 'rgba(235,245,255,0.65)');
      halo.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = halo;
      ctx.fillRect(0, 0, size, size);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(24, cy + 15);
      ctx.lineTo(cx - 95, cy + 15);
      ctx.lineTo(cx - 65, cy - 15);
      ctx.lineTo(cx - 40, cy + 50);
      ctx.lineTo(cx - 10, cy - 95);
      ctx.lineTo(cx + 22, cy + 75);
      ctx.lineTo(cx + 48, cy - 25);
      ctx.lineTo(cx + 78, cy + 15);
      ctx.lineTo(size - 24, cy + 15);
      ctx.stroke();
      break;
    }
    case 'hey-there-delilah': {
      // New York skyline reflection across water + glowing guitar soundhole
      ctx.fillStyle = '#d9dce5';
      const towers = [
        [45, 90, 32],
        [85, 135, 28],
        [120, 175, 36],
        [165, 120, 30],
        [205, 195, 34],
        [248, 150, 32],
        [288, 110, 30],
        [326, 145, 38],
      ];
      for (const [x, h, w] of towers) {
        ctx.fillStyle = 'rgba(220,226,240,0.85)';
        ctx.fillRect(x, cy + 45 - h, w, h);
        // Reflection
        ctx.fillStyle = 'rgba(180,190,210,0.3)';
        ctx.fillRect(x, cy + 55, w, h * 0.5);
      }
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(20, cy + 50);
      ctx.lineTo(size - 20, cy + 50);
      ctx.stroke();
      break;
    }
    case 'iris': {
      // Concentric glowing eye / aperture rings
      for (let r = 135; r >= 20; r -= 18) {
        ctx.strokeStyle = `rgba(255,255,255,${0.25 + (1 - r / 140) * 0.75})`;
        ctx.lineWidth = r % 36 === 0 ? 5 : 2;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.stroke();
      }
      // Radial iris spokes
      ctx.strokeStyle = 'rgba(255,255,255,0.45)';
      ctx.lineWidth = 2;
      for (let a = 0; a < Math.PI * 2; a += Math.PI / 18) {
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * 32, cy + Math.sin(a) * 32);
        ctx.lineTo(cx + Math.cos(a) * 125, cy + Math.sin(a) * 125);
        ctx.stroke();
      }
      break;
    }
    case 'american-wedding': {
      // Classic vintage coupe headlights / palm horizon glow
      const glow = ctx.createRadialGradient(cx, cy + 20, 15, cx, cy + 20, 155);
      glow.addColorStop(0, '#ffdfb0');
      glow.addColorStop(0.5, 'rgba(230,130,65,0.55)');
      glow.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, size, size);
      // Twin bright headlights + bumper lines
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(cx - 82, cy + 45, 22, 0, Math.PI * 2);
      ctx.arc(cx + 82, cy + 45, 22, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 5;
      ctx.strokeRect(cx - 120, cy + 12, 240, 68);
      break;
    }
    case 'let-down': {
      // Geometric highway overpass & glowing commuter arcs (OK Computer aesthetic)
      ctx.strokeStyle = '#e8eef8';
      ctx.lineWidth = 4;
      for (let i = 0; i < 7; i++) {
        ctx.beginPath();
        ctx.arc(cx, cy + 130, 65 + i * 26, Math.PI * 1.12, Math.PI * 1.88);
        ctx.stroke();
      }
      ctx.fillStyle = '#ffffff';
      for (let i = 0; i < 24; i++) {
        const x = 40 + ((i * 73) % (size - 80));
        const y = 75 + ((i * 47) % (size - 160));
        ctx.fillRect(x, y, 6, 6);
      }
      break;
    }
    case 'somewhere-only-we-know': {
      // Moonlit pine forest clearing & glowing lantern path
      const moon = ctx.createRadialGradient(cx, cy - 60, 10, cx, cy - 60, 95);
      moon.addColorStop(0, '#ffffff');
      moon.addColorStop(0.5, '#b8d4c8');
      moon.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = moon;
      ctx.beginPath();
      ctx.arc(cx, cy - 60, 95, 0, Math.PI * 2);
      ctx.fill();
      // Silhouetted pine trees framing the clearing
      const drawTree = (tx: number, scale: number) => {
        ctx.fillStyle = '#0c0f12';
        ctx.strokeStyle = 'rgba(230,245,235,0.65)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(tx, cy - 90 * scale);
        ctx.lineTo(tx + 46 * scale, cy + 120);
        ctx.lineTo(tx - 46 * scale, cy + 120);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      };
      drawTree(70, 1.1);
      drawTree(125, 0.85);
      drawTree(size - 70, 1.15);
      drawTree(size - 125, 0.8);
      break;
    }
    case 'dont-wanna-miss': {
      // Cosmic eclipse & starfield burst
      const eclipse = ctx.createRadialGradient(cx, cy, 46, cx, cy, 150);
      eclipse.addColorStop(0, '#000000');
      eclipse.addColorStop(0.32, '#000000');
      eclipse.addColorStop(0.4, '#ffffff');
      eclipse.addColorStop(0.62, 'rgba(255,190,110,0.65)');
      eclipse.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = eclipse;
      ctx.beginPath();
      ctx.arc(cx, cy, 150, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff';
      for (let i = 0; i < 45; i++) {
        const a = i * 2.39996;
        const r = 75 + ((i * 29) % 120);
        ctx.fillRect(cx + Math.cos(a) * r, cy + Math.sin(a) * r, 3, 3);
      }
      break;
    }
    default: {
      const grad = ctx.createRadialGradient(cx, cy, 10, cx, cy, 140);
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, 140, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();

  // Subtle bottom vignette + typography stamp (only for cover thumbnail; ASCII still looks great)
  const vig = ctx.createLinearGradient(0, size * 0.74, 0, size);
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(0,0,0,0.88)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, size * 0.74, size, size * 0.26);

  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.font = '600 22px "Space Grotesk", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(title.toUpperCase(), cx, size - 44);
  ctx.fillStyle = 'rgba(255,255,255,0.62)';
  ctx.font = '400 13px "IBM Plex Mono", monospace';
  ctx.fillText(artist.toUpperCase(), cx, size - 22);

  return c;
}
