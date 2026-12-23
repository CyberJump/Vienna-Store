import * as THREE from 'three';

const FULL_VERT = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

/**
 * Live GLSL outdoor window view supporting 3 moods:
 *  0.0 = Golden Afternoon (azure-to-apricot sky, glowing sun, drifting clouds, swaying trees)
 *  1.0 = Rainy Evening (moody slate-teal clouds, misty skyline, falling distant rain)
 *  2.0 = Midnight Listening Room (starry indigo sky, crescent moon, warm glowing city windows)
 */
export function createWindowSkyShader(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      u_time: { value: 0 },
      u_mood: { value: 0 }, // 0=golden, 1=rainy, 2=midnight
      u_calm: { value: 0 },
    },
    vertexShader: FULL_VERT,
    fragmentShader: `
      precision highp float;
      varying vec2 vUv;
      uniform float u_time;
      uniform float u_mood;
      uniform float u_calm;

      float hash21(vec2 p) {
        p = fract(p * vec2(234.34, 435.345));
        p += dot(p, p + 34.23);
        return fract(p.x * p.y);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 3; i++) {
          v += a * noise(p);
          p *= 2.04;
          a *= 0.5;
        }
        return v;
      }

      vec3 renderGolden(vec2 uv, float t) {
        vec3 top = vec3(0.42, 0.67, 0.87);
        vec3 mid = vec3(0.99, 0.86, 0.65);
        vec3 bot = vec3(0.95, 0.72, 0.40);
        vec3 col = mix(bot, mid, smoothstep(0.0, 0.46, uv.y));
        col = mix(col, top, smoothstep(0.40, 0.98, uv.y));

        // Radiant golden-hour sun bloom in upper-right pane
        vec2 sunPos = vec2(0.73, 0.74);
        float sd = length((uv - sunPos) * vec2(1.0, 1.65));
        col += vec3(1.0, 0.96, 0.84) * exp(-sd * 5.2) * 0.95;
        col += vec3(1.0, 0.84, 0.52) * exp(-sd * 2.1) * 0.45;

        // Softly drifting sunlit cirrus clouds
        float c1 = fbm(vec2(uv.x * 2.6 - t * 0.025, uv.y * 4.5 + 1.2));
        float cloudMask = smoothstep(0.50, 0.78, c1) * smoothstep(0.32, 0.62, uv.y);
        col = mix(col, vec3(1.0, 0.97, 0.90), cloudMask * 0.48);

        // Warm hazy distant roofline
        float roof = 0.21 + 0.045 * step(0.28, uv.x) - 0.03 * step(0.55, uv.x) + 0.035 * step(0.76, uv.x);
        if (uv.y < roof) {
          col = mix(col, vec3(0.68, 0.53, 0.40), 0.45);
        }

        // Gently swaying backlit tree foliage near lower panes
        float sway = sin(t * 0.85 + uv.x * 4.0) * 0.015 * (1.0 - u_calm);
        float foliage = fbm(vec2((uv.x + sway) * 5.5, uv.y * 6.5));
        float treeMask = smoothstep(0.46, 0.66, foliage + (0.28 - uv.y) * 1.45);
        vec3 leafCol = mix(vec3(0.46, 0.56, 0.30), vec3(0.84, 0.80, 0.44), smoothstep(0.3, 0.85, uv.x));
        col = mix(col, leafCol, treeMask * 0.46);

        return col;
      }

      vec3 renderRainy(vec2 uv, float t) {
        vec3 top = vec3(0.18, 0.25, 0.31);
        vec3 mid = vec3(0.32, 0.40, 0.45);
        vec3 bot = vec3(0.44, 0.48, 0.49);
        vec3 col = mix(bot, mid, smoothstep(0.0, 0.5, uv.y));
        col = mix(col, top, smoothstep(0.45, 1.0, uv.y));

        // Layered moving overcast rain clouds
        float cl = fbm(vec2(uv.x * 3.0 - t * 0.06, uv.y * 5.0));
        col = mix(col, vec3(0.56, 0.62, 0.66), smoothstep(0.44, 0.78, cl) * 0.38);

        // Misty city silhouette + subtle warm distant streetlamps
        float roof = 0.24 + 0.06 * step(0.22, uv.x) - 0.04 * step(0.52, uv.x) + 0.05 * step(0.74, uv.x);
        if (uv.y < roof) {
          col = mix(col, vec3(0.14, 0.19, 0.23), 0.72);
          vec2 winGrid = floor(uv * vec2(18.0, 42.0));
          float lit = step(0.84, hash21(winGrid));
          vec2 cellUv = fract(uv * vec2(18.0, 42.0));
          float box = step(0.25, cellUv.x) * step(cellUv.x, 0.75) * step(0.25, cellUv.y) * step(cellUv.y, 0.75);
          col += vec3(0.95, 0.72, 0.36) * lit * box * 0.55;
        }

        // Distant falling rain streaks
        float streak = hash21(vec2(floor(uv.x * 65.0), floor((uv.y + t * 1.8) * 18.0)));
        col += vec3(0.72, 0.80, 0.86) * smoothstep(0.94, 1.0, streak) * 0.16;
        return col;
      }

      vec3 renderMidnight(vec2 uv, float t) {
        vec3 top = vec3(0.04, 0.06, 0.15);
        vec3 mid = vec3(0.08, 0.11, 0.24);
        vec3 bot = vec3(0.16, 0.15, 0.28);
        vec3 col = mix(bot, mid, smoothstep(0.0, 0.45, uv.y));
        col = mix(col, top, smoothstep(0.42, 1.0, uv.y));

        // Soft moon glow in upper-right pane
        vec2 moonPos = vec2(0.72, 0.76);
        float md = length((uv - moonPos) * vec2(1.0, 1.8));
        col += vec3(0.72, 0.82, 1.0) * exp(-md * 5.0) * 0.55;
        float disc = smoothstep(0.085, 0.068, md);
        float cut = smoothstep(0.075, 0.058, length((uv - (moonPos + vec2(0.032, 0.012))) * vec2(1.0, 1.8)));
        col += vec3(0.96, 0.97, 1.0) * max(0.0, disc - cut) * 0.95;

        // Twinkling stars
        vec2 starCell = floor(uv * vec2(26.0, 48.0));
        float rnd = hash21(starCell);
        if (rnd > 0.93 && uv.y > 0.32) {
          vec2 f = fract(uv * vec2(26.0, 48.0)) - 0.5;
          float twinkle = 0.65 + 0.35 * sin(t * (2.0 + rnd * 4.0) + rnd * 30.0);
          col += vec3(0.9, 0.94, 1.0) * smoothstep(0.22, 0.02, length(f)) * twinkle;
        }

        // Midnight skyline + warm glowing indie apartment windows
        float roof = 0.25 + 0.07 * step(0.20, uv.x) - 0.05 * step(0.48, uv.x) + 0.06 * step(0.70, uv.x);
        if (uv.y < roof) {
          col = vec3(0.05, 0.06, 0.11);
          vec2 wg = floor(uv * vec2(20.0, 44.0));
          float lit = step(0.76, hash21(wg));
          vec2 cu = fract(uv * vec2(20.0, 44.0));
          float box = step(0.22, cu.x) * step(cu.x, 0.78) * step(0.22, cu.y) * step(cu.y, 0.78);
          vec3 winCol = mix(vec3(1.0, 0.76, 0.38), vec3(0.45, 0.85, 0.95), step(0.92, hash21(wg + 9.0)));
          col += winCol * lit * box * 0.85;
        }
        return col;
      }

      void main() {
        float t = u_calm > 0.5 ? 0.0 : u_time;
        vec3 col;
        if (u_mood < 0.5) {
          col = renderGolden(vUv, t);
        } else if (u_mood < 1.5) {
          col = renderRainy(vUv, t);
        } else {
          col = renderMidnight(vUv, t);
        }
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

/**
 * Window glass shader with animated sliding raindrops & trails in Rainy mood,
 * plus soft diagonal glass sheen in all moods.
 */
export function createWindowGlassRainShader(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      u_time: { value: 0 },
      u_rain: { value: 0 }, // 1.0 in rainy mood
      u_calm: { value: 0 },
    },
    vertexShader: FULL_VERT,
    fragmentShader: `
      precision highp float;
      varying vec2 vUv;
      uniform float u_time;
      uniform float u_rain;
      uniform float u_calm;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float rainLayer(vec2 uv, float scale, float t) {
        vec2 aspect = vec2(2.0, 1.0);
        vec2 st = uv * scale * aspect;
        st.y += t * 0.24;
        vec2 id = floor(st);
        vec2 gv = fract(st) - 0.5;
        float n = hash21(id);
        float localT = t + n * 6.2831;
        float x = (n - 0.5) * 0.65 + sin(localT * 1.4 + uv.y * 8.0) * 0.08;
        float y = -sin(localT + sin(localT + sin(localT) * 0.5)) * 0.42;
        vec2 dropPos = (gv - vec2(x, y)) / aspect;
        float drop = smoothstep(0.065, 0.015, length(dropPos));

        // Vertical glossy water trail behind each sliding drop
        vec2 trailPos = (gv - vec2(x, y * 0.35)) / aspect;
        trailPos.y = (fract(trailPos.y * 8.0) - 0.5) / 8.0;
        float trail = smoothstep(0.025, 0.008, length(trailPos));
        trail *= smoothstep(-0.02, 0.05, gv.y - y) * smoothstep(0.5, y, gv.y);
        return drop + trail * 0.55;
      }

      void main() {
        // Soft diagonal glass specular reflection
        float sheen = smoothstep(0.28, 0.0, abs(vUv.x * 0.7 + vUv.y * 0.45 - 0.68)) * 0.11;
        vec3 col = vec3(1.0, 0.97, 0.90);
        float alpha = 0.06 + sheen;

        if (u_rain > 0.01) {
          float t = u_calm > 0.5 ? 2.4 : u_time * 1.35;
          float r1 = rainLayer(vUv, 7.5, t);
          float r2 = rainLayer(vUv + vec2(0.37, 0.19), 11.5, t * 1.18);
          float drops = clamp(r1 + r2 * 0.75, 0.0, 1.0) * u_rain;
          col = mix(col, vec3(0.82, 0.91, 0.97), drops);
          alpha += drops * 0.48;
        }

        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

/**
 * Custom GLSL volumetric sunbeam shader with animated drifting dust turbulence,
 * mullion ray bars, and swaying tree-leaf (komorebi) dappled light shafts!
 */
export function createVolumetricSunbeamShader(
  baseOpacity: number,
  additive: boolean
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    uniforms: {
      u_time: { value: 0 },
      u_opacity: { value: baseOpacity },
      u_tint: { value: new THREE.Color(0xffe09e) },
      u_calm: { value: 0 },
    },
    vertexShader: FULL_VERT,
    fragmentShader: `
      precision highp float;
      varying vec2 vUv;
      uniform float u_time;
      uniform float u_opacity;
      uniform vec3 u_tint;
      uniform float u_calm;

      void main() {
        float t = u_calm > 0.5 ? 0.0 : u_time;

        // Longitudinal fade from window top (vUv.y = 1) down into the shop (vUv.y = 0)
        float vFade = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.86, vUv.y);
        vFade = pow(vFade, 1.15);

        // Smooth edge feather + central window-mullion shadow bar
        float hEdge = smoothstep(0.0, 0.18, vUv.x) * smoothstep(1.0, 0.82, vUv.x);
        float mullion = 1.0 - 0.68 * exp(-pow((vUv.x - 0.5) / 0.045, 2.0));

        // Swaying komorebi tree-leaf dappled streaks & subtle drifting shimmer
        float sway = sin(vUv.x * 16.0 + sin(t * 0.55) * 1.1 + vUv.y * 3.0) * 0.5 + 0.5;
        float sway2 = sin(vUv.x * 29.0 - t * 0.42 + vUv.y * 5.0) * 0.5 + 0.5;
        float komorebi = mix(0.76, 1.16, sway * 0.6 + sway2 * 0.4);

        float alpha = vFade * hEdge * mullion * komorebi * u_opacity;
        gl_FragColor = vec4(u_tint, clamp(alpha, 0.0, 0.85));
      }
    `,
  });
}

