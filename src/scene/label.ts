import * as THREE from 'three';
import { SHELL_COLORS } from '../data/catalog';
import type { TapeItem } from '../types';

/** Deterministic PRNG seeded by tape id so each cassette's tilt/doodle stays consistent. */
function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function seededRand(seed: number): () => number {
  let s = seed || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function drawDoodle(
  ctx: CanvasRenderingContext2D,
  kind: number,
  x: number,
  y: number,
  color: string
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 3.2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (kind === 0) {
    // Hand-drawn 5-point star
    ctx.beginPath();
    for (let i = 0; i < 5; i++) {
      const a = (i * 4 * Math.PI) / 5 - Math.PI / 2;
      const px = Math.cos(a) * 18;
      const py = Math.sin(a) * 18;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.stroke();
  } else if (kind === 1) {
    // Musical eighth note
    ctx.beginPath();
    ctx.ellipse(-6, 10, 8, 6, -0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(1, 9);
    ctx.lineTo(1, -16);
    ctx.quadraticCurveTo(14, -12, 12, -2);
    ctx.stroke();
  } else if (kind === 2) {
    // Small hand-drawn heart
    ctx.beginPath();
    ctx.moveTo(0, 12);
    ctx.bezierCurveTo(-18, -2, -16, -18, 0, -6);
    ctx.bezierCurveTo(16, -18, 18, -2, 0, 12);
    ctx.stroke();
  } else {
    // Little spiral / cassette squiggle
    ctx.beginPath();
    for (let t = 0; t < 16; t++) {
      const r = t * 1.1;
      const a = t * 0.72;
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r;
      if (t === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
  }
  ctx.restore();
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const words = text.trim().split(/\s+/);
  const lines: string[] = [];
  let cur = '';

  for (const w of words) {
    const test = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(test).width <= maxWidth || !cur) {
      cur = test;
    } else {
      lines.push(cur);
      cur = w;
      if (lines.length === maxLines - 1) break;
    }
  }
  if (cur) {
    // Append remaining words if we exited early
    const used = lines.join(' ').split(/\s+/).filter(Boolean).length;
    const rest = words.slice(used).join(' ');
    lines.push(rest || cur);
  }
  return lines.slice(0, maxLines);
}

/**
 * Paints the front handwritten cassette label (1024 x 432) onto a CanvasTexture.
 * Can be called once immediately and redrawn once the poster image or Caveat font finishes loading.
 */
export function drawCassetteLabelCanvas(
  canvas: HTMLCanvasElement,
  tape: TapeItem,
  posterImg?: CanvasImageSource | null
): void {
  const W = 1024;
  const H = 432;
  if (canvas.width !== W || canvas.height !== H) {
    canvas.width = W;
    canvas.height = H;
  }
  const ctx = canvas.getContext('2d')!;
  const shell = SHELL_COLORS[tape.shellColor];
  const rand = seededRand(hashString(tape.id));

  const isLightLabel = shell.labelBg !== '#1e1c1a';
  const paperBg = isLightLabel ? '#e9dfc9' : '#211e1b';
  const inkMain = isLightLabel ? '#111521' : '#f4ecd8';
  const inkSub = isLightLabel ? 'rgba(20, 26, 40, 0.82)' : 'rgba(244, 236, 216, 0.82)';

  // 1. Cream / dark paper base
  ctx.fillStyle = paperBg;
  ctx.fillRect(0, 0, W, H);

  // Subtle paper speckle & age warmth
  for (let i = 0; i < 900; i++) {
    const px = Math.floor(rand() * W);
    const py = Math.floor(rand() * H);
    ctx.fillStyle =
      rand() > 0.5 ? 'rgba(130, 95, 50, 0.06)' : 'rgba(0, 0, 0, 0.04)';
    ctx.fillRect(px, py, 2 + rand() * 2, 2);
  }

  // 2. Top coloured header band
  ctx.fillStyle = shell.accent;
  ctx.fillRect(0, 0, W, 54);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.16)';
  ctx.fillRect(0, 48, W, 6);

  // Header metadata
  ctx.fillStyle = '#14110e';
  ctx.font = '600 22px "IBM Plex Mono", monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(tape.sideLabel || 'SIDE A · VIENNA', 26, 27);

  ctx.textAlign = 'right';
  ctx.fillText(tape.year ? `VIENNA · ${tape.year}` : 'VIENNA STUDIO · C-60', W - 26, 27);

  // 3. Faint notebook ruled lines in the upper writing zone (strictly above reel window)
  const textAreaLeft = 36;
  const textAreaRight = 768;
  ctx.strokeStyle = isLightLabel
    ? 'rgba(65, 95, 135, 0.2)'
    : 'rgba(244, 236, 216, 0.14)';
  ctx.lineWidth = 2;
  for (const ry of [144, 212]) {
    ctx.beginPath();
    ctx.moveTo(textAreaLeft, ry);
    ctx.lineTo(textAreaRight, ry);
    ctx.stroke();
  }

  // 4. Handwritten song title & artist in Caveat — positioned cleanly above the reel window!
  const tilt = (rand() - 0.5) * 0.024;
  ctx.save();
  ctx.translate(textAreaLeft + 10, 128);
  ctx.rotate(tilt);

  const maxTextW = textAreaRight - textAreaLeft - 48;
  let titleFontSize = 96;
  ctx.font = `700 ${titleFontSize}px "Caveat", cursive`;
  const measured = ctx.measureText(tape.title).width;
  if (measured > maxTextW) {
    titleFontSize = Math.max(58, Math.floor(titleFontSize * (maxTextW / measured)));
  }
  ctx.font = `700 ${titleFontSize}px "Caveat", cursive`;

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  // Double-stroke ink for warm marker feel
  ctx.fillStyle = inkMain;
  ctx.globalAlpha = 0.32;
  ctx.fillText(tape.title, 1.8, 1.4, maxTextW);
  ctx.globalAlpha = 1;
  ctx.fillText(tape.title, 0, 0, maxTextW);

  // Hand-drawn underline beneath title
  const underW = Math.min(maxTextW, ctx.measureText(tape.title).width * 0.94);
  ctx.strokeStyle = shell.accent;
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(2, 12);
  ctx.quadraticCurveTo(underW * 0.5, 6, underW, 13);
  ctx.stroke();

  // Artist name right on the second ruled line (still above reel window)
  ctx.font = '700 54px "Caveat", cursive';
  ctx.fillStyle = inkSub;
  ctx.fillText(`— ${tape.artist}`, 8, 72, maxTextW - 20);
  ctx.restore();

  // 5. Small marker doodle in upper-mid right
  const doodleKind = Math.floor(rand() * 4);
  drawDoodle(ctx, doodleKind, 738, 114, shell.accent);

  // 6. Taped-on square poster sticker in upper-right corner (never overlaps reel window)
  const stickerSize = 180;
  const sx = W - stickerSize - 32;
  const sy = 68;
  ctx.save();
  ctx.translate(sx + stickerSize / 2, sy + stickerSize / 2);
  ctx.rotate((rand() - 0.5) * 0.055);

  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.fillRect(-stickerSize / 2 + 5, -stickerSize / 2 + 7, stickerSize, stickerSize);

  ctx.fillStyle = '#faf6ee';
  ctx.fillRect(-stickerSize / 2 - 5, -stickerSize / 2 - 5, stickerSize + 10, stickerSize + 10);

  if (posterImg) {
    ctx.drawImage(posterImg, -stickerSize / 2, -stickerSize / 2, stickerSize, stickerSize);
  } else {
    ctx.fillStyle = '#18181c';
    ctx.fillRect(-stickerSize / 2, -stickerSize / 2, stickerSize, stickerSize);
  }

  // Translucent masking tape across top edge
  ctx.fillStyle = 'rgba(235, 224, 195, 0.78)';
  ctx.fillRect(-38, -stickerSize / 2 - 14, 76, 20);
  ctx.restore();

  // 7. Bottom micro-print (visible on left/right sides below reels)
  ctx.fillStyle = inkSub;
  ctx.font = '600 18px "IBM Plex Mono", monospace';
  ctx.textAlign = 'left';
  ctx.fillText('TYPE II · CrO2', 32, H - 22);
  ctx.textAlign = 'right';
  ctx.fillText('VIENNA HI-FI', W - 32, H - 22);
}

/**
 * Paints the special blank "Make a tape!" cassette label for the My Tapes row.
 */
export function drawBlankTapeLabelCanvas(canvas: HTMLCanvasElement): void {
  const W = 1024;
  const H = 432;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#ebe2cd';
  ctx.fillRect(0, 0, W, H);

  // Amber craft band
  ctx.fillStyle = '#d9983f';
  ctx.fillRect(0, 0, W, 54);
  ctx.fillStyle = '#16110b';
  ctx.font = '600 22px "IBM Plex Mono", monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('BLANK C-60 · RECORD YOUR OWN', 26, 27);
  ctx.textAlign = 'right';
  ctx.fillText('MY TAPES', W - 26, 27);

  // Ruled lines strictly in upper visible area
  ctx.strokeStyle = 'rgba(60, 85, 120, 0.22)';
  ctx.lineWidth = 2;
  for (const ry of [144, 212]) {
    ctx.beginPath();
    ctx.moveTo(42, ry);
    ctx.lineTo(W - 220, ry);
    ctx.stroke();
  }

  // Handwritten prompt above the reel window
  ctx.save();
  ctx.translate(54, 134);
  ctx.rotate(-0.015);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#121520';
  ctx.font = '700 96px "Caveat", cursive';
  ctx.fillText('Make a tape!', 0, 0);
  ctx.font = '700 50px "Caveat", cursive';
  ctx.fillStyle = 'rgba(22, 26, 38, 0.8)';
  ctx.fillText('click to add MP3 + poster', 6, 68);
  ctx.restore();

  // Hand-drawn plus circle in upper-right corner (above reel window)
  ctx.save();
  ctx.translate(W - 125, 148);
  ctx.strokeStyle = '#c87320';
  ctx.lineWidth = 7;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(0, 0, 58, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-26, 0);
  ctx.lineTo(26, 0);
  ctx.moveTo(0, -26);
  ctx.lineTo(0, 26);
  ctx.stroke();
  ctx.restore();
}

/**
 * Helper to create a properly configured THREE.CanvasTexture for a cassette label.
 */
export function createLabelTexture(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}
