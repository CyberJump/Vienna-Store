import type {
  AudioAnalysisFrame,
  CrtShaderMode,
  GlyphSetId,
  LyricLine,
  ThemeDef,
  VisualSettings,
} from '../types';
import { PALETTE, type AsciiGrid } from './ascii';
import { BARS } from './audio';
import { getActiveLyric } from './lrc';

const BLOCK_PALETTE = ' .·░▒▓▄▀▪▫■◧◨◩▉█';
const MATRIX_PALETTE = ' .·:ｦｧｨｩｪｫｱｲｳｴｵｶ';

const SHADER_MODE_INDEX: Record<CrtShaderMode, number> = {
  classic: 0,
  vhs: 1,
  pvm: 2,
  glitch: 3,
  gameboy: 4,
  thermal: 5,
};

export const THEMES: ThemeDef[] = [
  { id: 'mono', name: 'Mono', low: [215, 215, 225], high: [255, 255, 255], accent: [255, 200, 90] },
  { id: 'sunset', name: 'Sunset', low: [150, 70, 230], high: [255, 165, 90], accent: [255, 240, 170] },
  { id: 'ocean', name: 'Ocean', low: [40, 90, 220], high: [90, 240, 220], accent: [230, 255, 255] },
  { id: 'neon', name: 'Neon', low: [255, 40, 170], high: [40, 230, 255], accent: [240, 255, 90] },
  { id: 'ember', name: 'Ember', low: [170, 30, 20], high: [255, 180, 40], accent: [255, 250, 220] },
];

const CYCLE_SECONDS = 12.0;
const MAX_RIPPLES = 8;

interface Ripple {
  x: number; // 0..1 normalized
  y: number; // 0..1 normalized
  age: number;
  power: number;
}

interface Spark {
  x: number; // 0..1
  y: number; // 0..1
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
}