/**
 * Projected sunlit window-pane gobo shader on the limewash wall & honey-oak counter,
 * featuring live swaying komorebi leaf shadows inside the warm sunlit panes!
 */
export function createKomorebiGoboShader(baseOpacity: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      u_time: { value: 0 },
      u_opacity: { value: baseOpacity },
      u_tint: { value: new THREE.Color(0xffd78e) },
      u_calm: { value: 0 },
    },
    vertexShader: FULL_VERT,
    fragmentShader: `
      precision highp float;
      varying vec2 vUv;
      uniform float u_time;
      uniform float u_opacity;
      uniform vec3 u_tint;
      uniform float u_calm;

      void main() {
        float t = u_calm > 0.5 ? 0.0 : u_time;

        // Slanted afternoon perspective skew
        vec2 p = vUv - 0.5;
        p.x += p.y * 0.28;
        p.y -= p.x * 0.16;
        p += 0.5;

        // Soft outer pane bounds
        float bounds =
          smoothstep(0.06, 0.14, p.x) * smoothstep(0.94, 0.86, p.x) *
          smoothstep(0.06, 0.14, p.y) * smoothstep(0.94, 0.86, p.y);

        // 2x3 soft blurred window mullion shadow bars
        float vBar = 1.0 - 0.85 * exp(-pow((p.x - 0.50) / 0.032, 2.0));
        float hBar1 = 1.0 - 0.85 * exp(-pow((p.y - 0.35) / 0.028, 2.0));
        float hBar2 = 1.0 - 0.85 * exp(-pow((p.y - 0.65) / 0.028, 2.0));

        // Gentle swaying dappled tree-leaf (komorebi) shadow pattern
        float leaf1 = sin(p.x * 13.0 + sin(t * 0.65) * 0.9 + p.y * 9.0);
        float leaf2 = cos(p.x * 9.5 - p.y * 14.0 + cos(t * 0.52) * 0.8);
        float dapple = mix(0.72, 1.12, smoothstep(-0.6, 0.7, leaf1 * leaf2));

        // Natural falloff away from window
        float falloff = smoothstep(0.05, 0.95, vUv.x) * 0.45 + 0.55;
        float alpha = bounds * vBar * hBar1 * hBar2 * dapple * falloff * u_opacity;
        gl_FragColor = vec4(u_tint, clamp(alpha, 0.0, 0.75));
      }
    `,
  });
}

