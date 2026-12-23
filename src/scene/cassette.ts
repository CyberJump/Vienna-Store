import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { SHELL_COLORS } from '../data/catalog';
import type { TapeItem } from '../types';
import {
  createLabelTexture,
  drawBlankTapeLabelCanvas,
  drawCassetteLabelCanvas,
} from './label';
import { getPosterImageSource } from './posters';

export const CASSETTE_W = 1.0;
export const CASSETTE_H = 0.64;
export const CASSETTE_D = 0.11;

// Shared geometries across all cassettes for low memory and draw efficiency
let sharedGeos: {
  shell: RoundedBoxGeometry;
  label: THREE.PlaneGeometry;
  windowBack: THREE.PlaneGeometry;
  windowGlass: THREE.PlaneGeometry;
  plate: THREE.BufferGeometry;
  screw: THREE.CylinderGeometry;
  hub: THREE.CylinderGeometry;
  tooth: THREE.BoxGeometry;
  spool: THREE.RingGeometry;
} | null = null;

function getSharedGeometries() {
  if (sharedGeos) return sharedGeos;

  const shell = new RoundedBoxGeometry(CASSETTE_W, CASSETTE_H, CASSETTE_D, 3, 0.022);
  const label = new THREE.PlaneGeometry(0.88, 0.37);
  const windowBack = new THREE.PlaneGeometry(0.54, 0.145);
  const windowGlass = new THREE.PlaneGeometry(0.55, 0.155);

  // Classic cassette bottom trapezoid bridge
  const trapShape = new THREE.Shape();
  trapShape.moveTo(-0.34, -0.075);
  trapShape.lineTo(0.34, -0.075);
  trapShape.lineTo(0.28, 0.065);
  trapShape.lineTo(-0.28, 0.065);
  trapShape.closePath();
  const plate = new THREE.ExtrudeGeometry(trapShape, {
    depth: 0.018,
    bevelEnabled: false,
  });

  const screw = new THREE.CylinderGeometry(0.017, 0.017, 0.008, 12);
  screw.rotateX(Math.PI / 2);

  const hub = new THREE.CylinderGeometry(0.056, 0.056, 0.016, 18);
  hub.rotateX(Math.PI / 2);

  const tooth = new THREE.BoxGeometry(0.014, 0.036, 0.018);
  const spool = new THREE.RingGeometry(0.058, 0.11, 24);

  sharedGeos = {
    shell,
    label,
    windowBack,
    windowGlass,
    plate,
    screw,
    hub,
    tooth,
    spool,
  };
  return sharedGeos;
}

const sharedMats = {
  darkRecess: new THREE.MeshStandardMaterial({
    color: 0x0b0b0e,
    roughness: 0.88,
    metalness: 0.1,
  }),
  trapezoid: new THREE.MeshStandardMaterial({
    color: 0x161619,
    roughness: 0.65,
    metalness: 0.15,
  }),
  screw: new THREE.MeshStandardMaterial({
    color: 0xb5aba0,
    roughness: 0.32,
    metalness: 0.85,
  }),
  hubWhite: new THREE.MeshStandardMaterial({
    color: 0xebe4d6,
    roughness: 0.45,
    metalness: 0.05,
  }),
  tapeBrown: new THREE.MeshStandardMaterial({
    color: 0x2f1d14,
    roughness: 0.55,
    metalness: 0.12,
  }),
  glass: new THREE.MeshStandardMaterial({
    color: 0xdbe6f0,
    transparent: true,
    opacity: 0.22,
    roughness: 0.12,
    metalness: 0.2,
  }),
};

/**
 * Parse CSS rgb/rgba/hex color from SHELL_COLORS into a Three.js Color.
 */
function parseShellColor(cssColor: string): THREE.Color {
  const rgba = cssColor.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
  if (rgba) {
    return new THREE.Color(
      parseInt(rgba[1], 10) / 255,
      parseInt(rgba[2], 10) / 255,
      parseInt(rgba[3], 10) / 255
    );
  }
  return new THREE.Color(cssColor);
}

export class CassetteView {
  public readonly group = new THREE.Group();
  public readonly tape: TapeItem | null; // null = blank "Make a tape" cassette
  public readonly isBlank: boolean;

