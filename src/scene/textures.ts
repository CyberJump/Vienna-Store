import * as THREE from 'three';

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

/**
 * Rich hand-troweled limewash / Venetian plaster gallery wall texture
 * with warm daylight falloff, subtle tonal clouds, and architectural softness.
 */
export function createGalleryWallTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(1024, 1024);

  // Warm sunlit-studio limewash vertical gradient (rich enough for golden sunbeams to pop!)
  const grad = ctx.createLinearGradient(0, 0, 0, 1024);
  grad.addColorStop(0, '#bfb39e');    // deep ceiling-beam shadow
  grad.addColorStop(0.16, '#d4c9b6'); // soft upper plaster
  grad.addColorStop(0.55, '#ddd2be'); // warm gallery mid-wall
  grad.addColorStop(0.88, '#cfc3ae'); // warm lower tone
  grad.addColorStop(1, '#bfb19a');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 1024);

  // Broad organic limewash trowel clouds (soft overlapping warm/cool mineral washes)
  for (let i = 0; i < 160; i++) {
    const cx = ((i * 197 + Math.sin(i * 1.7) * 140) % 1024 + 1024) % 1024;
    const cy = ((i * 313 + Math.cos(i * 1.3) * 180) % 1024 + 1024) % 1024;
    const rad = 85 + (i % 5) * 42;
    const g = ctx.createRadialGradient(cx, cy, 4, cx, cy, rad);
    if (i % 3 === 0) {
      g.addColorStop(0, 'rgba(255, 251, 240, 0.14)');
      g.addColorStop(1, 'rgba(255, 251, 240, 0)');
    } else if (i % 3 === 1) {
      g.addColorStop(0, 'rgba(196, 178, 152, 0.09)');
      g.addColorStop(1, 'rgba(196, 178, 152, 0)');
    } else {
      g.addColorStop(0, 'rgba(232, 212, 180, 0.08)');
      g.addColorStop(1, 'rgba(232, 212, 180, 0)');
    }
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.fill();
  }

  // Subtle diagonal plaster trowel strokes
  ctx.lineWidth = 2;
  for (let i = 0; i < 420; i++) {
    const x = (i * 131 + (i % 7) * 19) % 1024;
    const y = (i * 211 + (i % 11) * 23) % 1024;
    const len = 24 + (i % 45);
    ctx.strokeStyle =
      i % 2 === 0 ? 'rgba(255, 252, 245, 0.09)' : 'rgba(120, 102, 82, 0.045)';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + len * 0.5, y - 5, x + len, y + 3);
    ctx.stroke();
  }

  // Fine mineral plaster micro-grain
  for (let i = 0; i < 12000; i++) {
    const x = (i * 97 + Math.floor(i / 13) * 11) % 1024;
    const y = (i * 173 + Math.floor(i / 7) * 17) % 1024;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,252,244,0.12)' : 'rgba(95,80,64,0.04)';
    ctx.fillRect(x, y, 2, 2);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(2.5, 1);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Subtle stucco/limewash bump texture so raking sunlight catches the plaster grain.
 */