/**
 * Soft curling animated steam wisps rising from the countertop ceramic coffee mug!
 */
export function createCoffeeSteamShader(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      u_time: { value: 0 },
      u_calm: { value: 0 },
    },
    vertexShader: FULL_VERT,
    fragmentShader: `
      precision highp float;
      varying vec2 vUv;
      uniform float u_time;
      uniform float u_calm;

      void main() {
        float t = u_calm > 0.5 ? 0.0 : u_time;
        float curl1 = sin(vUv.y * 7.5 - t * 1.4) * 0.16 * vUv.y;
        float curl2 = cos(vUv.y * 5.0 - t * 1.05 + 1.4) * 0.12 * vUv.y;
        float wisp1 = exp(-pow((vUv.x - 0.42 - curl1) / (0.11 + vUv.y * 0.12), 2.0));
        float wisp2 = exp(-pow((vUv.x - 0.58 - curl2) / (0.09 + vUv.y * 0.11), 2.0));
        float fade = smoothstep(0.0, 0.22, vUv.y) * smoothstep(1.0, 0.18, vUv.y);
        float alpha = (wisp1 * 0.55 + wisp2 * 0.42) * fade * 0.34;
        gl_FragColor = vec4(0.98, 0.95, 0.89, alpha);
      }
    `,
  });
}