const VERT_SRC = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const FRAG_SRC = `
precision highp float;

varying vec2 v_uv;

uniform sampler2D u_artTex;
uniform sampler2D u_atlasTex;
uniform sampler2D u_barsTex;
uniform sampler2D u_lyricTex;
uniform sampler2D u_videoTex;

uniform vec2 u_gridSize;      // art/video cols, rows
uniform vec2 u_lyricGridSize; // dedicated high-res ASCII grid for crisp banner lyrics
uniform float u_lyricsOn;     // 0 or 1
uniform float u_isVideo;      // 0 = static ASCII poster, 1 = live video-to-ASCII
uniform float u_videoColor;   // 1 = tint ASCII with video RGB, 0 = Vienna theme
uniform float u_videoFit;     // 0 = fill (center crop), 1 = fit (letterbox)
uniform float u_videoAspect;  // video width / height (e.g. 1.777)
uniform float u_screenAspect; // CRT screen width / height (e.g. 1.45)
uniform float u_time;         // playback seconds
uniform float u_wallTime;     // continuous clock
uniform float u_duration;
uniform vec3 u_bands;         // bass, mid, treble
uniform float u_kick;
uniform float u_energy;
uniform float u_beatAge;
uniform float u_beatStrength;
uniform float u_waveStyle;    // 0..4
uniform float u_intensity;
uniform float u_calm;         // 0 or 1
uniform float u_glow;         // 0 or 1
uniform float u_spectrum;     // 0 or 1
uniform float u_crt;          // 0 or 1
uniform float u_powerOn;      // 0..1 CRT warm-up
uniform float u_hasTape;      // 0 or 1
uniform float u_buffering;    // 1 = classic SMPTE rainbow CRT test bars
uniform float u_shaderMode;   // 0=classic, 1=vhs, 2=pvm, 3=glitch, 4=gameboy, 5=thermal
uniform float u_matrixRain;   // 1 = emerald matrix digital rain shimmer

uniform vec3 u_lowColor;
uniform vec3 u_highColor;
uniform vec3 u_accentColor;

uniform vec4 u_ripples[${MAX_RIPPLES}]; // x, y, age, power
uniform vec3 u_mouse;                   // x, y, active

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float bayer4(vec2 cell) {
  vec2 c = mod(floor(cell), 4.0);
  float idx = c.y * 4.0 + c.x;
  if (idx < 0.5) return 0.0 / 15.0;
  if (idx < 1.5) return 8.0 / 15.0;
  if (idx < 2.5) return 2.0 / 15.0;
  if (idx < 3.5) return 10.0 / 15.0;
  if (idx < 4.5) return 12.0 / 15.0;
  if (idx < 5.5) return 4.0 / 15.0;
  if (idx < 6.5) return 14.0 / 15.0;
  if (idx < 7.5) return 6.0 / 15.0;
  if (idx < 8.5) return 3.0 / 15.0;
  if (idx < 9.5) return 11.0 / 15.0;
  if (idx < 10.5) return 1.0 / 15.0;
  if (idx < 11.5) return 9.0 / 15.0;
  if (idx < 12.5) return 15.0 / 15.0;
  if (idx < 13.5) return 7.0 / 15.0;
  if (idx < 14.5) return 13.0 / 15.0;
  return 5.0 / 15.0;
}

vec2 crtCurve(vec2 uv) {
  if (u_crt < 0.5) return uv;
  vec2 p = uv * 2.0 - 1.0;
  vec2 off = p.yx / 5.4;
  p = p + p * off * off;
  return p * 0.5 + 0.5;
}

float sampleGlyph(float levelIdx, vec2 cellUv) {
  float idx = clamp(floor(levelIdx + 0.5), 0.0, 15.0);
  float u = (idx + clamp(cellUv.x, 0.02, 0.98)) / 16.0;
  float v = clamp(cellUv.y, 0.02, 0.98);
  return texture2D(u_atlasTex, vec2(u, v)).r;
}

vec3 smpteColorBars(vec2 screenUv, float wallTime, float calm) {
  float x = clamp(screenUv.x, 0.0, 0.9999);
  float y = clamp(screenUv.y, 0.0, 0.9999);
  vec3 col = vec3(0.06);

  if (y < 0.68) {
    // Top 7 classic SMPTE broadcast bars: White, Yellow, Cyan, Green, Magenta, Red, Blue
    float idx = floor(x * 7.0);
    if (idx < 0.5) col = vec3(0.80, 0.80, 0.80);
    else if (idx < 1.5) col = vec3(0.82, 0.80, 0.09);
    else if (idx < 2.5) col = vec3(0.09, 0.80, 0.82);
    else if (idx < 3.5) col = vec3(0.09, 0.78, 0.12);
    else if (idx < 4.5) col = vec3(0.80, 0.10, 0.78);
    else if (idx < 5.5) col = vec3(0.82, 0.10, 0.10);
    else col = vec3(0.10, 0.12, 0.82);
  } else if (y < 0.77) {
    // Classic SMPTE reversed castellation strip
    float idx = floor(x * 7.0);
    if (idx < 0.5) col = vec3(0.10, 0.12, 0.82);
    else if (idx < 1.5) col = vec3(0.07, 0.07, 0.08);
    else if (idx < 2.5) col = vec3(0.80, 0.10, 0.78);
    else if (idx < 3.5) col = vec3(0.07, 0.07, 0.08);
    else if (idx < 4.5) col = vec3(0.09, 0.80, 0.82);
    else if (idx < 5.5) col = vec3(0.07, 0.07, 0.08);
    else col = vec3(0.80, 0.80, 0.80);
  } else {
    // Bottom PLUGE calibration blocks
    if (x < 0.18) col = vec3(0.06, 0.16, 0.34);
    else if (x < 0.36) col = vec3(0.92, 0.92, 0.92);
    else if (x < 0.54) col = vec3(0.22, 0.05, 0.42);
    else if (x < 0.74) col = vec3(0.06, 0.06, 0.07);
    else if (x < 0.82) col = vec3(0.03, 0.03, 0.04);
    else if (x < 0.90) col = vec3(0.11, 0.11, 0.12);
    else col = vec3(0.06, 0.06, 0.07);
  }

  // Subtle analog CRT snow & gentle vertical hum roll (minimal in calm mode)
  if (calm < 0.5) {
    float snow = (hash21(floor(screenUv * vec2(220.0, 140.0)) + floor(wallTime * 18.0)) - 0.5) * 0.08;
    float hum = smoothstep(0.12, 0.0, abs(fract(y - wallTime * 0.22) - 0.5)) * 0.08;
    col += vec3(snow + hum);
  }
  return clamp(col, 0.0, 1.0);
}

vec3 renderAscii(vec2 uv) {
  if (u_hasTape < 0.5) {
    // Standby CRT phosphor noise & subtle scan
    float n = hash21(floor(uv * vec2(120.0, 64.0)) + floor(u_wallTime * 12.0));
    float bar = smoothstep(0.18, 0.0, abs(fract(uv.y - u_wallTime * 0.14) - 0.5));
    return vec3(0.05, 0.06, 0.07) + vec3(0.04, 0.05, 0.06) * n + vec3(0.03, 0.045, 0.05) * bar;
  }

  if (u_buffering > 0.5) {
    return smpteColorBars(vec2(uv.x, 1.0 - uv.y), u_wallTime, u_calm);
  }

  float bass = u_bands.x;
  float mid = u_bands.y;
  float treble = u_bands.z;
  float beatMotion = 0.15;
  float motion = u_intensity * mix(1.0, 0.3, u_calm);

  // Flip Y so row 0 is at top of screen
  vec2 screenUv = vec2(uv.x, 1.0 - uv.y);
  vec2 center = vec2(0.5, 0.55);
  vec2 d = screenUv - center;

  // Bass breathing zoom + mid sideways sine flow
  float zoom = 1.0 + (0.035 * bass + 0.045 * u_kick) * motion * beatMotion;
  vec2 sampleUv = center + d / zoom;
  sampleUv.x += sin(screenUv.y * 18.0 + u_time * 4.0) * (mid * mid) * 0.011 * motion * beatMotion;

  float ringLight = 0.0;

  // Shockwave ripples
  for (int i = 0; i < ${MAX_RIPPLES}; i++) {
    vec4 r = u_ripples[i];
    if (r.w > 0.001 && r.z < 1.4) {
      vec2 o = screenUv - r.xy;
      float dist = length(o) + 0.001;
      float front = exp(-pow((dist - r.z * 0.85) / 0.038, 2.0));
      front *= r.w * (1.0 - r.z / 1.4);
      sampleUv -= (o / dist) * front * 0.024 * motion;
      ringLight += front;
    }
  }

  // Pointer parts the characters
  if (u_mouse.z > 0.5) {
    vec2 o = screenUv - u_mouse.xy;
    float dist = length(o) + 0.001;
    float push = exp(-pow(dist / 0.068, 2.0)) * (0.028 + 0.032 * bass);
    sampleUv -= (o / dist) * push;
    ringLight += exp(-pow(dist / 0.08, 2.0)) * 0.35;
  }

  vec2 clampedUv = clamp(sampleUv, 0.001, 0.999);
  vec2 cellCoord = floor(clampedUv * u_gridSize);
  vec2 cellUv = fract(screenUv * u_gridSize);

  float level = 0.0;
  vec3 videoRgb = vec3(1.0);
  bool inVideoFrame = true;

  if (u_isVideo > 0.5) {
    vec2 cellCenter = (cellCoord + 0.5) / u_gridSize;
    vec2 vidUv = cellCenter;
    float relAsp = max(0.25, u_videoAspect / max(0.25, u_screenAspect));

    if (u_videoFit > 0.5) {
      // FIT: letterbox / pillarbox preserving true video aspect on the wide CRT
      if (relAsp > 1.0) {
        vidUv.y = (cellCenter.y - 0.5) * relAsp + 0.5;
      } else {
        vidUv.x = (cellCenter.x - 0.5) / relAsp + 0.5;
      }
      if (vidUv.x < 0.0 || vidUv.x > 1.0 || vidUv.y < 0.0 || vidUv.y > 1.0) {
        inVideoFrame = false;
      }
    } else {
      // FILL: center-crop preserving true video aspect across the whole wide CRT
      if (relAsp > 1.0) {
        vidUv.x = (cellCenter.x - 0.5) / relAsp + 0.5;
      } else {
        vidUv.y = (cellCenter.y - 0.5) * relAsp + 0.5;
      }
    }

    if (inVideoFrame) {
      vec3 c0 = texture2D(u_videoTex, clamp(vidUv, 0.002, 0.998)).rgb;
      float lum0 = dot(c0, vec3(0.2126, 0.7152, 0.0722));
      // Subtle edge boost so silhouettes and faces pop in ASCII
      vec2 stepUv = 1.0 / u_gridSize;
      float lumR = dot(texture2D(u_videoTex, clamp(vidUv + vec2(stepUv.x, 0.0), 0.002, 0.998)).rgb, vec3(0.2126, 0.7152, 0.0722));
      float lumD = dot(texture2D(u_videoTex, clamp(vidUv + vec2(0.0, stepUv.y), 0.002, 0.998)).rgb, vec3(0.2126, 0.7152, 0.0722));
      float edge = clamp((abs(lum0 - lumR) + abs(lum0 - lumD)) * 0.9, 0.0, 0.35);
      float shaped = pow(clamp(lum0 * 1.18 + edge * 0.45, 0.0, 1.0), 0.92);
      level = shaped < 0.045 ? 0.0 : floor(clamp(shaped * 15.0, 1.0, 15.0) + 0.5);
      // Lift dark video colors so CRT phosphor glyphs stay vivid
      float maxC = max(max(c0.r, c0.g), max(c0.b, 0.001));
      vec3 normRgb = c0 / maxC;
      videoRgb = mix(vec3(0.95), normRgb, 0.78) * mix(0.62, 1.15, shaped);
    }
  } else {
    float rawLevel = texture2D(u_artTex, (cellCoord + 0.5) / u_gridSize).r * 15.0;
    level = floor(rawLevel + 0.5);
  }

  // Beat wave pattern (Bayer-dithered ASCII wave styles)
  if (u_beatAge >= 0.0 && u_beatAge <= 1.0 && level > 0.5) {
    float power = min(2.0, u_intensity * 0.8 * beatMotion * u_beatStrength * exp(-u_beatAge * 3.2)) * mix(1.0, 0.35, u_calm);
    float freq = 0.105 + 0.065 * u_energy + 0.025 * sin(u_time * 0.13);
    float tilt = 0.01 + 0.03 * sin(u_time * 0.17);
    float wave = 0.0;
    if (u_waveStyle < 0.5) {
      wave = 0.78 * sin(cellCoord.y * freq + cellCoord.x * tilt - u_beatAge * (14.0 + 7.0 * u_energy))
           + 0.22 * sin(cellCoord.y * 0.055 - cellCoord.x * (0.027 + u_energy * 0.012) + u_time * 3.1);
    } else if (u_waveStyle < 1.5) {
      wave = sin(cellCoord.y * (0.13 + u_energy * 0.05) + cellCoord.x * 0.04 - u_beatAge * 19.0)
           * cos(cellCoord.x * 0.085 - cellCoord.y * 0.045 + u_time * 2.1);
    } else if (u_waveStyle < 2.5) {
      vec2 v = cellCoord - u_gridSize * vec2(0.5, 0.55);
      wave = sin(length(v) * (0.11 + u_energy * 0.04) + atan(v.y, v.x) * 3.0 - u_beatAge * 18.0);
    } else if (u_waveStyle < 3.5) {
      wave = sin(cellCoord.x * (0.16 + u_energy * 0.08) + cellCoord.y * 0.027 + u_time * 1.2 - u_beatAge * 23.0)
           * (0.65 + 0.35 * cos(cellCoord.y * 0.19));
    } else {
      wave = 0.53 * sin(cellCoord.y * 0.31 + cellCoord.x * 0.23 + u_time * 2.6)
           + 0.47 * sin(cellCoord.y * 0.17 - cellCoord.x * 0.29 - u_beatAge * 20.0);
    }
    float thresh = 0.12 + 0.65 * bayer4(cellCoord);
    float chg = power * wave;
    float delta = chg > thresh ? 1.0 : (chg < -thresh ? -1.0 : 0.0);
    level = clamp(level + delta, 0.0, 15.0);
  }

  // Gentle build-in reveal during first 4 seconds (for static ASCII posters)
  if (u_isVideo < 0.5 && u_duration > 10.0 && u_time < 4.5) {
    float b = smoothstep(0.0, 4.5, u_time);
    float distCenter = length(screenUv - vec2(0.5, 0.56));
    float reveal = clamp((b * b * b - 0.08 * distCenter) * 1.15, 0.0, 1.0);
    float rnd = hash21(cellCoord);
    level = floor(level * reveal + rnd * 0.65);
  }

  if (level > 0.5) {
    level = clamp(level + floor(ringLight * 4.0 + 0.5), 1.0, 15.0);
  }

  // Radial theme gradient OR live Video Colour tint
  float fxAmt = clamp(u_intensity, 0.0, 1.0);
  vec3 colour;
  if (u_isVideo > 0.5 && u_videoColor > 0.5) {
    float beatBright = mix(1.0, 0.78 + 0.22 * bass + 0.10 * mix(u_kick, 0.0, u_calm), fxAmt);
    colour = videoRgb * beatBright;
    colour = mix(colour, u_accentColor, clamp(ringLight, 0.0, 1.0));
  } else {
    float mixVal = 0.5 + 0.5 * sin(length(d) * 16.0 - u_time * 1.3);
    colour = mix(u_lowColor, u_highColor, mixVal);
    float beatBright = mix(1.0, 0.68 + 0.24 * bass + 0.10 * mix(u_kick, 0.0, u_calm), fxAmt);
    colour *= beatBright;
    colour = mix(colour, u_accentColor, clamp(ringLight, 0.0, 1.0));
  }

  // Treble glints on bright cells
  if (treble > 0.25 && u_calm < 0.5 && level > 7.5) {
    float gRnd = hash21(cellCoord + floor(u_wallTime * 30.0));
    if (gRnd < 0.025 * treble * u_intensity) {
      level = 15.0;
      colour = u_accentColor;
    }
  }

  // Mirrored bottom spectrum equalizer in empty cells
  if (u_spectrum > 0.5 && level < 0.5) {
    float colIdx = floor(screenUv.x * u_gridSize.x);
    if (mod(colIdx, 3.0) > 0.5) {
      float halfDist = abs(screenUv.x - 0.5) * 2.0;
      float barVal = texture2D(u_barsTex, vec2(clamp(halfDist, 0.0, 0.99), 0.5)).r;
      float tall = barVal * 0.17;
      float up = 1.0 - screenUv.y;
      if (up < tall && tall > 0.005) {
        float ratio = clamp(up / tall, 0.0, 1.0);
        level = floor(5.0 + 8.0 * ratio);
        colour = mix(u_lowColor, u_accentColor, ratio);
      }
    }
  }

  // ASCII-banner lyrics applied AFTER distortion on a dedicated high-res ASCII grid
  // so lyrics are always razor-sharp regardless of video/poster grid resolution.
  float mask;
  if (u_lyricsOn > 0.5) {
    vec2 lyricCell = floor(screenUv * u_lyricGridSize);
    vec4 lyr = texture2D(u_lyricTex, (lyricCell + 0.5) / u_lyricGridSize);
    if (lyr.g > 0.5) {
      level = floor(lyr.r * 15.0 + 0.5);
      colour = lyr.b > 0.5
        ? vec3(1.0, 0.757, 0.251)
        : vec3(0.985, 0.985, 0.985);
      vec2 lyricCellUv = fract(screenUv * u_lyricGridSize);
      mask = sampleGlyph(level, lyricCellUv);
    } else {
      mask = sampleGlyph(level, cellUv);
    }
  } else {
    mask = sampleGlyph(level, cellUv);
  }

  vec3 col = colour * mask;

  // Emerald digital rain pulse when Matrix glyph atlas is active (except in GameBoy/Thermal palettes)
  if (u_matrixRain > 0.5 && u_shaderMode < 3.5) {
    float rainCol = hash21(vec2(floor(screenUv.x * u_gridSize.x * 0.5), 7.13));
    float rainHead = fract(u_wallTime * (0.28 + rainCol * 0.45) + rainCol * 9.0);
    float trail = clamp(1.0 - fract(rainHead - screenUv.y) * 3.6, 0.0, 1.0);
    vec3 matrixTint = mix(vec3(0.08, 0.72, 0.32), vec3(0.75, 1.0, 0.82), pow(trail, 3.0));
    col = mix(col, matrixTint * (0.28 + 0.85 * mask + trail * 0.35), 0.72);
  }

  // Soft phosphor halo / glow
  if (u_glow > 0.5 && level > 1.0) {
    float halo = (level / 15.0) * (u_calm > 0.5 ? 0.18 : (0.26 + 0.24 * u_kick));
    col += colour * halo;
  }

  return col;
}

vec3 thermalRamp(float t) {
  vec3 c0 = vec3(0.04, 0.02, 0.16);
  vec3 c1 = vec3(0.48, 0.06, 0.52);
  vec3 c2 = vec3(0.95, 0.24, 0.08);
  vec3 c3 = vec3(1.00, 0.76, 0.12);
  vec3 c4 = vec3(1.00, 0.99, 0.92);
  if (t < 0.25) return mix(c0, c1, t * 4.0);
  if (t < 0.50) return mix(c1, c2, (t - 0.25) * 4.0);
  if (t < 0.78) return mix(c2, c3, (t - 0.50) / 0.28);
  return mix(c3, c4, (t - 0.78) / 0.22);
}

void main() {
  // Power-on CRT collapse/expand animation
  vec2 pUv = v_uv;
  if (u_powerOn < 0.999) {
    float p = clamp(u_powerOn, 0.001, 1.0);
    float yScale = mix(0.015, 1.0, smoothstep(0.2, 1.0, p));
    float xScale = mix(0.15, 1.0, smoothstep(0.0, 0.55, p));
    pUv = (pUv - 0.5) / vec2(xScale, yScale) + 0.5;
  }

  vec2 uv = crtCurve(pUv);
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
    gl_FragColor = vec4(0.015, 0.016, 0.02, 1.0);
    return;
  }

  float mode = u_shaderMode;
  float vhsNoise = 0.0;

  // ── Mode 1: Analog VHS Tracking Wobble & Head-Switching Noise ──
  if (mode > 0.5 && mode < 1.5 && u_calm < 0.5) {
    float wave = sin(uv.y * 28.0 + u_wallTime * 6.5) * 0.0028 * (0.6 + u_kick * 1.4);
    float tearBand = smoothstep(0.92, 1.0, sin(uv.y * 4.2 - u_wallTime * 1.6));
    float tear = tearBand * (hash21(vec2(floor(uv.y * 120.0), floor(u_wallTime * 24.0))) - 0.5) * 0.024;
    // Classic bottom VHS head-switching jitter band
    float headSwitch = smoothstep(0.93, 1.0, uv.y) * sin(uv.y * 180.0 + u_wallTime * 42.0) * 0.018;
    uv.x = clamp(uv.x + wave + tear + headSwitch, 0.001, 0.999);
    vhsNoise = (hash21(vec2(floor(uv.x * 320.0), floor(uv.y * 180.0) + floor(u_wallTime * 30.0))) - 0.5) * 0.14;
  }

  // ── Mode 3: Beat-Reactive Digital Glitch Slicing ──
  float glitchBurst = 0.0;
  if (mode > 2.5 && mode < 3.5 && u_calm < 0.5) {
    float sliceY = floor(uv.y * 26.0);
    float sliceRnd = hash21(vec2(sliceY, floor(u_wallTime * 14.0)));
    float beatPulse = exp(-u_beatAge * 7.0) * (0.6 + u_beatStrength * 0.8) + 0.18;
    if (sliceRnd > (0.93 - beatPulse * 0.18)) {
      float offset = (hash21(vec2(sliceY + 13.0, floor(u_wallTime * 18.0))) - 0.5) * 0.065 * beatPulse;
      uv.x = fract(uv.x + offset);
      glitchBurst = beatPulse;
    }
  }

  vec3 col;
  // Chromatic aberration (enhanced in VHS, PVM, and Glitch modes)
  float baseShift = (u_calm < 0.5 && u_crt > 0.5 && u_intensity > 0.01)
    ? max(0.0, u_kick - 0.42) * 0.0045 * min(1.0, u_intensity)
    : 0.0;
  if (mode > 0.5 && mode < 1.5) baseShift += 0.0042; // VHS YIQ chroma bleed
  if (mode > 2.5 && mode < 3.5) baseShift += 0.0035 + glitchBurst * 0.011; // Glitch RGB split

  if (baseShift > 0.0004) {
    col.r = renderAscii(uv + vec2(baseShift, 0.0)).r;
    col.g = renderAscii(uv).g;
    col.b = renderAscii(uv - vec2(baseShift, 0.0)).b;
  } else {
    col = renderAscii(uv);
  }

  // Apply VHS static snow & warm tape tint
  if (mode > 0.5 && mode < 1.5) {
    col += vec3(vhsNoise);
    col *= vec3(1.04, 0.98, 0.94);
  }

  // ── Mode 2: Sony PVM / Trinitron RGB Aperture-Grille Shadow Mask ──
  if (mode > 1.5 && mode < 2.5) {
    float sub = mod(floor(gl_FragCoord.x), 3.0);
    vec3 triad = sub < 0.5
      ? vec3(1.18, 0.86, 0.86)
      : (sub < 1.5 ? vec3(0.86, 1.18, 0.86) : vec3(0.86, 0.86, 1.18));
    col *= triad;
    float pvmScan = 0.82 + 0.18 * sin(uv.y * 620.0);
    col *= pvmScan;
    // Subtle curved CRT glass specular sheen at upper-left
    float glint = exp(-length((uv - vec2(0.24, 0.20)) * vec2(2.2, 3.4)) * 3.8);
    col += vec3(0.14, 0.16, 0.18) * glint;
  }

  // ── Mode 4: Classic 4-Shade DMG GameBoy Dot-Matrix LCD ──
  if (mode > 3.5 && mode < 4.5) {
    float lum = dot(col, vec3(0.299, 0.587, 0.114));
    float dither = (bayer4(gl_FragCoord.xy * 0.5) - 0.5) * 0.18;
    float q = clamp(floor((lum + dither) * 4.0) / 3.0, 0.0, 1.0);
    vec3 gb0 = vec3(0.059, 0.220, 0.059);
    vec3 gb1 = vec3(0.188, 0.384, 0.188);
    vec3 gb2 = vec3(0.545, 0.675, 0.059);
    vec3 gb3 = vec3(0.610, 0.737, 0.059);
    col = q < 0.34 ? mix(gb0, gb1, q * 3.0) : (q < 0.67 ? mix(gb1, gb2, (q - 0.34) * 3.0) : mix(gb2, gb3, (q - 0.67) * 3.0));
    // Crisp dot-matrix pixel grid lines
    float gx = step(0.12, fract(gl_FragCoord.x * 0.25));
    float gy = step(0.12, fract(gl_FragCoord.y * 0.25));
    col *= mix(0.82, 1.0, gx * gy);
  }

  // ── Mode 5: Infrared Thermal Heat-Map ──
  if (mode > 4.5) {
    float lum = clamp(dot(col, vec3(0.299, 0.587, 0.114)) * 1.25 + u_kick * 0.12, 0.0, 1.0);
    col = thermalRamp(lum);
  }

  // CRT scanlines & vignette
  if (u_crt > 0.5 && (mode < 3.5 || mode > 4.5)) {
    float scan = 0.90 + 0.10 * sin(uv.y * 540.0);
    col *= scan;
    vec2 vigUv = uv * (1.0 - uv.yx);
    float vig = pow(clamp(vigUv.x * vigUv.y * 16.0, 0.0, 1.0), 0.18);
    col *= mix(0.62, 1.0, vig);
  }

  // Power-on bright horizontal phosphor flash line
  if (u_powerOn > 0.01 && u_powerOn < 0.7) {
    float flash = exp(-pow((v_uv.y - 0.5) / 0.018, 2.0)) * (1.0 - u_powerOn / 0.7);
    col += vec3(0.85, 0.92, 1.0) * flash * 0.65;
  }

  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

export class CrtAsciiRenderer {
  private glCanvas: HTMLCanvasElement;
  private overlayCanvas: HTMLCanvasElement;
  private overlayCtx: CanvasRenderingContext2D;
  private gl: WebGLRenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private uniforms: Record<string, WebGLUniformLocation | null> = {};

  private artTex: WebGLTexture | null = null;
  private atlasTextures: Partial<Record<GlyphSetId, WebGLTexture>> = {};
  private currentGlyphSet: GlyphSetId = 'ascii';
  private activeGlowColor: [number, number, number] = [0.95, 0.76, 0.48];
  private barsTex: WebGLTexture | null = null;
  private lyricTex: WebGLTexture | null = null;
  private videoTex: WebGLTexture | null = null;
  private videoEl: HTMLVideoElement | null = null;
  private isVideoMode = false;
  private isBuffering = false;
  private barsBytes = new Uint8Array(BARS);
  private lyricBytes = new Uint8Array(4);
  private cachedLyricKey = '';
  private bannerCache = new Map<string, { w: number; h: number; data: Uint8Array }>();
  private bannerCanvas = document.createElement('canvas');

  private gridCols = 220;
  private gridRows = 102;
  private readonly lyricCols = 360;
  private readonly lyricRows = 148;
  private hasTape = false;

  // FX state
  private ripples: Ripple[] = [];
  private sparks: Spark[] = [];
  private mouse: { x: number; y: number; active: boolean } = { x: 0.5, y: 0.5, active: false };
  private kick = 0;
  private beatAge = 99;
  private beatStrength = 0;
  private beatCount = 0;
  private themePhase = 1.0;
  private powerOn = 1.0;

  // Lyrics & OSD
  private lyrics: LyricLine[] = [];
  private osdText = '';
  private osdTimer = 0;

  constructor(glCanvas: HTMLCanvasElement, overlayCanvas: HTMLCanvasElement) {
    this.glCanvas = glCanvas;
    this.overlayCanvas = overlayCanvas;
    this.overlayCtx = overlayCanvas.getContext('2d')!;
    this.initWebGL();
  }

  private initWebGL(): void {
    const opts: WebGLContextAttributes = {
      alpha: false,
      antialias: false,
      preserveDrawingBuffer: true, // canvas is copied into a 3D texture each frame
      failIfMajorPerformanceCaveat: false,
    };
    const gl =
      this.glCanvas.getContext('webgl', opts) ||
      (this.glCanvas.getContext('experimental-webgl', opts) as WebGLRenderingContext | null);
    if (!gl) return;
    this.gl = gl;

    const vs = this.compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
    const fs = this.compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
    if (!vs || !fs) return;

    const prog = gl.createProgram()!;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.error('WebGL link error:', gl.getProgramInfoLog(prog));
      return;
    }
    this.program = prog;
    gl.useProgram(prog);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      gl.STATIC_DRAW
    );
    const posLoc = gl.getAttribLocation(prog, 'a_pos');
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

    const names = [
      'u_artTex', 'u_atlasTex', 'u_barsTex', 'u_lyricTex', 'u_videoTex',
      'u_gridSize', 'u_lyricGridSize', 'u_lyricsOn', 'u_isVideo', 'u_videoColor', 'u_videoFit', 'u_videoAspect', 'u_screenAspect',
      'u_time', 'u_wallTime', 'u_duration', 'u_bands', 'u_kick',
      'u_energy', 'u_beatAge', 'u_beatStrength', 'u_waveStyle',
      'u_intensity', 'u_calm', 'u_glow', 'u_spectrum', 'u_crt',
      'u_powerOn', 'u_hasTape', 'u_buffering', 'u_shaderMode', 'u_matrixRain',
      'u_lowColor', 'u_highColor', 'u_accentColor', 'u_mouse',
    ];
    for (const n of names) {
      this.uniforms[n] = gl.getUniformLocation(prog, n);
    }
    for (let i = 0; i < MAX_RIPPLES; i++) {
      this.uniforms[`u_ripples[${i}]`] = gl.getUniformLocation(prog, `u_ripples[${i}]`);
    }

    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

    // Pre-bake 3 glyph atlas textures (ASCII, Block mosaic, Matrix katakana)
    this.atlasTextures.ascii = this.createGlyphAtlasTexture(gl, PALETTE);
    this.atlasTextures.blocks = this.createGlyphAtlasTexture(gl, BLOCK_PALETTE);
    this.atlasTextures.matrix = this.createGlyphAtlasTexture(gl, MATRIX_PALETTE);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.atlasTextures.ascii);

    // Create 1D bars texture
    this.barsTex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.barsTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, BARS, 1, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, this.barsBytes);

    // Placeholder art texture
    this.artTex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.artTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, 2, 2, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, new Uint8Array(4));

    // Dedicated high-res ASCII lyric texture (360 x 148 RGBA: R=glyph level, G=box cutout, B=gold)
    this.lyricBytes = new Uint8Array(this.lyricCols * this.lyricRows * 4);
    this.lyricTex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, this.lyricTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      this.lyricCols,
      this.lyricRows,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      this.lyricBytes
    );

    // Live video frame texture (updated every frame in video-to-ASCII mode)
    this.videoTex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, this.videoTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 2, 2, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(16));

    gl.uniform1i(this.uniforms.u_artTex, 0);
    gl.uniform1i(this.uniforms.u_atlasTex, 1);
    gl.uniform1i(this.uniforms.u_barsTex, 2);
    gl.uniform1i(this.uniforms.u_lyricTex, 3);
    gl.uniform1i(this.uniforms.u_videoTex, 4);
  }

  private compileShader(gl: WebGLRenderingContext, type: number, src: string): WebGLShader | null {
    const s = gl.createShader(type);
    if (!s) return null;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      console.error('Shader error:', gl.getShaderInfoLog(s));
      return null;
    }
    return s;
  }

  private createGlyphAtlasTexture(
    gl: WebGLRenderingContext,
    palette: string
  ): WebGLTexture {
    const tileW = 16;
    const tileH = 32;
    const canvas = document.createElement('canvas');
    canvas.width = tileW * palette.length;
    canvas.height = tileH;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#fff';
    ctx.font = '600 23px "IBM Plex Mono", "Consolas", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (let i = 0; i < palette.length; i++) {
      ctx.fillText(palette[i], i * tileW + tileW * 0.5, tileH * 0.52);
    }

    const tex = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, gl.LUMINANCE, gl.UNSIGNED_BYTE, canvas);
    return tex;
  }

  public getActiveGlowColor(): [number, number, number] {
    return this.activeGlowColor;
  }

  public setAsciiGrid(grid: AsciiGrid): void {
    this.isVideoMode = false;
    this.videoEl = null;
    this.gridCols = grid.cols;
    this.gridRows = grid.rows;
    this.hasTape = true;
    this.powerOn = 0.02;
    this.cachedLyricKey = '__dirty__';
    this.resetFx();

    if (!this.gl || !this.artTex) return;
    const scaled = new Uint8Array(grid.levels.length);
    for (let i = 0; i < grid.levels.length; i++) {
      scaled[i] = Math.round((grid.levels[i] / 15) * 255);
    }
    this.gl.activeTexture(this.gl.TEXTURE0);
    this.gl.bindTexture(this.gl.TEXTURE_2D, this.artTex);
    this.gl.texImage2D(
      this.gl.TEXTURE_2D,
      0,
      this.gl.LUMINANCE,
      grid.cols,
      grid.rows,
      0,
      this.gl.LUMINANCE,
      this.gl.UNSIGNED_BYTE,
      scaled
    );
  }

  /**
   * Update the underlying ASCII poster texture (used both for static audio tapes
   * AND for Album Cover mode on YouTube/video tapes) without dropping an active video source.
   */
  public setCoverAsciiGrid(grid: AsciiGrid): void {
    this.gridCols = grid.cols;
    this.gridRows = grid.rows;
    this.hasTape = true;

    if (!this.gl || !this.artTex) return;
    const scaled = new Uint8Array(grid.levels.length);
    for (let i = 0; i < grid.levels.length; i++) {
      scaled[i] = Math.round((grid.levels[i] / 15) * 255);
    }
    this.gl.activeTexture(this.gl.TEXTURE0);
    this.gl.bindTexture(this.gl.TEXTURE_2D, this.artTex);
    this.gl.texImage2D(
      this.gl.TEXTURE_2D,
      0,
      this.gl.LUMINANCE,
      grid.cols,
      grid.rows,
      0,
      this.gl.LUMINANCE,
      this.gl.UNSIGNED_BYTE,
      scaled
    );
  }

  /**
   * Attach an HTMLVideoElement alongside the loaded album-cover ASCII grid so
   * the user can toggle instantaneously between live Video-to-ASCII and Album Cover ASCII.
   */
  public setVideoSource(
    video: HTMLVideoElement,
    cols?: number,
    rows?: number
  ): void {
    this.videoEl = video;
    this.isVideoMode = true;
    this.hasTape = true;
    this.powerOn = 0.02;
    if (cols && rows) {
      this.gridCols = cols;
      this.gridRows = rows;
    }
    this.cachedLyricKey = '__dirty__';
    this.resetFx();
  }

  public setBuffering(buffering: boolean): void {
    this.isBuffering = buffering;
  }

  public clearTape(): void {
    this.hasTape = false;
    this.isVideoMode = false;
    this.isBuffering = false;
    this.videoEl = null;
    this.lyrics = [];
    this.cachedLyricKey = '';
    this.resetFx();
  }

  public setLyrics(lyrics: LyricLine[]): void {
    this.lyrics = lyrics;
    this.cachedLyricKey = '__dirty__';
  }

  public invalidateLyrics(): void {
    this.cachedLyricKey = '__dirty__';
  }

  /**
   * High-clarity ASCII banner rasterizer on the dedicated 360x148 lyric grid:
   * Draws each character with crisp horizontal spacing scaled by lyricScale (0.6..1.8).
   */
  private getAsciiBanner(
    word: string,
    lyricScale = 1.0
  ): { w: number; h: number; data: Uint8Array } {
    const s = Math.max(0.6, Math.min(1.8, lyricScale));
    const fontPx = Math.max(10, Math.round(16 * s));
    const h = Math.max(12, Math.round(18 * s));
    const charStep = Math.max(8, Math.round(12 * s));
    const cacheKey = `${fontPx}:${word}`;
    const existing = this.bannerCache.get(cacheKey);
    if (existing) return existing;

    const chars = [...word];
    const w = Math.max(1, chars.length * charStep + 2);
    this.bannerCanvas.width = w;
    this.bannerCanvas.height = h;

    const ctx = this.bannerCanvas.getContext('2d', { willReadFrequently: true })!;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#fff';
    ctx.font = `700 ${fontPx}px "Consolas", "IBM Plex Mono", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Draw each character slightly wider horizontally to match the 1.7:1 cell aspect ratio
    ctx.save();
    for (let i = 0; i < chars.length; i++) {
      const cx = 1 + i * charStep + charStep * 0.5;
      ctx.save();
      ctx.translate(cx, h * 0.52);
      ctx.scale(1.18, 1.0);
      ctx.fillText(chars[i], 0, 0);
      ctx.restore();
    }
    ctx.restore();

    const img = ctx.getImageData(0, 0, w, h).data;
    const data = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const lum = img[i * 4];
      // Clean thresholds: solid core -> '@'(15), crisp edge -> '+'(8), drop murky halo (< 70)
      data[i] = lum >= 140 ? 15 : lum >= 70 ? 8 : 0;
    }

    const result = { w, h, data };
    if (this.bannerCache.size > 300) this.bannerCache.clear();
    this.bannerCache.set(cacheKey, result);
    return result;
  }

  /**
   * Port of lyrics_in_ascii() onto the dedicated 360x148 high-res ASCII lyric texture.
   */
  private updateLyricTexture(
    playbackTime: number,
    enabled: boolean,
    lyricOffset = 0,
    lyricPosition: 'top' | 'center' | 'bottom' = 'top',
    lyricScale = 1.0
  ): void {
    const gl = this.gl;
    if (!gl || !this.lyricTex || !this.hasTape) return;

    const active =
      enabled && this.lyrics.length > 0
        ? getActiveLyric(this.lyrics, playbackTime, lyricOffset)
        : { lineIndex: -1, line: null, revealedWords: 0, nextLine: null };

    const scaleKey = lyricScale.toFixed(1);
    const key =
      active.line && active.revealedWords > 0
        ? `${active.lineIndex}:${active.revealedWords}:${lyricPosition}:${scaleKey}`
        : '';

    if (key === this.cachedLyricKey) return;
    this.cachedLyricKey = key;

    const cols = this.lyricCols;
    const rows = this.lyricRows;
    this.lyricBytes.fill(0);

    if (key && active.line) {
      const words = active.line.words;
      const normalized = words.map((wd) =>
        wd.word.toLowerCase().replace(/[^a-z]/g, '')
      );
      const goldWords = new Set<number>();
      for (let i = 0; i < normalized.length - 1; i++) {
        if (normalized[i] === 'about' && normalized[i + 1] === 'you') {
          goldWords.add(i);
          goldWords.add(i + 1);
        }
      }

      const banners = words.map((wd) =>
        this.getAsciiBanner(wd.word.replace(/[^\x20-\x7E]/g, '?'), lyricScale)
      );
      const padX = Math.max(2, Math.round(3 * lyricScale));
      const padY = Math.max(1, Math.round(2 * lyricScale));
      const boxHeight = (banners[0]?.h ?? 18) + padY * 2;
      const gap = Math.max(5, Math.round(8 * lyricScale));
      const margin = 14;
      const rowGap = Math.max(2, Math.round(3 * lyricScale));

      const rowsOfWords: number[][] = [[]];
      let rowWidth = 0;
      for (let i = 0; i < banners.length; i++) {
        const boxWidth = banners[i].w + padX * 2;
        const needed = boxWidth + (rowsOfWords[rowsOfWords.length - 1].length ? gap : 0);
        if (
          rowsOfWords[rowsOfWords.length - 1].length &&
          rowWidth + needed > cols - margin
        ) {
          rowsOfWords.push([]);
          rowWidth = 0;
        }
        rowsOfWords[rowsOfWords.length - 1].push(i);
        rowWidth +=
          boxWidth + (rowsOfWords[rowsOfWords.length - 1].length > 1 ? gap : 0);
      }

      const blockHeight =
        rowsOfWords.length * boxHeight +
        Math.max(0, rowsOfWords.length - 1) * rowGap;
      let top: number;
      if (lyricPosition === 'center') {
        top = Math.max(3, Math.floor((rows - blockHeight) * 0.5));
      } else if (lyricPosition === 'bottom') {
        top = Math.max(3, Math.floor(rows * 0.90) - blockHeight);
      } else {
        top = Math.max(3, Math.floor(rows * 0.065));
      }

      for (let r = 0; r < rowsOfWords.length; r++) {
        const wordIdxs = rowsOfWords[r];
        let total = 0;
        for (const i of wordIdxs) total += banners[i].w + padX * 2;
        total += gap * Math.max(0, wordIdxs.length - 1);

        let x = Math.floor((cols - total) / 2);
        const y = top + r * (boxHeight + rowGap);

        for (const i of wordIdxs) {
          const banner = banners[i];
          const boxWidth = banner.w + padX * 2;
          if (i < active.revealedWords) {
            const isGold = goldWords.has(i) ? 255 : 0;
            // Clear cutout box (G=255, R=0)
            for (let dy = 0; dy < boxHeight; dy++) {
              const py = y + dy;
              if (py < 0 || py >= rows) continue;
              for (let dx = 0; dx < boxWidth; dx++) {
                const px = x + dx;
                if (px < 0 || px >= cols) continue;
                const off = (py * cols + px) * 4;
                this.lyricBytes[off] = 0;
                this.lyricBytes[off + 1] = 255;
                this.lyricBytes[off + 2] = isGold;
                this.lyricBytes[off + 3] = 255;
              }
            }
            // Stamp ASCII banner glyphs ('@' and '+') inside box
            for (let dy = 0; dy < banner.h; dy++) {
              const py = y + padY + dy;
              if (py < 0 || py >= rows) continue;
              for (let dx = 0; dx < banner.w; dx++) {
                const px = x + padX + dx;
                if (px < 0 || px >= cols) continue;
                const lvl = banner.data[dy * banner.w + dx];
                if (lvl > 0) {
                  const off = (py * cols + px) * 4;
                  this.lyricBytes[off] = Math.round((lvl / 15) * 255);
                  this.lyricBytes[off + 1] = 255;
                  this.lyricBytes[off + 2] = isGold;
                  this.lyricBytes[off + 3] = 255;
                }
              }
            }
          }
          x += boxWidth + gap;
        }
      }
    }

    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, this.lyricTex);
    gl.texSubImage2D(
      gl.TEXTURE_2D,
      0,
      0,
      0,
      cols,
      rows,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      this.lyricBytes
    );
  }

  public showOsd(text: string): void {
    this.osdText = text;
    this.osdTimer = 1.9;
  }

  public resetFx(): void {
    this.ripples = [];
    this.sparks = [];
    this.kick = 0;
    this.beatAge = 99;
    this.beatStrength = 0;
  }

  public addRipple(normX: number, normY: number, power = 1.2): void {
    this.ripples.push({ x: normX, y: normY, age: 0, power });
    if (this.ripples.length > MAX_RIPPLES) {
      this.ripples.shift();
    }
  }

  public setPointer(normX: number, normY: number, active: boolean): void {
    this.mouse.x = normX;
    this.mouse.y = normY;
    this.mouse.active = active;
  }

  private fixedWidth: number | null = null;
  private fixedHeight: number | null = null;

  /** Render at a fixed pixel size (used when the canvas feeds the 3D CRT texture). */
  public setFixedSize(width: number, height = width): void {
    this.fixedWidth = width;
    this.fixedHeight = height;
  }

  public resize(): void {
    let w: number;
    let h: number;
    if (this.fixedWidth && this.fixedHeight) {
      w = this.fixedWidth;
      h = this.fixedHeight;
    } else {
      const rect = this.glCanvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = Math.max(2, Math.floor(rect.width * dpr));
      h = Math.max(2, Math.floor(rect.height * dpr));
    }
    if (this.glCanvas.width !== w || this.glCanvas.height !== h) {
      this.glCanvas.width = w;
      this.glCanvas.height = h;
      this.overlayCanvas.width = w;
      this.overlayCanvas.height = h;
      this.gl?.viewport(0, 0, w, h);
    }
  }

  public render(
    audio: AudioAnalysisFrame,
    playbackTime: number,
    duration: number,
    wallTime: number,
    dt: number,
    isPlaying: boolean,
    settings: VisualSettings
  ): void {
    this.resize();

    // Update power-on animation
    if (this.powerOn < 1.0) {
      this.powerOn = Math.min(1.0, this.powerOn + dt * 2.4);
    }
    if (this.osdTimer > 0) {
      this.osdTimer = Math.max(0, this.osdTimer - dt);
    }

    // Handle beat triggers
    if (audio.beatStrength > 0 && isPlaying) {
      const power = Math.min(1.5, audio.beatStrength * settings.intensity);
      this.kick = Math.max(this.kick, power);
      this.beatAge = 0;
      this.beatStrength = audio.beatStrength;
      this.beatCount++;

      if (
        audio.beatStrength > 0.72 &&
        !this.ripples.some((r) => r.age < 0.6)
      ) {
        this.addRipple(0.5, 0.55, power * 0.24);
      }

      if (settings.particles && !settings.calm && audio.beatStrength > 0.62) {
        const count = Math.min(48, Math.floor(38 * power));
        for (let i = 0; i < count; i++) {
          const angle = Math.random() * Math.PI * 2;
          const speed = (0.08 + Math.random() * 0.24) * power;
          const life = 0.55 + Math.random() * 0.85;
          this.sparks.push({
            x: 0.5,
            y: 0.55,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed * 0.65,
            life,
            maxLife: life,
          });
        }
        if (this.sparks.length > 350) {
          this.sparks.splice(0, this.sparks.length - 350);
        }
      }
    }

    // Decay timers
    const activeDt = isPlaying ? dt : dt * 0.35;
    this.kick *= Math.exp(-activeDt * 7.0);
    this.beatAge += activeDt;

    for (let i = this.ripples.length - 1; i >= 0; i--) {
      this.ripples[i].age += dt;
      if (this.ripples[i].age > 1.4) {
        this.ripples.splice(i, 1);
      }
    }

    // Theme colour interpolation (auto cycles themes 1..4 like Python)
    let low: [number, number, number];
    let high: [number, number, number];
    let accent: [number, number, number];

    if (settings.autoColor) {
      const cycleCount = THEMES.length - 1; // exclude mono (index 0)
      this.themePhase =
        1 + ((this.themePhase - 1 + activeDt / CYCLE_SECONDS) % cycleCount);
      const curIdx = Math.floor(this.themePhase);
      const nextIdx = 1 + (curIdx % cycleCount);
      let t = this.themePhase - curIdx;
      t = t * t * (3 - 2 * t);
      const a = THEMES[curIdx];
      const b = THEMES[nextIdx];
      low = [
        (a.low[0] * (1 - t) + b.low[0] * t) / 255,
        (a.low[1] * (1 - t) + b.low[1] * t) / 255,
        (a.low[2] * (1 - t) + b.low[2] * t) / 255,
      ];
      high = [
        (a.high[0] * (1 - t) + b.high[0] * t) / 255,
        (a.high[1] * (1 - t) + b.high[1] * t) / 255,
        (a.high[2] * (1 - t) + b.high[2] * t) / 255,
      ];
      accent = [
        (a.accent[0] * (1 - t) + b.accent[0] * t) / 255,
        (a.accent[1] * (1 - t) + b.accent[1] * t) / 255,
        (a.accent[2] * (1 - t) + b.accent[2] * t) / 255,
      ];
    } else {
      const th = THEMES[settings.themeIndex] ?? THEMES[1];
      this.themePhase = Math.max(1, settings.themeIndex);
      low = [th.low[0] / 255, th.low[1] / 255, th.low[2] / 255];
      high = [th.high[0] / 255, th.high[1] / 255, th.high[2] / 255];
      accent = [th.accent[0] / 255, th.accent[1] / 255, th.accent[2] / 255];
    }

    // Update ASCII-banner lyric texture when active word, position, or size changes
    this.updateLyricTexture(
      playbackTime,
      settings.lyricsEnabled,
      settings.lyricOffset,
      settings.lyricPosition,
      settings.lyricScale
    );

    // Upload live video frame to GPU only when in Video mode (Cover mode runs the About-You ASCII shader on u_artTex!)
    const gl = this.gl;
    const wantVideo =
      this.isVideoMode && settings.videoDisplayMode === 'video';
    let videoReady = false;
    let videoAspect = 16 / 9;
    if (
      gl &&
      wantVideo &&
      this.videoEl &&
      this.videoTex &&
      this.videoEl.readyState >= 2 &&
      this.videoEl.videoWidth > 0 &&
      this.videoEl.videoHeight > 0
    ) {
      videoReady = true;
      videoAspect = this.videoEl.videoWidth / this.videoEl.videoHeight;
      gl.activeTexture(gl.TEXTURE4);
      gl.bindTexture(gl.TEXTURE_2D, this.videoTex);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        this.videoEl
      );
    }

    // Show classic SMPTE rainbow bars when explicitly buffering OR waiting for the first video frame
    const showBufferingScreen =
      this.hasTape &&
      wantVideo &&
      (this.isBuffering || !videoReady);

    // Upload spectrum bars & render WebGL quad
    if (gl && this.program) {
      for (let i = 0; i < BARS; i++) {
        this.barsBytes[i] = Math.min(255, Math.floor(audio.bars[i] * 255));
      }
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.barsTex);
      gl.texSubImage2D(
        gl.TEXTURE_2D,
        0,
        0,
        0,
        BARS,
        1,
        gl.LUMINANCE,
        gl.UNSIGNED_BYTE,
        this.barsBytes
      );

      // Swap active glyph atlas texture when user switches ASCII / Blocks / Matrix
      if (settings.glyphSet !== this.currentGlyphSet) {
        this.currentGlyphSet = settings.glyphSet;
        const nextTex = this.atlasTextures[settings.glyphSet] ?? this.atlasTextures.ascii;
        if (nextTex) {
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, nextTex);
        }
      }

      // Compute active phosphor bounce color for the 3D shop counter & shelves
      if (settings.crtShaderMode === 'gameboy') {
        this.activeGlowColor = [0.52, 0.72, 0.16];
      } else if (settings.crtShaderMode === 'thermal') {
        this.activeGlowColor = [0.98, 0.36, 0.12];
      } else if (settings.glyphSet === 'matrix') {
        this.activeGlowColor = [0.22, 0.92, 0.45];
      } else {
        this.activeGlowColor = [
          (high[0] + accent[0]) * 0.5,
          (high[1] + accent[1]) * 0.5,
          (high[2] + accent[2]) * 0.5,
        ];
      }

      gl.useProgram(this.program);
      gl.uniform2f(this.uniforms.u_gridSize, this.gridCols, this.gridRows);
      gl.uniform2f(this.uniforms.u_lyricGridSize, this.lyricCols, this.lyricRows);
      gl.uniform1f(this.uniforms.u_lyricsOn, settings.lyricsEnabled ? 1 : 0);
      gl.uniform1f(this.uniforms.u_isVideo, videoReady ? 1 : 0);
      gl.uniform1f(this.uniforms.u_videoColor, settings.videoColor ? 1 : 0);
      gl.uniform1f(this.uniforms.u_videoFit, settings.videoFit === 'fit' ? 1 : 0);
      gl.uniform1f(this.uniforms.u_videoAspect, videoAspect);
      gl.uniform1f(
        this.uniforms.u_screenAspect,
        this.glCanvas.width / Math.max(1, this.glCanvas.height)
      );
      gl.uniform1f(this.uniforms.u_time, playbackTime);
      gl.uniform1f(this.uniforms.u_wallTime, wallTime);
      gl.uniform1f(this.uniforms.u_duration, duration);
      gl.uniform3f(this.uniforms.u_bands, audio.bass, audio.mid, audio.treble);
      gl.uniform1f(this.uniforms.u_kick, this.kick);
      gl.uniform1f(this.uniforms.u_energy, audio.energy);
      gl.uniform1f(this.uniforms.u_beatAge, this.beatAge);
      gl.uniform1f(this.uniforms.u_beatStrength, this.beatStrength);
      gl.uniform1f(this.uniforms.u_waveStyle, Math.floor(this.beatCount / 12) % 5);
      gl.uniform1f(this.uniforms.u_intensity, settings.intensity);
      gl.uniform1f(this.uniforms.u_calm, settings.calm ? 1 : 0);
      gl.uniform1f(this.uniforms.u_glow, settings.glow ? 1 : 0);
      gl.uniform1f(this.uniforms.u_spectrum, settings.spectrum ? 1 : 0);
      gl.uniform1f(this.uniforms.u_crt, settings.crtEffects ? 1 : 0);
      gl.uniform1f(this.uniforms.u_powerOn, this.powerOn);
      gl.uniform1f(this.uniforms.u_hasTape, this.hasTape ? 1 : 0);
      gl.uniform1f(this.uniforms.u_buffering, showBufferingScreen ? 1 : 0);
      gl.uniform1f(
        this.uniforms.u_shaderMode,
        SHADER_MODE_INDEX[settings.crtShaderMode] ?? 0
      );
      gl.uniform1f(
        this.uniforms.u_matrixRain,
        settings.glyphSet === 'matrix' ? 1 : 0
      );

      gl.uniform3f(this.uniforms.u_lowColor, low[0], low[1], low[2]);
      gl.uniform3f(this.uniforms.u_highColor, high[0], high[1], high[2]);
      gl.uniform3f(this.uniforms.u_accentColor, accent[0], accent[1], accent[2]);
      gl.uniform3f(
        this.uniforms.u_mouse,
        this.mouse.x,
        this.mouse.y,
        this.mouse.active ? 1 : 0
      );

      for (let i = 0; i < MAX_RIPPLES; i++) {
        const r = this.ripples[i];
        if (r) {
          gl.uniform4f(this.uniforms[`u_ripples[${i}]`], r.x, r.y, r.age, r.power);
        } else {
          gl.uniform4f(this.uniforms[`u_ripples[${i}]`], 0, 0, 99, 0);
        }
      }

      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    // Render 2D overlay (sparks, buffering test-card placard, CRT OSD)
    this.renderOverlay(
      playbackTime,
      wallTime,
      dt,
      settings,
      accent,
      showBufferingScreen
    );
  }

  private renderOverlay(
    _playbackTime: number,
    wallTime: number,
    dt: number,
    settings: VisualSettings,
    accent: [number, number, number],
    showBufferingScreen: boolean
  ): void {
    const ctx = this.overlayCtx;
    const w = this.overlayCanvas.width;
    const h = this.overlayCanvas.height;
    ctx.clearRect(0, 0, w, h);

    if (!this.hasTape) {
      // Standby prompt inside CRT
      ctx.save();
      ctx.fillStyle = 'rgba(218, 232, 224, 0.72)';
      ctx.font = `600 ${Math.max(14, Math.floor(w * 0.024))}px "IBM Plex Mono", monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('VIENNA CRT MONITOR // STANDBY', w * 0.5, h * 0.45);
      ctx.fillStyle = 'rgba(218, 232, 224, 0.42)';
      ctx.font = `400 ${Math.max(11, Math.floor(w * 0.017))}px "IBM Plex Mono", monospace`;
      ctx.fillText('PICK A TAPE FROM THE SHELF', w * 0.5, h * 0.53);
      ctx.restore();
      return;
    }

    // Classic broadcast LOADING placard centered over the SMPTE rainbow bars
    if (showBufferingScreen) {
      ctx.save();
      const boxW = w * 0.56;
      const boxH = h * 0.22;
      const bx = (w - boxW) * 0.5;
      const by = (h - boxH) * 0.5 - h * 0.04;

      // Solid retro black broadcast plate with crisp double border
      ctx.fillStyle = 'rgba(8, 8, 10, 0.90)';
      ctx.fillRect(bx, by, boxW, boxH);
      ctx.strokeStyle = '#f2ede2';
      ctx.lineWidth = Math.max(3, Math.floor(w * 0.0045));
      ctx.strokeRect(bx, by, boxW, boxH);
      ctx.strokeStyle = 'rgba(227, 168, 87, 0.75)';
      ctx.lineWidth = Math.max(1.5, Math.floor(w * 0.002));
      ctx.strokeRect(bx + 10, by + 10, boxW - 20, boxH - 20);

      const dotCount = settings.calm ? 3 : (Math.floor(wallTime * 2.4) % 3) + 1;
      const dots = '.'.repeat(dotCount);
      const mainSize = Math.max(24, Math.floor(w * 0.056));
      ctx.font = `700 ${mainSize}px "IBM Plex Mono", monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#ffffff';
      ctx.shadowColor = 'rgba(255, 255, 255, 0.55)';
      ctx.shadowBlur = settings.calm ? 0 : 12;
      ctx.fillText(`LOADING${dots}`, w * 0.5, by + boxH * 0.44);

      const subSize = Math.max(13, Math.floor(w * 0.02));
      ctx.shadowBlur = 0;
      ctx.font = `500 ${subSize}px "IBM Plex Mono", monospace`;
      ctx.fillStyle = '#e3a857';
      ctx.fillText('VIENNA CH-03 · TUNING VIDEO SIGNAL', w * 0.5, by + boxH * 0.76);
      ctx.restore();
      return;
    }

    // 1. Sparks
    if (settings.particles && !settings.calm && this.sparks.length > 0) {
      const accentHex = `rgb(${Math.round(accent[0] * 255)}, ${Math.round(accent[1] * 255)}, ${Math.round(accent[2] * 255)})`;
      ctx.save();
      ctx.font = `700 ${Math.max(10, Math.floor(w * 0.016))}px "IBM Plex Mono", monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let i = this.sparks.length - 1; i >= 0; i--) {
        const s = this.sparks[i];
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        s.vy += 0.12 * dt;
        s.life -= dt;
        if (s.life <= 0 || s.x < 0 || s.x > 1 || s.y < 0 || s.y > 1) {
          this.sparks.splice(i, 1);
          continue;
        }
        const alpha = Math.max(0, Math.min(1, s.life / s.maxLife));
        ctx.globalAlpha = alpha;
        ctx.fillStyle = accentHex;
        const ch = alpha > 0.65 ? '*' : alpha > 0.35 ? '+' : '.';
        ctx.fillText(ch, s.x * w, s.y * h);
      }
      ctx.restore();
    }

    // 2. CRT On-Screen Display (OSD)
    if (this.osdTimer > 0 && this.osdText) {
      ctx.save();
      const alpha = Math.min(1, this.osdTimer * 1.4);
      ctx.globalAlpha = alpha;
      const osdSize = Math.max(12, Math.floor(w * 0.02));
      ctx.font = `600 ${osdSize}px "IBM Plex Mono", monospace`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
      const tw = ctx.measureText(this.osdText).width;
      ctx.fillRect(w * 0.045 - 8, h * 0.045 - 4, tw + 16, osdSize + 10);
      ctx.fillStyle = '#6bff95';
      ctx.shadowColor = 'rgba(107, 255, 149, 0.6)';
      ctx.shadowBlur = 8;
      ctx.fillText(this.osdText, w * 0.045, h * 0.045);
      ctx.restore();
    }
  }

  public dispose(): void {
    const gl = this.gl;
    if (!gl) return;
    try {
      if (this.artTex) gl.deleteTexture(this.artTex);
      if (this.barsTex) gl.deleteTexture(this.barsTex);
      if (this.lyricTex) gl.deleteTexture(this.lyricTex);
      if (this.videoTex) gl.deleteTexture(this.videoTex);
      for (const tex of Object.values(this.atlasTextures)) {
        if (tex) gl.deleteTexture(tex);
      }
      if (this.program) gl.deleteProgram(this.program);
    } catch {
      // ignore
    }
    this.gl = null;
    this.program = null;
  }
}
