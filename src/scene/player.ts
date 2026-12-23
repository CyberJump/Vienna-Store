import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import {
  createButtonIconTexture,
  createSpeakerGrilleTexture,
} from './textures';

export type PlayerButtonId = 'rew' | 'play' | 'fwd' | 'eject';

export interface PlayerHit {
  part: 'screen' | 'body' | 'knob' | 'button';
  buttonId?: PlayerButtonId;
  uv?: THREE.Vector2;
}

/**
 * Counter-top 3D retro TV / digital cassette player with an oversized bordered ASCII CRT screen,
 * hinged smoked-glass cassette bay door, 4 mechanical 3D buttons, volume knob, and status LED.
 * Dimensions: 4.16 W x 4.02 H x 1.54 D, resting on counter y = 0.
 */
export class PlayerRig {
  public readonly group = new THREE.Group();
  public readonly screenMesh: THREE.Mesh;
  public readonly bayAnchor = new THREE.Object3D();
  public readonly lidPivot = new THREE.Group();
  public readonly screenLight: THREE.PointLight;
  public readonly screenBounceLight: THREE.PointLight;

  private lidAngle = 0; // 0 = closed, ~0.78 rad = open toward user
  private targetLidAngle = 0;

  private buttonMeshes = new Map<PlayerButtonId, THREE.Mesh>();
  private buttonPress = new Map<PlayerButtonId, number>();
  private playBtnMat: THREE.MeshStandardMaterial;
  private playIconTex: THREE.CanvasTexture;
  private pauseIconTex: THREE.CanvasTexture;

  private knobGroup = new THREE.Group();
  private ledMat: THREE.MeshStandardMaterial;
  private speakerGrilles: THREE.Mesh[] = [];
  private smoothBass = 0;

  // Composited offscreen canvas feeding the 3D CRT screen CanvasTexture
  private compositeCanvas: HTMLCanvasElement;
  private compositeCtx: CanvasRenderingContext2D;
  private screenTexture: THREE.CanvasTexture;