/**
 * Post-processing Kodak Warm Film Grade + Subtle Optical Vignette + Micro Grain ShaderPass.
 */
export const KodakFilmGradeShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    u_time: { value: 0 },
    u_mood: { value: 0 }, // 0=golden, 1=rainy, 2=midnight
    u_calm: { value: 0 },
  },
  vertexShader: FULL_VERT,
  fragmentShader: `
    precision highp float;
    uniform sampler2D tDiffuse;
    uniform float u_time;
    uniform float u_mood;
    uniform float u_calm;
    varying vec2 vUv;

    float hash21(vec2 p) {
      p = fract(p * vec2(127.1, 311.7));
      p += dot(p, p + 34.12);
      return fract(p.x * p.y);
    }

    void main() {
      // Micro optical lens chromatic fringe only near extreme outer corners
      vec2 centered = vUv - 0.5;
      float r2 = dot(centered, centered);
      float ca = u_calm > 0.5 ? 0.0 : r2 * 0.0022;
      vec3 col;
      if (ca > 0.00015) {
        col.r = texture2D(tDiffuse, vUv + centered * ca).r;
        col.g = texture2D(tDiffuse, vUv).g;
        col.b = texture2D(tDiffuse, vUv - centered * ca).b;
      } else {
        col = texture2D(tDiffuse, vUv).rgb;
      }

      // Clamp tone-mapped LDR range BEFORE applying film S-curve (prevents HDR >1.5 wrap!)
      col = clamp(col, 0.0, 1.0);

      // Gentle film S-curve & warm Kodak Portra / Rainy Fuji / Midnight CineStill tint
      col = mix(col, col * col * (3.0 - 2.0 * col), 0.14);
      if (u_mood < 0.5) {
        // Golden afternoon Portra warmth
        col *= vec3(1.025, 1.005, 0.965);
      } else if (u_mood < 1.5) {
        // Rainy Fuji cool-teal shadows, cozy midtones
        col *= vec3(0.95, 0.99, 1.03);
      } else {
        // Midnight CineStill 800T deep blues with warm tungsten highlights
        float lum = dot(col, vec3(0.299, 0.587, 0.114));
        col *= mix(vec3(0.88, 0.92, 1.06), vec3(1.06, 0.98, 0.92), smoothstep(0.25, 0.75, lum));
      }

      // Soft optical lens vignette
      float vig = smoothstep(0.92, 0.24, length(centered * vec2(1.05, 0.92)));
      col *= mix(0.82, 1.0, vig);

      // Ultra-fine analog film grain (disabled in calm mode)
      if (u_calm < 0.5) {
        float grain = (hash21(vUv * 900.0 + fract(u_time) * 17.0) - 0.5) * 0.022;
        col += vec3(grain);
      }

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }
  `,
};

