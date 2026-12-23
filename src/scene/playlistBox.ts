import * as THREE from 'three';
import { SHELL_COLORS } from '../data/catalog';
import { MAX_BOX_CAPACITY, type PlaylistBox, type TapeItem } from '../types';
import { createWoodBumpTexture, createWoodTexture, drawBoxNameTagCanvas } from './textures';

export const BOX_W = 1.44;
export const BOX_H = 0.54;
export const BOX_D = 0.78;

let sharedTorchedMat: THREE.MeshStandardMaterial | null = null;
let sharedBrassMat: THREE.MeshStandardMaterial | null = null;
let sharedInteriorMat: THREE.MeshStandardMaterial | null = null;
let sharedClearCaseMat: THREE.MeshStandardMaterial | null = null;

function getBoxMaterials() {
  if (!sharedTorchedMat) {
    sharedTorchedMat = new THREE.MeshStandardMaterial({
      map: createWoodTexture('torched'),
      bumpMap: createWoodBumpTexture(),
      bumpScale: 0.018,
      roughness: 0.54,
      metalness: 0.05,
    });
    sharedBrassMat = new THREE.MeshStandardMaterial({
      color: 0xb88f46,
      roughness: 0.34,
      metalness: 0.82,
    });
    sharedInteriorMat = new THREE.MeshStandardMaterial({
      color: 0x3b2313,
      roughness: 0.72,
      metalness: 0.03,
    });
    sharedClearCaseMat = new THREE.MeshStandardMaterial({
      color: 0xeae5dc,
      transparent: true,
      opacity: 0.35,
      roughness: 0.16,
      metalness: 0.12,
    });
  }
  return {
    wood: sharedTorchedMat!,
    brass: sharedBrassMat!,
    interior: sharedInteriorMat!,
    clearCase: sharedClearCaseMat!,
  };
}

function parseColor(css: string): THREE.Color {
  const m = css.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
  if (m) {
    return new THREE.Color(
      parseInt(m[1], 10) / 255,
      parseInt(m[2], 10) / 255,
      parseInt(m[3], 10) / 255
    );
  }
  return new THREE.Color(css);
}

/**
 * 3D vintage burned-wood hinged cassette storage box (modeled after Image 1):
 * flamed wood grain, antique brass corner brackets & front latch clasp,
 * hinged wooden lid, interior divider, rows of mini cassettes inside,
 * and a handwritten Caveat paper name tag on the front face.
 */
export class PlaylistBoxView {
  public readonly group = new THREE.Group();
  public readonly isNewSlot: boolean;
  public box: PlaylistBox | null;

  public homePos = new THREE.Vector3();
  public isHovered = false;
  public isDragTarget = false;
  public isOpen = false;

  private lidPivot = new THREE.Group();
  private lidAngle = 0;
  private hoverLift = 0;
  private tapesGroup = new THREE.Group();

  private tagCanvas: HTMLCanvasElement;
  private tagTexture: THREE.CanvasTexture;
  private tagMat: THREE.MeshStandardMaterial;
  private disposed = false;

