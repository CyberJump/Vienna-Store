import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { SHELL_COLORS } from '../data/catalog';
import type { TapeItem } from '../types';

const WIDTH = 1.12;
const HEIGHT = 0.82;
const DEPTH = 0.18;

function solidColor(css: string): THREE.Color {
  const rgb = css.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
  return rgb
    ? new THREE.Color(Number(rgb[1]) / 255, Number(rgb[2]) / 255, Number(rgb[3]) / 255)
    : new THREE.Color(css);
}

function makeLabel(tape: TapeItem | null, spine: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = spine ? 512 : 1024;
  canvas.height = spine ? 128 : 128;
  const ctx = canvas.getContext('2d')!;
  const palette = tape ? SHELL_COLORS[tape.shellColor] : SHELL_COLORS.amber;
  ctx.fillStyle = '#e8d7b6';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = palette.accent;
  ctx.fillRect(0, 0, canvas.width, 13);
  ctx.fillStyle = '#70483c';
  ctx.fillRect(0, canvas.height - 7, canvas.width, 7);
  // Titles are drawn at runtime and can be replaced without changing the case art.
  if (tape) {
    ctx.fillStyle = '#3a241e';
    ctx.textBaseline = 'middle';
    ctx.font = `bold ${spine ? 54 : 56}px sans-serif`;
    const maxWidth = canvas.width - 72;
    ctx.fillText(tape.title, 34, spine ? 68 : 66, maxWidth);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/** A separate shelf object: the cassette can fly to the deck and leave its case behind. */
export class CassetteCase {
  readonly group = new THREE.Group();
  private geometries: THREE.BufferGeometry[] = [];
  private materials: THREE.Material[] = [];
  private textures: THREE.Texture[] = [];

  constructor(tape: TapeItem | null) {
    const palette = tape ? SHELL_COLORS[tape.shellColor] : SHELL_COLORS.amber;
    const add = (geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      this.geometries.push(geometry);
      this.materials.push(material);
      return mesh;
    };
    const frame = new THREE.MeshStandardMaterial({ color: solidColor(palette.bodyDark), roughness: 0.43, metalness: 0.04 });
    const clear = new THREE.MeshPhysicalMaterial({ color: 0xe7d7c3, transparent: true, opacity: 0.18, roughness: 0.15, metalness: 0.04, depthWrite: false });
    const paper = new THREE.MeshStandardMaterial({ color: 0xe8d7b6, roughness: 0.91 });

    // Back tray, four raised edges, and two hinge pins make the box read in perspective.
    add(new RoundedBoxGeometry(WIDTH, HEIGHT, 0.035, 3, 0.018), frame, 0, 0, -DEPTH * 0.5);
    for (const side of [-1, 1]) {
      add(new THREE.BoxGeometry(0.028, HEIGHT, DEPTH), frame, side * (WIDTH / 2 - 0.014), 0, 0);
      add(new THREE.CylinderGeometry(0.022, 0.022, 0.085, 12), frame, side * (WIDTH / 2 - 0.02), -0.28, 0.085);
    }
    add(new THREE.BoxGeometry(WIDTH, 0.024, DEPTH), frame, 0, HEIGHT / 2 - 0.012, 0);
    add(new THREE.BoxGeometry(WIDTH, 0.024, DEPTH), frame, 0, -HEIGHT / 2 + 0.012, 0);

    // Paper strip peeks out above the cassette. Its content comes from CanvasTexture.
    const faceTexture = makeLabel(tape, false);
    const faceMat = new THREE.MeshStandardMaterial({ map: faceTexture, roughness: 0.9 });
    add(new THREE.PlaneGeometry(0.96, 0.075), paper, 0, 0.37, 0.077);
    add(new THREE.PlaneGeometry(0.94, 0.07), faceMat, 0, 0.37, 0.079);
    this.textures.push(faceTexture);

    // A front-facing spine remains visible when cases are turned on a shelf.
    const spineTexture = makeLabel(tape, true);
    const spineMat = new THREE.MeshStandardMaterial({ map: spineTexture, roughness: 0.88 });
    const spine = add(new THREE.PlaneGeometry(HEIGHT - 0.08, DEPTH - 0.035), spineMat, WIDTH / 2 + 0.002, 0, 0);
    spine.rotation.y = Math.PI / 2;
    spine.rotation.z = Math.PI / 2;
    this.textures.push(spineTexture);

    // Clear lid sits behind the loose cassette so it never blocks picking or reel animation.
    add(new THREE.PlaneGeometry(WIDTH - 0.055, HEIGHT - 0.06), clear, 0, 0, 0.068);
  }

  dispose(): void {
    this.geometries.forEach((geometry) => geometry.dispose());
    this.materials.forEach((material) => material.dispose());
    this.textures.forEach((texture) => texture.dispose());
  }
}