/**
 * Soft edge-feathered warm tungsten volumetric light cone hanging beneath the
 * overhead shop pendant lamp (active ONLY during Rainy & Midnight moods; off by day).
 */
export function createPendantConeShader(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      u_time: { value: 0 },
      u_tint: { value: new THREE.Color(0xffb85c) },
      u_opacity: { value: 0.0 },
      u_calm: { value: 0 },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormalDir;
      varying vec3 vViewDir;
      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vNormalDir = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      precision highp float;
      varying vec2 vUv;
      varying vec3 vNormalDir;
      varying vec3 vViewDir;
      uniform float u_time;
      uniform vec3 u_tint;
      uniform float u_opacity;
      uniform float u_calm;

      void main() {
        // Silky Fresnel edge feathering so the cone never shows hard polygon silhouettes
        float ndv = abs(dot(normalize(vNormalDir), normalize(vViewDir)));
        float edge = pow(ndv, 1.75);

        // Brightest just beneath the lamp rim (vUv.y ~ 0.92), softly dissolving downward
        float vert = smoothstep(0.0, 0.78, vUv.y) * smoothstep(1.0, 0.92, vUv.y);
        float coreBoost = pow(vUv.y, 2.2) * 0.55 + 0.45;

        // Subtle warm incandescent breath when calm mode is off
        float breath = u_calm > 0.5 ? 1.0 : (0.97 + 0.03 * sin(u_time * 1.4));

        float alpha = edge * vert * coreBoost * breath * u_opacity;
        gl_FragColor = vec4(u_tint * alpha, alpha);
      }
    `,
  });
}