  constructor(box: PlaylistBox | null, castShadows: boolean) {
    this.box = box;
    this.isNewSlot = box === null;
    const mats = getBoxMaterials();
    const wallT = 0.055;
    const baseH = BOX_H * 0.78;

    const addPart = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      x: number,
      y: number,
      z: number,
      parent: THREE.Object3D = this.group
    ) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.castShadow = castShadows;
      m.receiveShadow = castShadows;
      m.userData.playlistBox = this;
      parent.add(m);
      return m;
    };

    const bodyWood = this.isNewSlot
      ? new THREE.MeshStandardMaterial({
          color: 0x8e6b48,
          roughness: 0.7,
          transparent: true,
          opacity: 0.58,
        })
      : mats.wood;

    // ── Hollow wooden box base (floor + 4 walls + center divider) ──
    addPart(new THREE.BoxGeometry(BOX_W, wallT, BOX_D), bodyWood, 0, wallT * 0.5, 0);
    // Front & back walls
    addPart(
      new THREE.BoxGeometry(BOX_W, baseH, wallT),
      bodyWood,
      0,
      baseH * 0.5,
      BOX_D * 0.5 - wallT * 0.5
    );
    addPart(
      new THREE.BoxGeometry(BOX_W, baseH, wallT),
      bodyWood,
      0,
      baseH * 0.5,
      -BOX_D * 0.5 + wallT * 0.5
    );
    // Left & right walls
    addPart(
      new THREE.BoxGeometry(wallT, baseH, BOX_D - wallT * 2),
      bodyWood,
      -BOX_W * 0.5 + wallT * 0.5,
      baseH * 0.5,
      0
    );
    addPart(
      new THREE.BoxGeometry(wallT, baseH, BOX_D - wallT * 2),
      bodyWood,
      BOX_W * 0.5 - wallT * 0.5,
      baseH * 0.5,
      0
    );
    // Center interior wooden divider (splits box into 2 rows of cassettes like Image 1)
    if (!this.isNewSlot) {
      addPart(
        new THREE.BoxGeometry(BOX_W - wallT * 2, baseH * 0.78, 0.03),
        mats.interior,
        0,
        baseH * 0.42,
        0
      );
    }

    // ── 4 Antique brass corner brackets ─────────────────────────
    const cornerGeo = new THREE.BoxGeometry(0.11, 0.11, 0.11);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        addPart(
          cornerGeo,
          mats.brass,
          sx * (BOX_W * 0.5 - 0.04),
          0.055,
          sz * (BOX_D * 0.5 - 0.04)
        );
      }
    }

    // ── Antique brass front latch clasp ─────────────────────────
    addPart(
      new THREE.BoxGeometry(0.16, 0.14, 0.035),
      mats.brass,
      0,
      baseH - 0.05,
      BOX_D * 0.5 + 0.014
    );
    addPart(
      new THREE.TorusGeometry(0.045, 0.011, 8, 16),
      mats.brass,
      0,
      baseH - 0.11,
      BOX_D * 0.5 + 0.025
    );

    // ── Hinged Wooden Lid (pivots along back-top edge) ──────────
    const lidH = BOX_H * 0.24;
    this.lidPivot.position.set(0, baseH, -BOX_D * 0.5);
    this.group.add(this.lidPivot);

    // Lid top slab + 4 shallow lip walls
    addPart(
      new THREE.BoxGeometry(BOX_W + 0.02, wallT * 0.9, BOX_D + 0.02),
      bodyWood,
      0,
      lidH - wallT * 0.45,
      BOX_D * 0.5,
      this.lidPivot
    );
    addPart(
      new THREE.BoxGeometry(BOX_W + 0.02, lidH, wallT * 0.85),
      bodyWood,
      0,
      lidH * 0.5,
      BOX_D - wallT * 0.4,
      this.lidPivot
    );
    addPart(
      new THREE.BoxGeometry(BOX_W + 0.02, lidH, wallT * 0.85),
      bodyWood,
      0,
      lidH * 0.5,
      wallT * 0.4,
      this.lidPivot
    );
    addPart(
      new THREE.BoxGeometry(wallT * 0.85, lidH, BOX_D),
      bodyWood,
      -BOX_W * 0.5,
      lidH * 0.5,
      BOX_D * 0.5,
      this.lidPivot
    );
    addPart(
      new THREE.BoxGeometry(wallT * 0.85, lidH, BOX_D),
      bodyWood,
      BOX_W * 0.5,
      lidH * 0.5,
      BOX_D * 0.5,
      this.lidPivot
    );
    // Brass lid top catch
    addPart(
      new THREE.BoxGeometry(0.14, 0.06, 0.03),
      mats.brass,
      0,
      0.03,
      BOX_D + 0.015,
      this.lidPivot
    );

    // ── Handwritten Paper Name Tag pinned to front face ─────────
    this.tagCanvas = document.createElement('canvas');
    drawBoxNameTagCanvas(
      this.tagCanvas,
      box ? box.name : '+ New Box',
      box ? box.tapeIds.length : 0,
      this.isNewSlot
    );
    this.tagTexture = new THREE.CanvasTexture(this.tagCanvas);
    this.tagTexture.colorSpace = THREE.SRGBColorSpace;
    this.tagTexture.anisotropy = 4;
    this.tagMat = new THREE.MeshStandardMaterial({
      map: this.tagTexture,
      roughness: 0.86,
      metalness: 0.02,
    });

    const tagMesh = addPart(
      new THREE.PlaneGeometry(0.86, 0.28),
      this.tagMat,
      0,
      baseH * 0.44,
      BOX_D * 0.5 + 0.008
    );
    tagMesh.rotation.z = -0.02;

    // Container for the miniature cassettes stored inside the box
    this.group.add(this.tapesGroup);
    this.group.userData.playlistBox = this;
  }

  public setHome(pos: THREE.Vector3): void {
    this.homePos.copy(pos);
    this.group.position.copy(pos);
  }

  public updateNameTag(): void {
    if (this.disposed) return;
    drawBoxNameTagCanvas(
      this.tagCanvas,
      this.box ? this.box.name : '+ New Box',
      this.box ? this.box.tapeIds.length : 0,
      this.isNewSlot
    );
    this.tagTexture.needsUpdate = true;
  }

  /**
   * Visually fill the box interior with rows of tiny cased cassettes matching box.tapeIds!
   */
  public syncContents(allTapes: TapeItem[]): void {
    if (this.disposed || this.isNewSlot || !this.box) return;
    const tapeMap = new Map(allTapes.map((t) => [t.id, t]));

    while (this.tapesGroup.children.length > 0) {
      const child = this.tapesGroup.children.pop()!;
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
        if (Array.isArray(child.material)) child.material.forEach((m) => m.dispose());
        else child.material.dispose();
      }
    }

    const mats = getBoxMaterials();
    const tapes = this.box.tapeIds
      .map((id) => tapeMap.get(id))
      .filter((t): t is TapeItem => Boolean(t))
      .slice(0, MAX_BOX_CAPACITY);

    // 2 rows of up to 5 cassettes standing spine-up inside the box (max 10 capacity)
    const colsPerRow = 5;
    const innerW = BOX_W - 0.18;
    const stepX = innerW / colsPerRow;

    tapes.forEach((t, idx) => {
      const row = Math.floor(idx / colsPerRow); // 0 = back row, 1 = front row
      const col = idx % colsPerRow;
      const x = -innerW * 0.5 + stepX * (col + 0.5);
      const z = row === 0 ? -0.17 : 0.17;

      const shellDef = SHELL_COLORS[t.shellColor] ?? SHELL_COLORS.charcoal;
      const tapeMesh = new THREE.Mesh(
        new THREE.BoxGeometry(stepX * 0.72, 0.34, 0.25),
        new THREE.MeshStandardMaterial({
          color: parseColor(shellDef.body),
          roughness: 0.45,
          metalness: 0.08,
        })
      );
      tapeMesh.position.set(x, 0.23, z);
      tapeMesh.userData.playlistBox = this;
      this.tapesGroup.add(tapeMesh);

      // Clear jewel case jacket around each mini cassette
      const caseMesh = new THREE.Mesh(
        new THREE.BoxGeometry(stepX * 0.84, 0.36, 0.28),
        mats.clearCase
      );
      caseMesh.position.set(x, 0.235, z);
      caseMesh.userData.playlistBox = this;
      this.tapesGroup.add(caseMesh);
    });

    this.updateNameTag();
  }

  public getDropWorldPosition(out = new THREE.Vector3()): THREE.Vector3 {
    this.group.updateWorldMatrix(true, false);
    return this.group.getWorldPosition(out).add(new THREE.Vector3(0, 0.38, 0));
  }

  public update(dt: number, calm: boolean): void {
    const targetLid = this.isOpen
      ? -1.32
      : this.isDragTarget
        ? -0.95
        : this.isHovered && !this.isNewSlot
          ? -0.24
          : 0;
    const speed = calm ? 16 : 10;
    this.lidAngle += (targetLid - this.lidAngle) * Math.min(1, dt * speed);
    this.lidPivot.rotation.x = this.lidAngle;

    const targetLift = this.isHovered || this.isDragTarget ? 1 : 0;
    this.hoverLift += (targetLift - this.hoverLift) * Math.min(1, dt * speed);

    this.group.position.set(
      this.homePos.x,
      this.homePos.y + this.hoverLift * (calm ? 0.03 : 0.07),
      this.homePos.z + this.hoverLift * (calm ? 0.08 : 0.18)
    );
  }

  public dispose(): void {
    this.disposed = true;
    this.tagTexture.dispose();
    this.tagMat.dispose();
  }
}