  constructor(crtWidth: number, crtHeight: number, castShadows: boolean) {
    // ── Composited screen CanvasTexture (matches wider 1.45:1 CRT aspect) ──
    this.compositeCanvas = document.createElement('canvas');
    this.compositeCanvas.width = crtWidth;
    this.compositeCanvas.height = crtHeight;
    this.compositeCtx = this.compositeCanvas.getContext('2d')!;
    this.screenTexture = new THREE.CanvasTexture(this.compositeCanvas);
    this.screenTexture.colorSpace = THREE.SRGBColorSpace;
    this.screenTexture.minFilter = THREE.LinearFilter;
    this.screenTexture.magFilter = THREE.LinearFilter;

    // Materials
    const chassisMat = new THREE.MeshStandardMaterial({
      color: 0x23201e,
      roughness: 0.5,
      metalness: 0.24,
    });
    const darkMetalMat = new THREE.MeshStandardMaterial({
      color: 0x131211,
      roughness: 0.45,
      metalness: 0.36,
    });
    const chromeMat = new THREE.MeshStandardMaterial({
      color: 0xcfc7bc,
      roughness: 0.24,
      metalness: 0.85,
    });
    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xd9a152,
      roughness: 0.3,
      metalness: 0.78,
    });
    const grilleMat = new THREE.MeshStandardMaterial({
      map: createSpeakerGrilleTexture(),
      roughness: 0.65,
      metalness: 0.35,
    });

    // ── Rubber feet (y = 0..0.08) ────────────────────────
    const footGeo = new THREE.CylinderGeometry(0.16, 0.18, 0.08, 16);
    for (const [fx, fz] of [
      [-2.24, 0.54],
      [2.24, 0.54],
      [-2.24, -0.54],
      [2.24, -0.54],
    ]) {
      const foot = new THREE.Mesh(footGeo, darkMetalMat);
      foot.position.set(fx, 0.04, fz);
      this.group.add(foot);
    }

    // ── Wider Main TV/Deck chassis body (5.24 W x 3.94 H x 1.54 D, top at y = 4.02) ──
    const body = new THREE.Mesh(
      new RoundedBoxGeometry(5.24, 3.94, 1.54, 4, 0.085),
      chassisMat
    );
    body.position.set(0, 2.05, 0);
    body.castShadow = castShadows;
    body.receiveShadow = castShadows;
    body.userData.playerPart = 'body';
    this.group.add(body);

    // Crisp brass top-border accent trim framing the top of the wide TV cabinet
    const topTrim = new THREE.Mesh(
      new THREE.BoxGeometry(5.10, 0.036, 0.06),
      brassMat
    );
    topTrim.position.set(0, 3.94, 0.765);
    this.group.add(topTrim);

    // Lower deck divider brass trim line
    const midTrim = new THREE.Mesh(
      new THREE.BoxGeometry(5.10, 0.026, 0.04),
      brassMat
    );
    midTrim.position.set(0, 1.06, 0.765);
    this.group.add(midTrim);

    // ── Wide Bordered Top CRT Screen Assembly (centered at y = 2.50, 1.45:1 aspect) ──
    const bezelFrame = new THREE.Mesh(
      new RoundedBoxGeometry(3.92, 2.76, 0.18, 3, 0.05),
      darkMetalMat
    );
    bezelFrame.position.set(0, 2.50, 0.73);
    bezelFrame.userData.playerPart = 'body';
    this.group.add(bezelFrame);

    // Inner thin metallic CRT rim framing all 4 edges (especially the top border)
    const rimMat = new THREE.MeshStandardMaterial({
      color: 0x3b3630,
      roughness: 0.42,
      metalness: 0.48,
    });
    const rimTop = new THREE.Mesh(new THREE.BoxGeometry(3.84, 0.055, 0.06), rimMat);
    rimTop.position.set(0, 3.81, 0.815);
    this.group.add(rimTop);

    const rimBot = new THREE.Mesh(new THREE.BoxGeometry(3.84, 0.055, 0.06), rimMat);
    rimBot.position.set(0, 1.19, 0.815);
    this.group.add(rimBot);

    const rimLeft = new THREE.Mesh(new THREE.BoxGeometry(0.055, 2.68, 0.06), rimMat);
    rimLeft.position.set(-1.89, 2.50, 0.815);
    this.group.add(rimLeft);

    const rimRight = new THREE.Mesh(new THREE.BoxGeometry(0.055, 2.68, 0.06), rimMat);
    rimRight.position.set(1.89, 2.50, 0.815);
    this.group.add(rimRight);

    // Wide CRT screen plane (3.72 x 2.56, matching 1452x1000 canvas 1.453:1 aspect)
    const screenMat = new THREE.MeshBasicMaterial({
      map: this.screenTexture,
    });
    this.screenMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(3.72, 2.56),
      screenMat
    );
    this.screenMesh.position.set(0, 2.50, 0.825);
    this.screenMesh.userData.playerPart = 'screen';
    this.group.add(this.screenMesh);

    // Subtle protective glass reflection plane over the wide screen.
    const screenGlass = new THREE.Mesh(
      new THREE.PlaneGeometry(3.74, 2.58),
      new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.04,
        roughness: 0.32,
        metalness: 0.06,
        clearcoat: 0.2,
      })
    );
    screenGlass.position.set(0, 2.50, 0.836);
    this.group.add(screenGlass);

    // Soft CRT phosphor bounce light (dynamically matches active CRT theme color!)
    this.screenLight = new THREE.PointLight(0xffc988, 0.85, 9.0, 1.55);
    this.screenLight.position.set(0, 2.50, 1.65);
    this.group.add(this.screenLight);

    // Secondary upward CRT glow spill (only active when room lamp is off in night/rain so TV lights the shelves!)
    this.screenBounceLight = new THREE.PointLight(0xffc988, 0, 16.0, 1.35);
    this.screenBounceLight.position.set(0, 3.85, 0.15);
    this.group.add(this.screenBounceLight);

    // ── Left & Right Slim Speaker Grilles beside the wide CRT ──
    const grilleGeo = new THREE.PlaneGeometry(0.46, 2.52);
    const leftGrille = new THREE.Mesh(grilleGeo, grilleMat);
    leftGrille.position.set(-2.26, 2.50, 0.775);
    leftGrille.userData.playerPart = 'body';
    this.group.add(leftGrille);

    const rightGrille = new THREE.Mesh(grilleGeo, grilleMat);
    rightGrille.position.set(2.26, 2.50, 0.775);
    rightGrille.userData.playerPart = 'body';
    this.group.add(rightGrille);
    this.speakerGrilles.push(leftGrille, rightGrille);

    // ── Recessed Cassette Bay (lower left-center, y = 0.56) ──
    const bayX = -1.04;
    const bayY = 0.56;
    const bayBack = new THREE.Mesh(
      new THREE.BoxGeometry(1.24, 0.78, 0.22),
      darkMetalMat
    );
    bayBack.position.set(bayX, bayY, 0.69);
    bayBack.userData.playerPart = 'body';
    this.group.add(bayBack);

    const topRail = new THREE.Mesh(new THREE.BoxGeometry(1.28, 0.036, 0.08), chromeMat);
    topRail.position.set(bayX, bayY + 0.40, 0.78);
    this.group.add(topRail);

    // Anchor where the loaded CassetteView sits inside the deck
    this.bayAnchor.position.set(bayX, bayY, 0.75);
    this.group.add(this.bayAnchor);

    // Hinged smoked-glass cassette lid (pivots at bottom edge of bay)
    this.lidPivot.position.set(bayX, bayY - 0.39, 0.80);
    this.group.add(this.lidPivot);

    const lidFrameMat = new THREE.MeshStandardMaterial({
      color: 0x2c2926,
      roughness: 0.4,
      metalness: 0.45,
    });
    const lidGlassMat = new THREE.MeshStandardMaterial({
      color: 0xb7c6d4,
      transparent: true,
      opacity: 0.18,
      roughness: 0.12,
      metalness: 0.15,
    });

    const lidTopBar = new THREE.Mesh(new THREE.BoxGeometry(1.26, 0.055, 0.05), lidFrameMat);
    lidTopBar.position.set(0, 0.76, 0.02);
    this.lidPivot.add(lidTopBar);

    const lidBotBar = new THREE.Mesh(new THREE.BoxGeometry(1.26, 0.065, 0.05), lidFrameMat);
    lidBotBar.position.set(0, 0.032, 0.02);
    this.lidPivot.add(lidBotBar);

    const lidSideGeo = new THREE.BoxGeometry(0.058, 0.78, 0.05);
    const lidLeft = new THREE.Mesh(lidSideGeo, lidFrameMat);
    lidLeft.position.set(-0.6, 0.39, 0.02);
    this.lidPivot.add(lidLeft);

    const lidRight = new THREE.Mesh(lidSideGeo, lidFrameMat);
    lidRight.position.set(0.6, 0.39, 0.02);
    this.lidPivot.add(lidRight);

    const lidGlass = new THREE.Mesh(new THREE.PlaneGeometry(1.14, 0.66), lidGlassMat);
    lidGlass.position.set(0, 0.39, 0.038);
    this.lidPivot.add(lidGlass);

    // ── Lower Right Control Panel: 4 3D Transport Buttons ──
    this.playIconTex = createButtonIconTexture('play');
    this.pauseIconTex = createButtonIconTexture('pause');
    this.playBtnMat = new THREE.MeshStandardMaterial({
      map: this.playIconTex,
      roughness: 0.35,
      metalness: 0.2,
    });

    const btnConfigs: Array<{ id: PlayerButtonId; x: number; y: number }> = [
      { id: 'rew', x: 0.48, y: 0.44 },
      { id: 'play', x: 0.88, y: 0.44 },
      { id: 'fwd', x: 1.28, y: 0.44 },
      { id: 'eject', x: 1.68, y: 0.44 },
    ];

    const btnGeo = new RoundedBoxGeometry(0.32, 0.28, 0.12, 2, 0.02);
    for (const cfg of btnConfigs) {
      const frontMat =
        cfg.id === 'play'
          ? this.playBtnMat
          : new THREE.MeshStandardMaterial({
              map: createButtonIconTexture(cfg.id),
              roughness: 0.4,
              metalness: 0.25,
            });
      const sideMat = new THREE.MeshStandardMaterial({
        color: cfg.id === 'play' ? 0xb57c2f : 0x1d1b19,
        roughness: 0.45,
        metalness: 0.3,
      });
      const mesh = new THREE.Mesh(btnGeo, [
        sideMat,
        sideMat,
        sideMat,
        sideMat,
        frontMat,
        sideMat,
      ]);
      mesh.position.set(cfg.x, cfg.y, 0.80);
      mesh.userData.playerPart = 'button';
      mesh.userData.buttonId = cfg.id;
      this.group.add(mesh);
      this.buttonMeshes.set(cfg.id, mesh);
      this.buttonPress.set(cfg.id, 0);
    }

    // ── Rotary Volume Knob (above transport buttons) ─────
    this.knobGroup.position.set(1.94, 0.84, 0.81);
    this.group.add(this.knobGroup);

    const knobCyl = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.18, 0.14, 28),
      chromeMat
    );
    knobCyl.rotation.x = Math.PI / 2;
    knobCyl.userData.playerPart = 'knob';
    this.knobGroup.add(knobCyl);

    const knobCap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.125, 0.125, 0.15, 24),
      darkMetalMat
    );
    knobCap.rotation.x = Math.PI / 2;
    knobCap.userData.playerPart = 'knob';
    this.knobGroup.add(knobCap);

    const tick = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.085, 0.03), brassMat);
    tick.position.set(0, 0.065, 0.075);
    tick.userData.playerPart = 'knob';
    this.knobGroup.add(tick);

    // ── Status Power / Playback LED ──────────────────────
    this.ledMat = new THREE.MeshStandardMaterial({
      color: 0x3b342c,
      emissive: new THREE.Color(0x000000),
      emissiveIntensity: 0,
      roughness: 0.25,
    });
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.044, 16, 16), this.ledMat);
    led.position.set(0.52, 0.84, 0.78);
    this.group.add(led);

    const ledRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.055, 0.012, 10, 20),
      chromeMat
    );
    ledRing.position.set(0.52, 0.84, 0.775);
    this.group.add(ledRing);

    this.setVolumeVisual(0.85);
  }

  /** World-space target where the cassette sits once inserted inside the bay. */
  public getBayWorldPosition(out = new THREE.Vector3()): THREE.Vector3 {
    this.group.updateWorldMatrix(true, false);
    return this.bayAnchor.getWorldPosition(out);
  }

  /** World-space position just in front of the open cassette bay door. */
  public getBayApproachPosition(out = new THREE.Vector3()): THREE.Vector3 {
    this.getBayWorldPosition(out);
    out.z += 0.62;
    out.y += 0.12;
    return out;
  }

  public setLidOpen(open: boolean): void {
    this.targetLidAngle = open ? 0.78 : 0;
  }

  public pressButtonVisual(id: PlayerButtonId): void {
    this.buttonPress.set(id, 1.0);
  }

  public setPlayingState(state: 'off' | 'ready' | 'playing'): void {
    this.playBtnMat.map =
      state === 'playing' ? this.pauseIconTex : this.playIconTex;
    this.playBtnMat.needsUpdate = true;

    if (state === 'playing') {
      this.ledMat.color.setHex(0x69e28c);
      this.ledMat.emissive.setHex(0x45d871);
      this.ledMat.emissiveIntensity = 1.6;
    } else if (state === 'ready') {
      this.ledMat.color.setHex(0xe3a857);
      this.ledMat.emissive.setHex(0xd49035);
      this.ledMat.emissiveIntensity = 1.2;
    } else {
      this.ledMat.color.setHex(0x3b342c);
      this.ledMat.emissive.setHex(0x000000);
      this.ledMat.emissiveIntensity = 0;
    }
  }

  public setVolumeVisual(volume01: number): void {
    const v = Math.max(0, Math.min(1, volume01));
    this.knobGroup.rotation.z = (0.5 - v) * Math.PI * 1.5;
  }

  public syncScreen(
    glCanvas: HTMLCanvasElement,
    overlayCanvas: HTMLCanvasElement,
    audioEnergy: number,
    calm: boolean,
    glowRgb?: [number, number, number],
    bass = 0,
    midnightBoost = 1.0,
    darkRoom = false
  ): void {
    const w = this.compositeCanvas.width;
    const h = this.compositeCanvas.height;
    this.compositeCtx.drawImage(glCanvas, 0, 0, w, h);
    this.compositeCtx.drawImage(overlayCanvas, 0, 0, w, h);
    this.screenTexture.needsUpdate = true;

    if (glowRgb) {
      this.screenLight.color.setRGB(glowRgb[0], glowRgb[1], glowRgb[2]);
      this.screenBounceLight.color.setRGB(glowRgb[0], glowRgb[1], glowRgb[2]);
    }
    const baseI = calm ? 0.65 : 0.72 + Math.min(1.6, audioEnergy * 1.15 + bass * 0.65);
    this.screenLight.distance = darkRoom ? 18.0 : 9.0;
    this.screenLight.decay = darkRoom ? 1.3 : 1.55;
    this.screenLight.intensity = baseI * midnightBoost;

    // When overhead lamp is OFF in night/rain, the glowing CRT also casts ambient phosphor wash onto the shelves & wall!
    this.screenBounceLight.intensity = darkRoom ? baseI * midnightBoost * 1.65 : 0;

    // Subtle physical speaker grille thump synced to bass
    this.smoothBass += (bass - this.smoothBass) * 0.25;
    const thump = calm ? 0 : Math.min(0.028, this.smoothBass * 0.022);
    for (const g of this.speakerGrilles) {
      g.position.z = 0.775 + thump;
      g.scale.set(1 + thump * 0.9, 1 + thump * 0.45, 1);
    }
  }

  public update(dt: number): void {
    this.lidAngle += (this.targetLidAngle - this.lidAngle) * Math.min(1, dt * 11);
    this.lidPivot.rotation.x = this.lidAngle;

    for (const [id, mesh] of this.buttonMeshes) {
      const p = this.buttonPress.get(id) ?? 0;
      if (p > 0.001) {
        const next = Math.max(0, p - dt * 6.5);
        this.buttonPress.set(id, next);
        mesh.position.z = 0.80 - Math.sin(next * Math.PI) * 0.055;
      } else {
        mesh.position.z = 0.80;
      }
    }
  }

  public dispose(): void {
    this.screenTexture.dispose();
    this.playIconTex.dispose();
    this.pauseIconTex.dispose();
  }
}