  public homePos = new THREE.Vector3();
  public homeRot = new THREE.Euler();
  public hoverAmount = 0;
  public isHovered = false;
  public isLoaded = false;
  public isAnimating = false;

  private labelCanvas: HTMLCanvasElement;
  private labelTexture: THREE.CanvasTexture;
  private shellMat: THREE.MeshStandardMaterial;
  private labelMat: THREE.MeshStandardMaterial;
  private leftReel = new THREE.Group();
  private rightReel = new THREE.Group();
  private leftSpool!: THREE.Mesh;
  private rightSpool!: THREE.Mesh;
  private posterImg: CanvasImageSource | null = null;
  private disposed = false;

  constructor(tape: TapeItem | null, castShadows: boolean) {
    this.tape = tape;
    this.isBlank = tape === null;

    const geos = getSharedGeometries();
    const shellDef = tape ? SHELL_COLORS[tape.shellColor] : SHELL_COLORS.amber;
    const isTranslucent = Boolean(shellDef.translucent) || this.isBlank;

    this.shellMat = new THREE.MeshStandardMaterial({
      color: parseShellColor(shellDef.body),
      roughness: isTranslucent ? 0.26 : 0.42,
      metalness: 0.08,
      transparent: isTranslucent,
      opacity: isTranslucent ? 0.86 : 1.0,
    });

    const shellMesh = new THREE.Mesh(geos.shell, this.shellMat);
    shellMesh.castShadow = castShadows;
    shellMesh.receiveShadow = castShadows;
    shellMesh.userData.cassette = this;
    this.group.add(shellMesh);

    // Handwritten label canvas + texture
    this.labelCanvas = document.createElement('canvas');
    if (tape) {
      drawCassetteLabelCanvas(this.labelCanvas, tape, null);
    } else {
      drawBlankTapeLabelCanvas(this.labelCanvas);
    }
    this.labelTexture = createLabelTexture(this.labelCanvas);
    this.labelMat = new THREE.MeshStandardMaterial({
      map: this.labelTexture,
      roughness: 0.84,
      metalness: 0.02,
    });

    const labelMesh = new THREE.Mesh(geos.label, this.labelMat);
    labelMesh.position.set(0, 0.11, CASSETTE_D * 0.5 + 0.002);
    labelMesh.userData.cassette = this;
    this.group.add(labelMesh);

    // Dark recessed tape reel window (centered cleanly below the handwritten text zone)
    const windowY = -0.088;
    const windowZ = CASSETTE_D * 0.5 + 0.003;
    const windowBack = new THREE.Mesh(geos.windowBack, sharedMats.darkRecess);
    windowBack.position.set(0, windowY, windowZ);
    windowBack.userData.cassette = this;
    this.group.add(windowBack);

    // Left & right reels inside the window
    this.leftSpool = new THREE.Mesh(geos.spool, sharedMats.tapeBrown);
    this.leftSpool.position.set(-0.175, windowY, windowZ + 0.0015);
    this.group.add(this.leftSpool);

    this.rightSpool = new THREE.Mesh(geos.spool, sharedMats.tapeBrown);
    this.rightSpool.position.set(0.175, windowY, windowZ + 0.0015);
    this.group.add(this.rightSpool);

    this.buildReelHub(this.leftReel, geos);
    this.leftReel.position.set(-0.175, windowY, windowZ + 0.004);
    this.group.add(this.leftReel);

    this.buildReelHub(this.rightReel, geos);
    this.rightReel.position.set(0.175, windowY, windowZ + 0.004);
    this.group.add(this.rightReel);

    // Glossy window glass cover
    const windowGlass = new THREE.Mesh(geos.windowGlass, sharedMats.glass);
    windowGlass.position.set(0, windowY, windowZ + 0.011);
    windowGlass.userData.cassette = this;
    this.group.add(windowGlass);

    // Bottom trapezoid tape-head plate
    const plate = new THREE.Mesh(geos.plate, sharedMats.trapezoid);
    plate.position.set(0, -0.235, CASSETTE_D * 0.5 - 0.006);
    plate.userData.cassette = this;
    this.group.add(plate);

    // 4 corner screws
    const screwCoords: Array<[number, number]> = [
      [-0.445, 0.265],
      [0.445, 0.265],
      [-0.445, -0.265],
      [0.445, -0.265],
    ];
    for (const [sx, sy] of screwCoords) {
      const s = new THREE.Mesh(geos.screw, sharedMats.screw);
      s.position.set(sx, sy, CASSETTE_D * 0.5 + 0.001);
      this.group.add(s);
    }

    this.group.userData.cassette = this;

    // Load poster image asynchronously & redraw sticker onto label
    if (tape) {
      void getPosterImageSource(tape).then((img) => {
        if (this.disposed) return;
        this.posterImg = img;
        this.redrawLabel();
      });
    }
  }