export function createPlasterBumpTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(512, 512);
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, 512, 512);

  for (let i = 0; i < 90; i++) {
    const cx = (i * 137) % 512;
    const cy = (i * 229) % 512;
    const r = 36 + (i % 4) * 18;
    const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, r);
    const v = i % 2 === 0 ? 156 : 104;
    g.addColorStop(0, `rgba(${v},${v},${v},0.22)`);
    g.addColorStop(1, `rgba(${v},${v},${v},0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  for (let i = 0; i < 6500; i++) {
    const x = (i * 73) % 512;
    const y = (i * 149 + Math.floor(i / 9) * 7) % 512;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(205,205,205,0.16)' : 'rgba(55,55,55,0.16)';
    ctx.fillRect(x, y, 2, 2);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 2);
  return tex;
}

/**
 * Warm weathered indie-shop exposed brick return wall texture (echoes left wall in shop photo).
 */
export function createBrickWallTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(512, 512);

  // Warm lime mortar bed
  ctx.fillStyle = '#cfc2ae';
  ctx.fillRect(0, 0, 512, 512);

  const rows = 16;
  const cols = 4;
  const rowH = 512 / rows;
  const colW = 512 / cols;
  const brickColors = ['#b37c5c', '#a46c4e', '#c28d6b', '#966146', '#ba8666', '#8d5b42'];

  for (let r = 0; r < rows; r++) {
    const offset = (r % 2) * (colW * 0.5);
    for (let col = -1; col <= cols; col++) {
      const bx = col * colW + offset + 3;
      const by = r * rowH + 3;
      const bw = colW - 6;
      const bh = rowH - 5.5;
      const color = brickColors[(r * 7 + col * 3 + 12) % brickColors.length];

      ctx.fillStyle = color;
      ctx.fillRect(bx, by, bw, bh);

      // Subtle brick top highlight & bottom shade
      ctx.fillStyle = 'rgba(255, 240, 220, 0.14)';
      ctx.fillRect(bx, by, bw, 3);
      ctx.fillStyle = 'rgba(42, 24, 14, 0.16)';
      ctx.fillRect(bx, by + bh - 3, bw, 3);

      // Faint aged whitewash dust over brick
      if ((r + col) % 3 === 0) {
        ctx.fillStyle = 'rgba(240, 232, 218, 0.14)';
        ctx.fillRect(bx + 4, by + 2, bw - 8, bh - 4);
      }
    }
  }

  // Subtle brick surface grain
  for (let i = 0; i < 4200; i++) {
    const x = (i * 89) % 512;
    const y = (i * 157 + Math.floor(i / 11) * 5) % 512;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,248,236,0.08)' : 'rgba(35,20,10,0.08)';
    ctx.fillRect(x, y, 2, 2);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1.6, 3.2);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Golden-hour sunny sky & soft sunlit tree canopy seen outside the shop window.
 */
export function createSunlitSkyTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(512, 768);

  // Warm afternoon golden-hour sky gradient (rich azure-to-apricot sunshine contrast)
  const sky = ctx.createLinearGradient(0, 0, 0, 768);
  sky.addColorStop(0.0, '#6ba9db');   // clear afternoon blue sky
  sky.addColorStop(0.28, '#a8cde2');  // airy pale blue
  sky.addColorStop(0.54, '#ffe1a8');  // glowing golden peach
  sky.addColorStop(0.80, '#ffc76e');  // rich golden-hour amber
  sky.addColorStop(1.0, '#f0b25c');   // warm reflected sun glow
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 512, 768);

  // Radiant golden sun disc & bloom near upper-right pane
  const sunGlow = ctx.createRadialGradient(372, 185, 18, 372, 185, 360);
  sunGlow.addColorStop(0.0, 'rgba(255, 255, 245, 1.0)');
  sunGlow.addColorStop(0.18, 'rgba(255, 245, 198, 0.96)');
  sunGlow.addColorStop(0.45, 'rgba(255, 212, 132, 0.56)');
  sunGlow.addColorStop(1.0, 'rgba(255, 200, 118, 0.0)');
  ctx.fillStyle = sunGlow;
  ctx.fillRect(0, 0, 512, 768);

  // Soft sunlit cirrus clouds
  for (const [cx, cy, rx, ry, a] of [
    [150, 165, 130, 26, 0.34],
    [290, 275, 170, 28, 0.28],
    [130, 340, 145, 22, 0.24],
  ]) {
    const cg = ctx.createRadialGradient(cx, cy, 4, cx, cy, rx);
    cg.addColorStop(0, `rgba(255, 250, 236, ${a})`);
    cg.addColorStop(1, 'rgba(255, 250, 236, 0)');
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, ry / rx);
    ctx.fillStyle = cg;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Soft warm distant neighbourhood roofline silhouette in golden haze
  ctx.fillStyle = 'rgba(182, 142, 108, 0.32)';
  ctx.beginPath();
  ctx.moveTo(0, 768);
  ctx.lineTo(0, 610);
  ctx.lineTo(95, 595);
  ctx.lineTo(155, 540);
  ctx.lineTo(225, 595);
  ctx.lineTo(310, 575);
  ctx.lineTo(390, 555);
  ctx.lineTo(512, 580);
  ctx.lineTo(512, 768);
  ctx.closePath();
  ctx.fill();

  // Backlit sunlit leafy foliage peeking softly into the lower-left and bottom panes
  const leaves: Array<[number, number, number, string]> = [
    [65, 560, 72, 'rgba(128, 148, 86, 0.42)'],
    [135, 625, 86, 'rgba(142, 158, 92, 0.38)'],
    [35, 470, 58, 'rgba(156, 168, 98, 0.35)'],
    [440, 645, 92, 'rgba(136, 150, 88, 0.36)'],
    [255, 695, 110, 'rgba(152, 154, 92, 0.30)'],
    [95, 520, 48, 'rgba(210, 206, 122, 0.35)'],
  ];
  for (const [lx, ly, lr, col] of leaves) {
    const lg = ctx.createRadialGradient(lx, ly, 6, lx, ly, lr);
    lg.addColorStop(0, col);
    lg.addColorStop(1, 'rgba(150, 160, 95, 0)');
    ctx.fillStyle = lg;
    ctx.beginPath();
    ctx.arc(lx, ly, lr, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Silky additive volumetric sunbeam texture (with gentle multi-pane ray modulation).
 */
export function createSunbeamTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 512);
  ctx.clearRect(0, 0, 256, 512);

  // Longitudinal fade from window origin (top) down into the shop (bottom)
  const vGrad = ctx.createLinearGradient(0, 0, 0, 512);
  vGrad.addColorStop(0.0, 'rgba(255, 232, 168, 0.0)');
  vGrad.addColorStop(0.08, 'rgba(255, 228, 152, 0.72)');
  vGrad.addColorStop(0.42, 'rgba(255, 212, 126, 0.44)');
  vGrad.addColorStop(0.78, 'rgba(255, 198, 108, 0.16)');
  vGrad.addColorStop(1.0, 'rgba(255, 190, 96, 0.0)');
  ctx.fillStyle = vGrad;
  ctx.fillRect(0, 0, 256, 512);

  // Feather left/right edges and carve clear mullion shadow streaks
  ctx.globalCompositeOperation = 'destination-in';
  const hMask = ctx.createLinearGradient(0, 0, 256, 0);
  hMask.addColorStop(0.0, 'rgba(255,255,255,0)');
  hMask.addColorStop(0.14, 'rgba(255,255,255,0.92)');
  hMask.addColorStop(0.44, 'rgba(255,255,255,0.98)');
  hMask.addColorStop(0.50, 'rgba(255,255,255,0.18)'); // crisp center mullion shadow
  hMask.addColorStop(0.56, 'rgba(255,255,255,0.98)');
  hMask.addColorStop(0.86, 'rgba(255,255,255,0.90)');
  hMask.addColorStop(1.0, 'rgba(255,255,255,0)');
  ctx.fillStyle = hMask;
  ctx.fillRect(0, 0, 256, 512);
  ctx.globalCompositeOperation = 'source-over';

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Soft slanted golden window-pane gobo projection cast onto the plaster wall & counter.
 */
export function createWindowGoboTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(512, 512);
  ctx.clearRect(0, 0, 512, 512);

  ctx.save();
  ctx.filter = 'blur(9px)';

  // 2x3 sunlit golden window panes with natural diagonal afternoon skew
  ctx.transform(1, -0.24, -0.28, 1, 90, 62);

  const paneW = 148;
  const paneH = 104;
  const gap = 26;
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 2; col++) {
      const px = 42 + col * (paneW + gap);
      const py = 46 + row * (paneH + gap);
      const alpha = 0.82 - row * 0.1 - (1 - col) * 0.08;
      const g = ctx.createLinearGradient(px, py, px + paneW, py + paneH);
      g.addColorStop(0, `rgba(255, 232, 165, ${alpha})`);
      g.addColorStop(1, `rgba(255, 204, 118, ${alpha * 0.78})`);
      ctx.fillStyle = g;
      ctx.fillRect(px, py, paneW, paneH);
    }
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Soft paper drop shadow placed behind each wall poster for crisp physical wall depth.
 */
export function createPosterShadowTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(128, 128);
  ctx.clearRect(0, 0, 128, 128);
  ctx.save();
  ctx.filter = 'blur(8px)';
  ctx.fillStyle = 'rgba(34, 24, 15, 0.34)';
  ctx.fillRect(14, 14, 100, 100);
  ctx.restore();
  return new THREE.CanvasTexture(c);
}

/**
 * Exposed architectural raw concrete beam texture (matches top beam in shop reference).
 */
export function createConcreteBeamTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(512, 256);
  const bg = ctx.createLinearGradient(0, 0, 0, 256);
  bg.addColorStop(0, '#8d857a');
  bg.addColorStop(0.7, '#7c746a');
  bg.addColorStop(1, '#615a52');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 512, 256);

  // Subtle horizontal board-formwork lines
  ctx.strokeStyle = 'rgba(42, 38, 34, 0.14)';
  ctx.lineWidth = 1.5;
  for (let y = 32; y < 256; y += 32) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(512, y);
    ctx.stroke();
  }

  // Formwork panel seams
  ctx.strokeStyle = 'rgba(38, 34, 30, 0.42)';
  ctx.lineWidth = 3;
  for (const x of [128, 256, 384]) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 256);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(0, 128);
  ctx.lineTo(512, 128);
  ctx.stroke();

  // Architectural tie-rod cone holes
  for (const x of [64, 192, 320, 448]) {
    for (const y of [68, 188]) {
      ctx.fillStyle = 'rgba(34, 30, 26, 0.46)';
      ctx.beginPath();
      ctx.arc(x, y, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(225, 218, 206, 0.22)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }

  // Raw concrete pitting & tonal mottling
  for (let i = 0; i < 6200; i++) {
    const x = (i * 83) % 512;
    const y = (i * 139 + Math.floor(i / 9) * 5) % 256;
    ctx.fillStyle =
      i % 3 === 0 ? 'rgba(32,29,26,0.14)' : 'rgba(225,218,208,0.09)';
    ctx.fillRect(x, y, 2 + (i % 3), 2);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 1);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Warm blonde/honey oak & walnut wood-grain textures for shelves, counter, and torched boxes.
 */
export function createWoodTexture(
  tone: 'oak' | 'walnut' | 'dark' | 'counter' | 'torched' = 'oak'
): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(512, 256);
  const palettes = {
    oak: ['#b88a54', '#976c3a', '#cfa46f'],
    walnut: ['#61412a', '#462c1a', '#7a5438'],
    dark: ['#352419', '#241810', '#483223'],
    counter: ['#a67948', '#865e33', '#bf925e'],
    torched: ['#6e4324', '#261409', '#b87f47'],
  };
  const [base, dark, light] = palettes[tone];

  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 512, 256);

  if (tone === 'torched') {
    // Rich flamed/torched grain inspired by the vintage wooden cassette box image
    for (let i = 0; i < 52; i++) {
      const y0 = (i / 52) * 256;
      ctx.strokeStyle = i % 3 === 0 ? dark : i % 3 === 1 ? light : '#4a2912';
      ctx.globalAlpha = i % 3 === 0 ? 0.55 : 0.34;
      ctx.lineWidth = i % 4 === 0 ? 5.5 : 2.8;
      ctx.beginPath();
      ctx.moveTo(0, y0);
      for (let x = 0; x <= 512; x += 24) {
        const dy =
          Math.sin(x * 0.014 + i * 0.45) * 14 +
          Math.cos(x * 0.032 - i * 0.7) * 5;
        ctx.lineTo(x, y0 + dy);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  } else {
    for (let y = 0; y < 256; y += 2) {
      const wave = Math.sin(y * 0.08) * 0.5 + 0.5;
      ctx.fillStyle = wave > 0.5 ? light : dark;
      ctx.globalAlpha = 0.09 + ((y * 17) % 10) * 0.012;
      ctx.fillRect(0, y, 512, 2);
    }
    ctx.globalAlpha = 0.22;
    ctx.lineWidth = 1.6;
    for (let i = 0; i < 34; i++) {
      const y0 = (i / 34) * 256;
      ctx.strokeStyle = i % 3 === 0 ? light : dark;
      ctx.beginPath();
      ctx.moveTo(0, y0);
      for (let x = 0; x <= 512; x += 32) {
        const dy = Math.sin(x * 0.015 + i * 0.9) * 5 + Math.cos(x * 0.04 - i) * 2;
        ctx.lineTo(x, y0 + dy);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(tone === 'torched' ? 1 : 2, 1);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Grayscale wood-grain bump map so raking window sunlight glides realistically across wood grain.
 */
export function createWoodBumpTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(512, 256);
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, 512, 256);

  for (let i = 0; i < 48; i++) {
    const y0 = (i / 48) * 256;
    ctx.strokeStyle = i % 2 === 0 ? 'rgba(210,210,210,0.28)' : 'rgba(40,40,40,0.32)';
    ctx.lineWidth = i % 3 === 0 ? 3.2 : 1.5;
    ctx.beginPath();
    ctx.moveTo(0, y0);
    for (let x = 0; x <= 512; x += 24) {
      const dy = Math.sin(x * 0.016 + i * 0.6) * 7 + Math.cos(x * 0.042 - i) * 2.5;
      ctx.lineTo(x, y0 + dy);
    }
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 1);
  return tex;
}

/**
 * Placeholder indie record-shop wall poster texture (replaced automatically
 * when the user drops poster-01.jpg .. poster-12.jpg into public/posters/).
 */
export function createPosterPlaceholderTexture(
  slotNumber: number,
  accentHex: string,
  bgHex: string,
  titleHint: string
): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(400, 520);

  // Paper border
  ctx.fillStyle = '#f5f0e4';
  ctx.fillRect(0, 0, 400, 520);

  // Inner print field
  ctx.fillStyle = bgHex;
  ctx.fillRect(18, 18, 364, 484);

  // Minimalist indie gig-poster geometric graphic
  ctx.save();
  ctx.translate(200, 238);
  ctx.strokeStyle = accentHex;
  ctx.fillStyle = accentHex;
  const motif = slotNumber % 4;
  if (motif === 0) {
    ctx.beginPath();
    ctx.arc(0, 0, 108, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = bgHex;
    ctx.beginPath();
    ctx.arc(0, 0, 52, 0, Math.PI * 2);
    ctx.fill();
  } else if (motif === 1) {
    ctx.lineWidth = 6;
    for (let r = 24; r <= 120; r += 24) {
      ctx.strokeRect(-r, -r * 1.15, r * 2, r * 2.3);
    }
  } else if (motif === 2) {
    ctx.lineWidth = 5;
    for (let i = -5; i <= 5; i++) {
      ctx.beginPath();
      ctx.moveTo(-125, i * 22);
      ctx.quadraticCurveTo(0, i * 22 + Math.sin(i) * 34, 125, i * 22);
      ctx.stroke();
    }
  } else {
    ctx.beginPath();
    ctx.moveTo(0, -118);
    ctx.lineTo(112, 92);
    ctx.lineTo(-112, 92);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // Bottom typography
  ctx.fillStyle = '#f5f0e4';
  ctx.font = '700 30px "Space Grotesk", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(titleHint, 200, 434);

  ctx.fillStyle = 'rgba(245, 240, 228, 0.72)';
  ctx.font = '500 15px "IBM Plex Mono", monospace';
  const num = String(slotNumber).padStart(2, '0');
  ctx.fillText(`POSTER SLOT ${num} · /posters/poster-${num}.jpg`, 200, 466, 340);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Hanging wooden boutique sign: "VIENNA" in Cormorant Garamond gold lettering.
 */
export function createShopSignTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(1024, 240);

  const grad = ctx.createLinearGradient(0, 0, 0, 240);
  grad.addColorStop(0, '#2a1c13');
  grad.addColorStop(0.5, '#1d130d');
  grad.addColorStop(1, '#140d09');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 240);

  ctx.strokeStyle = '#d4a154';
  ctx.lineWidth = 4;
  ctx.strokeRect(18, 18, 988, 204);
  ctx.strokeStyle = 'rgba(212, 161, 84, 0.45)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(28, 28, 968, 184);

  ctx.fillStyle = '#f2d399';
  ctx.font = '700 116px "Cormorant Garamond", Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('V I E N N A', 512, 106);

  ctx.fillStyle = '#c89a55';
  ctx.font = '500 22px "IBM Plex Mono", monospace';
  ctx.fillText('CASSETTE RECORDS  ·  HI-FI LISTENING ROOM', 512, 178);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export function createSpeakerGrilleTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#18181a';
  ctx.fillRect(0, 0, 256, 256);

  for (let y = 10; y < 256; y += 16) {
    for (let x = 10; x < 256; x += 16) {
      ctx.fillStyle = '#070708';
      ctx.beginPath();
      ctx.arc(x, y, 4.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.06)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createButtonIconTexture(
  kind: 'rew' | 'play' | 'pause' | 'fwd' | 'eject'
): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(128, 128);
  const isPrimary = kind === 'play' || kind === 'pause';

  ctx.fillStyle = isPrimary ? '#d99e4b' : '#2c2926';
  ctx.fillRect(0, 0, 128, 128);

  const bevel = ctx.createLinearGradient(0, 0, 0, 128);
  bevel.addColorStop(0, 'rgba(255,255,255,0.16)');
  bevel.addColorStop(0.5, 'rgba(255,255,255,0)');
  bevel.addColorStop(1, 'rgba(0,0,0,0.28)');
  ctx.fillStyle = bevel;
  ctx.fillRect(0, 0, 128, 128);

  ctx.fillStyle = isPrimary ? '#16110b' : '#eee6d8';
  ctx.beginPath();

  if (kind === 'play') {
    ctx.moveTo(46, 32);
    ctx.lineTo(94, 64);
    ctx.lineTo(46, 96);
    ctx.closePath();
    ctx.fill();
  } else if (kind === 'pause') {
    ctx.fillRect(40, 34, 16, 60);
    ctx.fillRect(72, 34, 16, 60);
  } else if (kind === 'rew') {
    ctx.moveTo(64, 38);
    ctx.lineTo(28, 64);
    ctx.lineTo(64, 90);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(98, 38);
    ctx.lineTo(62, 64);
    ctx.lineTo(98, 90);
    ctx.closePath();
    ctx.fill();
  } else if (kind === 'fwd') {
    ctx.moveTo(30, 38);
    ctx.lineTo(66, 64);
    ctx.lineTo(30, 90);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(64, 38);
    ctx.lineTo(100, 64);
    ctx.lineTo(64, 90);
    ctx.closePath();
    ctx.fill();
  } else if (kind === 'eject') {
    ctx.moveTo(64, 32);
    ctx.lineTo(96, 68);
    ctx.lineTo(32, 68);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(32, 80, 64, 14);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createShelfTagTexture(text: string): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(512, 96);
  ctx.fillStyle = '#f2e8d4';
  ctx.fillRect(0, 0, 512, 96);

  ctx.strokeStyle = 'rgba(40, 28, 16, 0.25)';
  ctx.lineWidth = 4;
  ctx.strokeRect(4, 4, 504, 88);

  ctx.strokeStyle = 'rgba(180, 120, 75, 0.28)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(20, 72);
  ctx.lineTo(492, 72);
  ctx.stroke();

  ctx.fillStyle = '#241c17';
  ctx.font = '700 44px "Caveat", cursive';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 256, 48, 460);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Handwritten paper name tag pinned to the front of a 3D Playlist Box.
 */
export function drawBoxNameTagCanvas(
  canvas: HTMLCanvasElement,
  name: string,
  tapeCount: number,
  isNewPlaceholder = false
): void {
  const W = 512;
  const H = 176;
  if (canvas.width !== W || canvas.height !== H) {
    canvas.width = W;
    canvas.height = H;
  }
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = isNewPlaceholder ? '#f6ecd4' : '#f4ebd7';
  ctx.fillRect(0, 0, W, H);

  // Subtle brass frame border & tape strips
  ctx.strokeStyle = isNewPlaceholder ? '#c87f2b' : 'rgba(60, 38, 22, 0.35)';
  ctx.lineWidth = isNewPlaceholder ? 5 : 3;
  ctx.strokeRect(6, 6, W - 12, H - 12);

  // Notebook line
  ctx.strokeStyle = 'rgba(70, 95, 130, 0.22)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(26, 118);
  ctx.lineTo(W - 26, 118);
  ctx.stroke();

  // Handwritten box name in Caveat
  ctx.fillStyle = isNewPlaceholder ? '#9c5812' : '#1b1410';
  ctx.font = '700 72px "Caveat", cursive';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(name || 'Untitled Box', W * 0.5, 74, W - 52);

  // Small count subline
  ctx.fillStyle = 'rgba(40, 28, 18, 0.68)';
  ctx.font = '600 22px "IBM Plex Mono", monospace';
  ctx.fillText(
    isNewPlaceholder
      ? 'CLICK TO PLACE A NEW BOX'
      : `PLAYLIST · ${tapeCount}/10 ${tapeCount === 1 ? 'TAPE' : 'TAPES'}`,
    W * 0.5,
    144
  );
}