  private buildReelHub(
    target: THREE.Group,
    geos: ReturnType<typeof getSharedGeometries>
  ): void {
    const hub = new THREE.Mesh(geos.hub, sharedMats.hubWhite);
    target.add(hub);

    // 6 inner drive teeth
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI * 2) / 6;
      const t = new THREE.Mesh(geos.tooth, sharedMats.darkRecess);
      t.position.set(Math.cos(a) * 0.036, Math.sin(a) * 0.036, 0.002);
      t.rotation.z = a + Math.PI / 2;
      target.add(t);
    }
  }

  public redrawLabel(): void {
    if (this.disposed) return;
    if (this.tape) {
      drawCassetteLabelCanvas(this.labelCanvas, this.tape, this.posterImg);
    } else {
      drawBlankTapeLabelCanvas(this.labelCanvas);
    }
    this.labelTexture.needsUpdate = true;
  }

  /**
   * Live-update a workbench preview cassette's shell colour, label text, and poster sticker.
   */
  public applyDraftVisuals(
    tapeLike: TapeItem,
    posterImg: CanvasImageSource | null
  ): void {
    if (this.disposed) return;
    const shellDef = SHELL_COLORS[tapeLike.shellColor] ?? SHELL_COLORS.amber;
    const isTranslucent = Boolean(shellDef.translucent);
    this.shellMat.color.copy(parseShellColor(shellDef.body));
    this.shellMat.transparent = isTranslucent;
    this.shellMat.opacity = isTranslucent ? 0.86 : 1.0;
    this.shellMat.roughness = isTranslucent ? 0.26 : 0.42;
    this.shellMat.needsUpdate = true;

    this.posterImg = posterImg;
    drawCassetteLabelCanvas(this.labelCanvas, tapeLike, posterImg);
    this.labelTexture.needsUpdate = true;
  }

  public setHome(pos: THREE.Vector3, rot: THREE.Euler): void {
    this.homePos.copy(pos);
    this.homeRot.copy(rot);
    if (!this.isLoaded && !this.isAnimating) {
      this.group.position.copy(pos);
      this.group.rotation.copy(rot);
    }
  }

  /** Spin reels and shift tape spool radii according to playback progress (0..1). */
  public updatePlayback(dt: number, isPlaying: boolean, progress: number): void {
    if (isPlaying) {
      const speed = 3.2;
      this.leftReel.rotation.z -= dt * speed;
      this.rightReel.rotation.z -= dt * speed * 1.06;
    }
    const p = Math.max(0, Math.min(1, progress));
    const supplyScale = 1.05 - p * 0.35;
    const takeupScale = 0.7 + p * 0.35;
    this.leftSpool.scale.set(supplyScale, supplyScale, 1);
    this.rightSpool.scale.set(takeupScale, takeupScale, 1);
  }

  /** Smooth shelf hover lift & gentle tilt toward the viewer. */
  public updateHover(dt: number, calm: boolean): void {
    if (this.isLoaded || this.isAnimating) return;
    const target = this.isHovered ? 1 : 0;
    const rate = calm ? 14 : 9;
    this.hoverAmount += (target - this.hoverAmount) * Math.min(1, dt * rate);

    const liftY = this.hoverAmount * (calm ? 0.07 : 0.13);
    const popZ = this.hoverAmount * (calm ? 0.14 : 0.24);
    const tiltX = this.hoverAmount * (calm ? 0.02 : -0.09);

    this.group.position.set(
      this.homePos.x,
      this.homePos.y + liftY,
      this.homePos.z + popZ
    );
    this.group.rotation.set(
      this.homeRot.x + tiltX,
      this.homeRot.y,
      this.homeRot.z
    );
  }

  public dispose(): void {
    this.disposed = true;
    this.labelTexture.dispose();
    this.labelMat.dispose();
    this.shellMat.dispose();
  }
}
