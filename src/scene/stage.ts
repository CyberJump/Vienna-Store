import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { loadImageFromBlobOrUrl } from '../engine/ascii';
import {
  MAX_BOX_CAPACITY,
  type PlaylistBox,
  type RoomMood,
  type TapeItem,
} from '../types';
import type { TapeCornerDraft } from '../ui/tapeCornerPanel';
import { CASSETTE_H, CassetteView } from './cassette';
import { CassetteCase } from './cassetteCase';
import { PlayerRig, type PlayerButtonId } from './player';
import { BOX_W, PlaylistBoxView } from './playlistBox';
import {
  createCoffeeSteamShader,
  createKomorebiGoboShader,
  createPendantConeShader,
  createVolumetricSunbeamShader,
  createWindowGlassRainShader,
  createWindowSkyShader,
  KodakFilmGradeShader,
} from './shopShaders';
import {
  createConcreteBeamTexture,
  createGalleryWallTexture,
  createPlasterBumpTexture,
  createPosterPlaceholderTexture,
  createPosterShadowTexture,
  createShelfTagTexture,
  createWoodBumpTexture,
  createWoodTexture,
  drawBoxNameTagCanvas,
} from './textures';

export type CameraStation = 'shelf' | 'counter' | 'workbench' | 'box' | 'theater';

export interface StageCallbacks {
  onSelectTape: (tape: TapeItem) => void;
  onBlankTapeClick: () => void;
  onSelectBox: (box: PlaylistBox) => void;
  onSelectBoxTape: (boxId: string, trackIndex: number) => void;
  onNewBoxClick: () => void;
  onDropTapeInBox: (tape: TapeItem, boxId: string) => void;
  onPlayerButton: (id: PlayerButtonId) => void;
  onVolumeChange: (vol: number) => void;
  onScreenRipple: (nx: number, ny: number, power: number) => void;
  onScreenPointer: (nx: number, ny: number, active: boolean) => void;
  onStationChange: (station: CameraStation) => void;
  onHoverTape: (
    tape: TapeItem | null,
    isBlank: boolean,
    screenX: number,
    screenY: number
  ) => void;
  onHoverBox: (
    box: PlaylistBox | null,
    isNewSlot: boolean,
    screenX: number,
    screenY: number
  ) => void;
  onToggleLamp?: (isOn: boolean) => void;
  onHoverLamp?: (
    hovering: boolean,
    isOn: boolean,
    screenX: number,
    screenY: number
  ) => void;
}

interface FlightAnim {
  cassette: CassetteView;
  fromPos: THREE.Vector3;
  toPos: THREE.Vector3;
  fromRot: THREE.Euler;
  toRot: THREE.Euler;
  arcHeight: number;
  elapsed: number;
  duration: number;
  onDone?: () => void;
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

interface PosterSlotSpec {
  slot: number;
  file: string;
  x: number;
  y: number;
  w: number;
  h: number;
  framed?: boolean;
  bg: string;
  accent: string;
  hint: string;
}

/** 12 wall poster slots (true 1:1 square LP/poster proportions matching user's 12 album covers). */
const POSTER_SLOTS: PosterSlotSpec[] = [
  // Top gallery row above the shelves (5 square covers)
  { slot: 1, file: 'artic.jpeg', x: -3.40, y: 9.08, w: 1.38, h: 1.38, bg: '#212936', accent: '#e49b52', hint: 'VIENNA LIVE' },
  { slot: 2, file: 'indieblog-best-album-covers-2010s-07.jpg', x: -1.75, y: 9.12, w: 1.44, h: 1.44, bg: '#2c1f24', accent: '#f2d08f', hint: 'FLOWER BOY' },
  { slot: 3, file: 'indieblog-best-album-covers-70s-07.jpg', x: -0.05, y: 9.14, w: 1.46, h: 1.46, framed: true, bg: '#111214', accent: '#80d4c8', hint: 'DARK SIDE' },
  { slot: 4, file: 'indieblog-best-album-covers-2010s-28.jpg', x: 1.65, y: 9.12, w: 1.44, h: 1.44, bg: '#23202e', accent: '#e3776b', hint: 'CURRENTS' },
  { slot: 5, file: 'Kendrick_Lamar_-_Damn.png', x: 3.30, y: 9.08, w: 1.38, h: 1.38, bg: '#8a2f2b', accent: '#f6dec2', hint: 'DAMN.' },

  // Left gallery collage wall (4 square covers, including large framed hero cover)
  { slot: 6, file: '0x1900-000000-80-0-0.jpg', x: -6.82, y: 8.76, w: 1.56, h: 1.56, framed: true, bg: '#1c2329', accent: '#e45c3a', hint: 'MADVILLAINY' },
  { slot: 7, file: 'rados.jpeg', x: -5.10, y: 8.86, w: 1.24, h: 1.24, bg: '#2d2621', accent: '#e0b363', hint: 'RADIOHEAD' },
  { slot: 8, file: 'indieblog-best-album-covers-2010s-49.jpg', x: -6.26, y: 6.32, w: 2.02, h: 2.02, framed: true, bg: '#161618', accent: '#dcd5c7', hint: 'RAM' },
  { slot: 9, file: 'rges.jpeg', x: -5.94, y: 3.92, w: 1.60, h: 1.60, bg: '#2b221e', accent: '#c87f3c', hint: 'RECORD FAIR' },

  // Right gallery wall column beside the sunlit window (3 square covers)
  { slot: 10, file: 'indieblog-best-album-covers-90s-11.jpg', x: 5.18, y: 8.82, w: 1.44, h: 1.44, bg: '#1d4968', accent: '#9ae2f5', hint: 'NEVERMIND' },
  { slot: 11, file: 'The_Weeknd_-_Starboy.png', x: 5.20, y: 6.62, w: 1.52, h: 1.52, framed: true, bg: '#26212e', accent: '#e6a857', hint: 'STARBOY' },
  { slot: 12, file: 'images.jpeg', x: 5.18, y: 4.34, w: 1.46, h: 1.46, bg: '#1a261e', accent: '#8fc27c', hint: 'LISTENING BAR' },
];

export class ViennaStage {
  public readonly player: PlayerRig;

  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private callbacks: StageCallbacks;
  private isMobile: boolean;

  private cassettes: CassetteView[] = [];
  private cassetteCases: CassetteCase[] = [];
  private shelfCassettes: CassetteView[] = [];
  private customCassettes: CassetteView[] = [];
  private blankCassette!: CassetteView;
  private loadedCassette: CassetteView | null = null;
  private ephemeralLoadedCassette: CassetteView | null = null;
  private loadedRewindTimer = 0;
  private loadedRewindDuration = 1.05;

  // 3D Vintage Wooden Playlist Boxes on the shelf
  private boxViews: PlaylistBoxView[] = [];
  private openBoxId: string | null = null;
  private hoveredBox: PlaylistBoxView | null = null;
  private dragTargetBox: PlaylistBoxView | null = null;

  // Dedicated 3D "Open Box" close-up inspection chest (far left on counter, out of Shelf view)
  private boxStageOrigin = new THREE.Vector3(-11.2, 0, 0.55);
  private openBoxGroup = new THREE.Group();
  private openBoxLidPivot = new THREE.Group();
  private openBoxLidAngle = 0;
  private openBoxTapesGroup = new THREE.Group();
  private openBoxCassettes: Array<{
    view: CassetteView;
    basePos: THREE.Vector3;
    hoverLift: number;
    trackIdx: number;
  }> = [];
  private hoveredOpenBoxIdx = -1;
  private openBoxTagCanvas!: HTMLCanvasElement;
  private openBoxTagTexture!: THREE.CanvasTexture;

  // 3D Make-a-Tape Workbench Corner (cleanly to the right of the counter, out of Shelf view)
  private workbenchOrigin = new THREE.Vector3(10.4, 0, 0.55);
  private workbenchCassette!: CassetteView;
  private workbenchCreatedReady = false;
  private workbenchReelTimer = 0;
  private draftBlobSeq = 0;

  // Camera rig state
  private station: CameraStation = 'shelf';
  private camPos = new THREE.Vector3(0, 5.4, 12.6);
  private camTarget = new THREE.Vector3(0, 5.1, -1.75);
  private camStartPos = new THREE.Vector3();
  private camStartTarget = new THREE.Vector3();
  private camGoalPos = new THREE.Vector3();
  private camGoalTarget = new THREE.Vector3();
  private camTween = 1.0;
  private camTweenDur = 0.92;
  private pointerNdc = new THREE.Vector2(0, 0);
  private smoothParallax = new THREE.Vector2(0, 0);

  private dustPoints: THREE.Points | null = null;
  private sunbeamMats: Array<{ mat: THREE.ShaderMaterial; baseOpacity: number }> = [];
  private goboMats: Array<{ mat: THREE.ShaderMaterial; baseOpacity: number }> = [];
  private windowSkyMat!: THREE.ShaderMaterial;
  private windowGlassMat!: THREE.ShaderMaterial;
  private coffeeSteamMat: THREE.ShaderMaterial | null = null;

  // Dynamic room lights controlled by Time-of-Day / Weather mood
  private hemiLight!: THREE.HemisphereLight;
  private sunDirLight!: THREE.DirectionalLight;
  private windowGlowLight!: THREE.PointLight;
  private keySpotLight!: THREE.SpotLight;
  private frontFillLight!: THREE.DirectionalLight;
  private lampLight!: THREE.PointLight;
  private overheadLampSpot!: THREE.SpotLight;
  private overheadLampGlow!: THREE.PointLight;
  private benchSpot!: THREE.SpotLight;
  private boxSpot!: THREE.SpotLight;

  // Overhead pendant lamp & desk lamp visual materials toggled by mood
  private overheadLampOn = false;
  private overheadLampGroup!: THREE.Group;
  private overheadLampHitGroup!: THREE.Group;
  private overheadInnerMat!: THREE.MeshStandardMaterial;
  private overheadBulbMat!: THREE.MeshBasicMaterial;
  private overheadConeMesh!: THREE.Mesh;
  private overheadConeMat!: THREE.ShaderMaterial;
  private pendantSwayAngle = 0;
  private pendantSwayVel = 0;
  private hoveringLamp = false;
  private deskLampShadeMat!: THREE.MeshStandardMaterial;
  private deskLampBulbMat!: THREE.MeshBasicMaterial;

  // Three.js EffectComposer post-processing (optional UnrealBloom + Kodak Film Grade)
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private filmPass: ShaderPass | null = null;
  private roomMood: RoomMood = 'golden';
  private roomBloomEnabled = false;
  private calm = false;
  private shadowDirtyFrames = 4;

  // Raycasting & pointer interaction
  private raycaster = new THREE.Raycaster();
  private hoveredCassette: CassetteView | null = null;
  private draggingCassette: CassetteView | null = null;
  private dragPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -0.8);
  private dragStartScreen = new THREE.Vector2();
  private didDragMove = false;

  private draggingKnob = false;
  private knobStartY = 0;
  private knobStartVol = 0.85;
  private currentVolume = 0.85;

  private draggingScreen = false;
  private lastScreenRippleMs = 0;

  private flights: FlightAnim[] = [];

  constructor(
    container: HTMLElement,
    isMobile: boolean,
    crtWidth: number,
    crtHeight: number,
    callbacks: StageCallbacks
  ) {
    this.container = container;
    this.isMobile = isMobile;
    this.callbacks = callbacks;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x2a241e);
    this.scene.fog = new THREE.Fog(0x26201a, 20, 42);

    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(42, w / Math.max(1, h), 0.1, 60);

    let creationReason = '';
    const makeCanvas = () => {
      const c = document.createElement('canvas');
      c.addEventListener('webglcontextcreationerror', (ev) => {
        const msg = (ev as WebGLContextEvent).statusMessage;
        if (msg) creationReason = msg;
      });
      return c;
    };

    try {
      this.renderer = new THREE.WebGLRenderer({
        canvas: makeCanvas(),
        antialias: true,
        powerPreference: 'default',
        failIfMajorPerformanceCaveat: false,
      });
    } catch {
      try {
        this.renderer = new THREE.WebGLRenderer({
          canvas: makeCanvas(),
          antialias: false,
          stencil: false,
          powerPreference: 'default',
          failIfMajorPerformanceCaveat: false,
        });
      } catch (err2) {
        const probe = makeCanvas();
        const hasGl2 = Boolean(probe.getContext('webgl2'));
        const hasGl1 = Boolean(probe.getContext('webgl'));
        const detail = creationReason ? ` (${creationReason})` : '';
        throw new Error(
          `${err2 instanceof Error ? err2.message : 'Error creating WebGL context.'}${detail} [webgl2=${hasGl2}, webgl1=${hasGl1}]`
        );
      }
    }
    this.renderer.domElement.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobile ? 1.25 : 1.5));
    this.renderer.setSize(w, h);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;
    this.renderer.shadowMap.enabled = !isMobile;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    // Cache static shop shadows instead of re-rendering the entire shadow map 60x/sec!
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;

    container.appendChild(this.renderer.domElement);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.36;
    pmrem.dispose();

    this.setupLights();
    this.buildShopEnvironment();
    this.buildSunlitWindow();
    this.buildPosterGallery();
    this.buildOpenBoxStage();
    this.buildWorkbenchCorner();

    // Counter-top wide bordered 3D TV / digital cassette player
    this.player = new PlayerRig(crtWidth, crtHeight, !isMobile);
    this.player.group.position.set(0, 0, 0.5);
    this.scene.add(this.player.group);

    if (!isMobile) {
      this.buildDustParticles();
    }

    this.setupPostProcessing(w, h);
    this.setRoomMood('golden');

    this.computeStationPose('shelf', this.camPos, this.camTarget);
    this.camGoalPos.copy(this.camPos);
    this.camGoalTarget.copy(this.camTarget);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camTarget);

    this.bindInput();
  }

  private setupPostProcessing(w: number, h: number): void {
    try {
      const composer = new EffectComposer(this.renderer);
      composer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25));
      composer.setSize(w, h);

      composer.addPass(new RenderPass(this.scene, this.camera));

      // Half-resolution selective HDR bloom (4x faster when toggled ON in Screen FX)
      const bloom = new UnrealBloomPass(
        new THREE.Vector2(Math.max(1, Math.floor(w * 0.5)), Math.max(1, Math.floor(h * 0.5))),
        this.isMobile ? 0.12 : 0.16,
        0.42,
        1.15
      );
      bloom.enabled = !this.isMobile && this.roomBloomEnabled;
      composer.addPass(bloom);
      this.bloomPass = bloom;

      composer.addPass(new OutputPass());

      const film = new ShaderPass(KodakFilmGradeShader);
      composer.addPass(film);
      this.filmPass = film;

      this.composer = composer;
    } catch {
      this.composer = null;
      this.bloomPass = null;
      this.filmPass = null;
    }
  }

  public requestShadowRefresh(frames = 2): void {
    this.shadowDirtyFrames = Math.max(this.shadowDirtyFrames, frames);
  }

  public setRoomBloom(enabled: boolean): void {
    this.roomBloomEnabled = enabled;
    if (this.bloomPass) {
      this.bloomPass.enabled = enabled && !this.calm;
    }
  }

  public isOverheadLampOn(): boolean {
    return this.overheadLampOn;
  }

  public toggleOverheadLamp(): boolean {
    this.overheadLampOn = !this.overheadLampOn;
    if (!this.calm) {
      this.pendantSwayVel += (this.overheadLampOn ? 1 : -1) * 0.42;
    }
    this.applyOverheadLampState();
    this.requestShadowRefresh(2);
    this.callbacks.onToggleLamp?.(this.overheadLampOn);
    return this.overheadLampOn;
  }

  private applyOverheadLampState(): void {
    const mood = this.roomMood;
    const on = this.overheadLampOn;

    if (on) {
      if (mood === 'golden') {
        this.overheadLampSpot.color.setHex(0xffc572);
        this.overheadLampSpot.intensity = 28;
        this.overheadLampGlow.color.setHex(0xffcc7e);
        this.overheadLampGlow.intensity = 10;
        if (this.overheadInnerMat) this.overheadInnerMat.emissiveIntensity = 1.1;
        if (this.overheadBulbMat) this.overheadBulbMat.color.setHex(0xfff0c8);
        if (this.overheadConeMesh) this.overheadConeMesh.visible = true;
        if (this.overheadConeMat) {
          this.overheadConeMat.uniforms.u_tint.value.setHex(0xffcc7c);
          this.overheadConeMat.uniforms.u_opacity.value = 0.06;
        }
      } else if (mood === 'rainy') {
        this.scene.environmentIntensity = 0.08;
        this.hemiLight.intensity = 0.12;
        this.overheadLampSpot.color.setHex(0xffb85e);
        this.overheadLampSpot.intensity = 52;
        this.overheadLampGlow.color.setHex(0xffc06a);
        this.overheadLampGlow.intensity = 18;
        if (this.overheadInnerMat) this.overheadInnerMat.emissiveIntensity = 1.5;
        if (this.overheadBulbMat) this.overheadBulbMat.color.setHex(0xfff0c8);
        if (this.overheadConeMesh) this.overheadConeMesh.visible = true;
        if (this.overheadConeMat) {
          this.overheadConeMat.uniforms.u_tint.value.setHex(0xffbe68);
          this.overheadConeMat.uniforms.u_opacity.value = 0.105;
        }
      } else {
        this.scene.environmentIntensity = 0.035;
        this.hemiLight.intensity = 0.065;
        this.overheadLampSpot.color.setHex(0xffaa44);
        this.overheadLampSpot.intensity = 66;
        this.overheadLampGlow.color.setHex(0xffb454);
        this.overheadLampGlow.intensity = 23;
        if (this.overheadInnerMat) this.overheadInnerMat.emissiveIntensity = 1.95;
        if (this.overheadBulbMat) this.overheadBulbMat.color.setHex(0xfff3ce);
        if (this.overheadConeMesh) this.overheadConeMesh.visible = true;
        if (this.overheadConeMat) {
          this.overheadConeMat.uniforms.u_tint.value.setHex(0xffb04a);
          this.overheadConeMat.uniforms.u_opacity.value = 0.165;
        }
      }
    } else {
      // Overhead pendant lamp OFF: in Rainy & Midnight, ONLY the CRT TV and window light the room!
      this.overheadLampSpot.intensity = 0;
      this.overheadLampGlow.intensity = 0;
      if (this.overheadInnerMat) this.overheadInnerMat.emissiveIntensity = 0;
      if (this.overheadBulbMat) {
        this.overheadBulbMat.color.setHex(mood === 'golden' ? 0x584f44 : 0x3b352e);
      }
      if (this.overheadConeMesh) this.overheadConeMesh.visible = false;
      if (this.overheadConeMat) this.overheadConeMat.uniforms.u_opacity.value = 0;

      if (mood === 'rainy') {
        this.scene.environmentIntensity = 0.05;
        this.hemiLight.intensity = 0.075;
      } else if (mood === 'midnight') {
        this.scene.environmentIntensity = 0.02;
        this.hemiLight.intensity = 0.032;
      }
    }
  }

  public setRoomMood(mood: RoomMood): void {
    this.roomMood = mood;
    this.overheadLampOn = mood !== 'golden';
    this.requestShadowRefresh(3);
    const moodIdx = mood === 'golden' ? 0 : mood === 'rainy' ? 1 : 2;
    if (this.windowSkyMat) this.windowSkyMat.uniforms.u_mood.value = moodIdx;
    if (this.windowGlassMat) {
      this.windowGlassMat.uniforms.u_rain.value = mood === 'rainy' ? 1.0 : 0.0;
    }
    if (this.filmPass) {
      this.filmPass.uniforms.u_mood.value = moodIdx;
    }

    if (mood === 'golden') {
      // Daytime: sunlit window + natural daylight gallery fill; overhead pendant lamp defaults OFF
      this.scene.environmentIntensity = 0.36;
      this.hemiLight.color.setHex(0xffe9c8);
      this.hemiLight.groundColor.setHex(0x36281c);
      this.hemiLight.intensity = 0.66;
      this.sunDirLight.color.setHex(0xffcb78);
      this.sunDirLight.intensity = 2.35;
      this.windowGlowLight.color.setHex(0xffd68c);
      this.windowGlowLight.intensity = 22;
      this.keySpotLight.intensity = 22;
      this.frontFillLight.intensity = 0.34;
      this.lampLight.intensity = 4.5;

      // Desk lamp subtle warm accent in daytime
      if (this.deskLampShadeMat) this.deskLampShadeMat.emissiveIntensity = 0.35;
      if (this.deskLampBulbMat) this.deskLampBulbMat.color.setHex(0xffe6b8);

      // Off-screen close-up stations
      this.benchSpot.color.setHex(0xffe6bd);
      this.benchSpot.intensity = 26;
      this.boxSpot.color.setHex(0xffe3b3);
      this.boxSpot.intensity = 32;

      for (const b of this.sunbeamMats) {
        b.mat.uniforms.u_tint.value.setHex(0xffe09e);
        b.mat.uniforms.u_opacity.value = b.baseOpacity;
      }
      for (const g of this.goboMats) {
        g.mat.uniforms.u_tint.value.setHex(0xffd78e);
        g.mat.uniforms.u_opacity.value = g.baseOpacity;
      }
    } else if (mood === 'rainy') {
      // Rainy: ONLY the warm overhead pendant lamp (when on) + CRT TV + cool rainy window light the shop
      this.scene.environmentIntensity = 0.08;
      this.hemiLight.color.setHex(0x7c97ab);
      this.hemiLight.groundColor.setHex(0x1f1710);
      this.hemiLight.intensity = 0.12;
      this.sunDirLight.color.setHex(0x93b2cc);
      this.sunDirLight.intensity = 0.68;
      this.windowGlowLight.color.setHex(0x9fc0d8);
      this.windowGlowLight.intensity = 11;

      // All other interior lights OFF
      this.keySpotLight.intensity = 0;
      this.frontFillLight.intensity = 0;
      this.lampLight.intensity = 0;
      if (this.deskLampShadeMat) this.deskLampShadeMat.emissiveIntensity = 0;
      if (this.deskLampBulbMat) this.deskLampBulbMat.color.setHex(0x4b443a);

      this.benchSpot.color.setHex(0xffbc68);
      this.benchSpot.intensity = 18;
      this.boxSpot.color.setHex(0xffbc68);
      this.boxSpot.intensity = 22;

      for (const b of this.sunbeamMats) {
        b.mat.uniforms.u_tint.value.setHex(0xaec6d9);
        b.mat.uniforms.u_opacity.value = b.baseOpacity * 0.16;
      }
      for (const g of this.goboMats) {
        g.mat.uniforms.u_opacity.value = 0.0;
      }
    } else {
      // Midnight: ONLY the warm overhead pendant lamp (when on) + CRT TV + moonlit window light the shop
      this.scene.environmentIntensity = 0.035;
      this.hemiLight.color.setHex(0x364a78);
      this.hemiLight.groundColor.setHex(0x140e0a);
      this.hemiLight.intensity = 0.065;
      this.sunDirLight.color.setHex(0x6483c4);
      this.sunDirLight.intensity = 0.38;
      this.windowGlowLight.color.setHex(0x6b8fd4);
      this.windowGlowLight.intensity = 8.0;

      // All other interior lights OFF
      this.keySpotLight.intensity = 0;
      this.frontFillLight.intensity = 0;
      this.lampLight.intensity = 0;
      if (this.deskLampShadeMat) this.deskLampShadeMat.emissiveIntensity = 0;
      if (this.deskLampBulbMat) this.deskLampBulbMat.color.setHex(0x3e3830);

      this.benchSpot.color.setHex(0xffb458);
      this.benchSpot.intensity = 16;
      this.boxSpot.color.setHex(0xffb458);
      this.boxSpot.intensity = 20;

      for (const b of this.sunbeamMats) {
        b.mat.uniforms.u_tint.value.setHex(0x88a8e8);
        b.mat.uniforms.u_opacity.value = b.baseOpacity * 0.24;
      }
      for (const g of this.goboMats) {
        g.mat.uniforms.u_tint.value.setHex(0x7e9ee0);
        g.mat.uniforms.u_opacity.value = g.baseOpacity * 0.30;
      }
    }

    this.applyOverheadLampState();
  }

  private setupLights(): void {
    // Cozy warm-shadowed gallery ambient fill so golden window sunshine pops dramatically
    this.hemiLight = new THREE.HemisphereLight(0xffe9c8, 0x36281c, 0.66);
    this.scene.add(this.hemiLight);

    // Golden-hour afternoon sun pouring diagonally right-to-left from the shop window
    this.sunDirLight = new THREE.DirectionalLight(0xffcb78, 2.35);
    this.sunDirLight.position.set(11.8, 10.2, 3.8);
    this.sunDirLight.target.position.set(-1.5, 3.2, -1.8);
    if (!this.isMobile) {
      this.sunDirLight.castShadow = true;
      this.sunDirLight.shadow.mapSize.set(1024, 1024);
      this.sunDirLight.shadow.camera.left = -10;
      this.sunDirLight.shadow.camera.right = 10;
      this.sunDirLight.shadow.camera.top = 10;
      this.sunDirLight.shadow.camera.bottom = -4;
      this.sunDirLight.shadow.bias = -0.0006;
    }
    this.scene.add(this.sunDirLight);
    this.scene.add(this.sunDirLight.target);

    // Warm golden bounce glow right inside the sunlit window recess
    this.windowGlowLight = new THREE.PointLight(0xffd68c, 22, 16, 1.45);
    this.windowGlowLight.position.set(7.65, 6.25, -1.30);
    this.scene.add(this.windowGlowLight);

    // Overhead warm gallery track spotlight illuminating the posters & cassette shelves
    this.keySpotLight = new THREE.SpotLight(0xffe4bc, 22, 26, Math.PI / 2.4, 0.58, 1.25);
    this.keySpotLight.position.set(-1.4, 10.2, 4.8);
    this.keySpotLight.target.position.set(-0.8, 5.4, -1.8);
    this.scene.add(this.keySpotLight);
    this.scene.add(this.keySpotLight.target);

    // Soft front directional fill
    this.frontFillLight = new THREE.DirectionalLight(0xfff1dc, 0.34);
    this.frontFillLight.position.set(-4.5, 5.2, 7.5);
    this.scene.add(this.frontFillLight);

    // Warm overhead pendant lamp (OFF during golden daytime; ON as sole interior light in Rainy & Midnight)
    this.overheadLampSpot = new THREE.SpotLight(0xffb454, 0, 26, Math.PI / 2.05, 0.72, 1.1);
    this.overheadLampSpot.position.set(0, 9.52, -0.42);
    this.overheadLampSpot.target.position.set(0, 4.2, -1.45);
    this.scene.add(this.overheadLampSpot);
    this.scene.add(this.overheadLampSpot.target);

    // Warm close radial tungsten bounce right beneath the pendant dome (lights upper posters & top shelf)
    this.overheadLampGlow = new THREE.PointLight(0xffbe66, 0, 14, 1.45);
    this.overheadLampGlow.position.set(0, 9.18, -0.25);
    this.scene.add(this.overheadLampGlow);

    // Warm desk lamp light between TV and workbench (daytime accent only; OFF in Rainy & Midnight)
    this.lampLight = new THREE.PointLight(0xffbc68, 4.5, 11, 1.7);
    this.lampLight.position.set(4.15, 2.1, 0.45);
    this.scene.add(this.lampLight);

    // Dedicated warm spotlight over the Make-a-Tape workbench corner (tight cone, zero bleed to main shelf)
    this.benchSpot = new THREE.SpotLight(0xffe6bd, 26, 11, Math.PI / 4.2, 0.55, 1.3);
    this.benchSpot.position.set(10.1, 5.8, 3.0);
    this.benchSpot.target.position.set(10.1, 0.6, 0.5);
    this.scene.add(this.benchSpot);
    this.scene.add(this.benchSpot.target);

    // Dedicated warm spotlight over the 3D Open Box close-up station on the left (tight cone, zero bleed)
    this.boxSpot = new THREE.SpotLight(0xffe3b3, 32, 11, Math.PI / 4.0, 0.55, 1.25);
    this.boxSpot.position.set(-10.8, 5.9, 3.4);
    this.boxSpot.target.position.set(-11.2, 0.65, 0.55);
    this.scene.add(this.boxSpot);
    this.scene.add(this.boxSpot.target);
  }

  private buildShopEnvironment(): void {
    const castShadows = !this.isMobile;

    // 1. Rich hand-troweled limewash Venetian plaster back wall with subtle bump relief
    const wallMat = new THREE.MeshStandardMaterial({
      map: createGalleryWallTexture(),
      bumpMap: createPlasterBumpTexture(),
      bumpScale: 0.032,
      roughness: 0.9,
      metalness: 0.01,
    });
    const backWall = new THREE.Mesh(new THREE.PlaneGeometry(46, 15), wallMat);
    backWall.position.set(0, 5.6, -2.45);
    backWall.receiveShadow = castShadows;
    this.scene.add(backWall);

    // 2. Exposed raw architectural concrete ceiling beam across the top
    const concreteMat = new THREE.MeshStandardMaterial({
      map: createConcreteBeamTexture(),
      roughness: 0.88,
      metalness: 0.02,
    });
    const ceilingBeam = new THREE.Mesh(
      new THREE.BoxGeometry(46, 1.35, 2.4),
      concreteMat
    );
    ceilingBeam.position.set(0, 11.12, -1.45);
    ceilingBeam.receiveShadow = castShadows;
    this.scene.add(ceilingBeam);

    // Gallery track-lighting rail & studio heads tucked beneath the concrete beam
    const trackMetalMat = new THREE.MeshStandardMaterial({
      color: 0x201e1c,
      roughness: 0.4,
      metalness: 0.65,
    });
    const trackRail = new THREE.Mesh(
      new THREE.BoxGeometry(16.5, 0.06, 0.08),
      trackMetalMat
    );
    trackRail.position.set(-0.2, 10.38, -0.78);
    this.scene.add(trackRail);

    const headGeo = new THREE.CylinderGeometry(0.07, 0.09, 0.24, 12);
    for (const tx of [-5.8, -3.0, -0.2, 2.6, 5.2]) {
      const head = new THREE.Mesh(headGeo, trackMetalMat);
      head.position.set(tx, 10.22, -0.78);
      head.rotation.x = 0.42;
      this.scene.add(head);
    }

    // 2b. Vintage Overhead Pendant Lamp hanging from the center of the concrete ceiling beam
    // Clickable to switch ON/OFF! (Defaults OFF in Golden Day; ON in Rainy & Midnight)
    const pendantGroup = new THREE.Group();
    pendantGroup.position.set(0, 10.445, -0.55);
    this.scene.add(pendantGroup);
    this.overheadLampGroup = pendantGroup;

    // Clickable solid lamp parts + brass pull-chain (excludes volumetric glow cone so cone never blocks clicks)
    const hitGroup = new THREE.Group();
    hitGroup.userData.overheadLamp = true;
    pendantGroup.add(hitGroup);
    this.overheadLampHitGroup = hitGroup;

    const pendantBrassMat = new THREE.MeshStandardMaterial({
      color: 0xc99a50,
      roughness: 0.3,
      metalness: 0.82,
    });
    const pendantCordMat = new THREE.MeshStandardMaterial({
      color: 0x1b1815,
      roughness: 0.85,
      metalness: 0.08,
    });
    const pendantOuterMat = new THREE.MeshStandardMaterial({
      color: 0x221d18,
      roughness: 0.36,
      metalness: 0.52,
      side: THREE.FrontSide,
    });
    this.overheadInnerMat = new THREE.MeshStandardMaterial({
      color: 0xf6e6c8,
      emissive: new THREE.Color(0xffa438),
      emissiveIntensity: 0,
      roughness: 0.45,
      metalness: 0.05,
      side: THREE.BackSide,
    });
    this.overheadBulbMat = new THREE.MeshBasicMaterial({
      color: 0x584f44,
    });

    // Ceiling brass canopy flush against concrete beam
    const canopy = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.21, 0.08, 22),
      pendantBrassMat
    );
    canopy.position.y = -0.04;
    hitGroup.add(canopy);

    // Braided cord
    const cord = new THREE.Mesh(
      new THREE.CylinderGeometry(0.018, 0.018, 0.42, 10),
      pendantCordMat
    );
    cord.position.y = -0.25;
    hitGroup.add(cord);

    // Brass socket neck above dome
    const neck = new THREE.Mesh(
      new THREE.CylinderGeometry(0.08, 0.145, 0.15, 20),
      pendantBrassMat
    );
    neck.position.y = -0.47;
    hitGroup.add(neck);

    // Smooth curved vintage dome profile (outer dark enamel + inner glowing cream reflector)
    const domePts = [
      new THREE.Vector2(0.13, -0.49),
      new THREE.Vector2(0.24, -0.52),
      new THREE.Vector2(0.38, -0.58),
      new THREE.Vector2(0.51, -0.67),
      new THREE.Vector2(0.60, -0.78),
      new THREE.Vector2(0.66, -0.88),
    ];
    const outerDome = new THREE.Mesh(
      new THREE.LatheGeometry(domePts, 32),
      pendantOuterMat
    );
    outerDome.castShadow = castShadows;
    hitGroup.add(outerDome);

    const innerDomePts = domePts.map(
      (p) => new THREE.Vector2(Math.max(0.08, p.x - 0.014), p.y - 0.006)
    );
    const innerDome = new THREE.Mesh(
      new THREE.LatheGeometry(innerDomePts, 32),
      this.overheadInnerMat
    );
    hitGroup.add(innerDome);

    // Spun-brass bottom rim trim ring
    const lipRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.66, 0.016, 10, 36),
      pendantBrassMat
    );
    lipRing.rotation.x = Math.PI / 2;
    lipRing.position.y = -0.88;
    hitGroup.add(lipRing);

    // Vintage Edison teardrop filament bulb tucked beneath dome
    const edisonBulb = new THREE.Mesh(
      new THREE.SphereGeometry(0.115, 16, 16),
      this.overheadBulbMat
    );
    edisonBulb.scale.set(1, 1.24, 1);
    edisonBulb.position.y = -0.84;
    hitGroup.add(edisonBulb);

    // Tactile brass pull-chain & weighted acorn fob hanging beside the bulb
    const pullChain = new THREE.Mesh(
      new THREE.CylinderGeometry(0.009, 0.009, 0.44, 8),
      pendantBrassMat
    );
    pullChain.position.set(0.32, -1.04, 0.14);
    hitGroup.add(pullChain);

    const pullFob = new THREE.Mesh(
      new THREE.SphereGeometry(0.042, 12, 12),
      pendantBrassMat
    );
    pullFob.scale.set(1, 1.38, 1);
    pullFob.position.set(0.32, -1.27, 0.14);
    hitGroup.add(pullFob);

    // Invisible generous click target hugging the lamp dome & pull-chain so toggling is effortless
    const lampCollider = new THREE.Mesh(
      new THREE.CylinderGeometry(0.76, 0.78, 1.05, 16),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    lampCollider.position.y = -0.86;
    hitGroup.add(lampCollider);

    // Soft additive warm volumetric light cone under the dome (visible when ON)
    this.overheadConeMat = createPendantConeShader();
    this.overheadConeMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.56, 4.35, 6.8, 32, 1, true),
      this.overheadConeMat
    );
    this.overheadConeMesh.position.y = -0.88 - 3.4;
    this.overheadConeMesh.visible = false;
    pendantGroup.add(this.overheadConeMesh);

    // 3. Warm honey-oak wainscoting / lower wall paneling & dado rail behind counter
    const woodBump = createWoodBumpTexture();
    const oakMat = new THREE.MeshStandardMaterial({
      map: createWoodTexture('oak'),
      bumpMap: woodBump,
      bumpScale: 0.014,
      roughness: 0.52,
      metalness: 0.04,
    });
    const darkWoodMat = new THREE.MeshStandardMaterial({
      map: createWoodTexture('dark'),
      roughness: 0.72,
      metalness: 0.04,
    });
    const walnutMat = new THREE.MeshStandardMaterial({
      map: createWoodTexture('walnut'),
      roughness: 0.58,
      metalness: 0.04,
    });

    const wainscotPanel = new THREE.Mesh(
      new THREE.BoxGeometry(46, 2.55, 0.08),
      oakMat
    );
    wainscotPanel.position.set(0, 1.15, -2.41);
    wainscotPanel.receiveShadow = castShadows;
    this.scene.add(wainscotPanel);

    // Subtle vertical architectural beadboard battens on the wainscoting
    const battenGeo = new THREE.BoxGeometry(0.045, 2.48, 0.04);
    for (let bx = -18.0; bx <= 18.0; bx += 0.95) {
      const batten = new THREE.Mesh(battenGeo, walnutMat);
      batten.position.set(bx, 1.15, -2.36);
      this.scene.add(batten);
    }

    // Crisp protruding oak baseboard sealing the lower counter/wall seam
    const baseboard = new THREE.Mesh(
      new THREE.BoxGeometry(46, 0.22, 0.16),
      walnutMat
    );
    baseboard.position.set(0, 0.05, -2.35);
    this.scene.add(baseboard);

    // Crisp protruding oak dado/chair-rail cap along y = 2.40
    const dadoRail = new THREE.Mesh(
      new THREE.BoxGeometry(46, 0.11, 0.18),
      oakMat
    );
    dadoRail.position.set(0, 2.41, -2.36);
    dadoRail.castShadow = castShadows;
    dadoRail.receiveShadow = castShadows;
    this.scene.add(dadoRail);

    // 4. Warm blonde/honey oak floating shelves (4 rows: Playlist Boxes, My Tapes, Side B, Side A)

    const shelfW = 7.6;
    const shelfDepth = 0.88;
    const shelfZ = -1.92;

    // Subtle oak side uprights & clean floating planks
    const sideGeo = new THREE.BoxGeometry(0.14, 4.45, shelfDepth);
    for (const sx of [-shelfW * 0.5, shelfW * 0.5]) {
      const side = new THREE.Mesh(sideGeo, oakMat);
      side.position.set(sx, 6.08, shelfZ);
      side.castShadow = castShadows;
      side.receiveShadow = castShadows;
      this.scene.add(side);
    }

    // 4 rows: y = 4.10 (PLAYLIST BOXES), 5.18 (MY TAPES), 6.22 (SIDE B), 7.26 (SIDE A) + top cap 8.22
    const plankGeo = new THREE.BoxGeometry(shelfW + 0.16, 0.11, shelfDepth + 0.08);
    const rowY = [4.10, 5.18, 6.22, 7.26, 8.22];
    const rowLabels = [
      'PLAYLIST BOXES',
      'MY TAPES',
      'VIENNA · SIDE B',
      'VIENNA · SIDE A',
    ];

    rowY.forEach((y, idx) => {
      const plank = new THREE.Mesh(plankGeo, oakMat);
      plank.position.set(0, y, shelfZ + 0.03);
      plank.castShadow = castShadows;
      plank.receiveShadow = castShadows;
      this.scene.add(plank);

      if (idx < 4) {
        const tag = new THREE.Mesh(
          new THREE.PlaneGeometry(1.18, 0.2),
          new THREE.MeshStandardMaterial({
            map: createShelfTagTexture(rowLabels[idx]),
            roughness: 0.85,
          })
        );
        tag.position.set(-shelfW * 0.5 + 0.82, y - 0.005, shelfZ + shelfDepth * 0.5 + 0.075);
        this.scene.add(tag);
      }
    });

    // 5. Long honey-oak shop counter spanning Open Box Corner, Listening Counter, AND Make-a-Tape Corner
    const counterMat = new THREE.MeshStandardMaterial({
      map: createWoodTexture('counter'),
      bumpMap: woodBump,
      bumpScale: 0.015,
      roughness: 0.46,
      metalness: 0.05,
    });
    const counterTop = new THREE.Mesh(
      new THREE.BoxGeometry(42, 0.24, 4.4),
      counterMat
    );
    counterTop.position.set(0, -0.12, 0.55);
    counterTop.receiveShadow = castShadows;
    this.scene.add(counterTop);

    const counterBody = new THREE.Mesh(
      new THREE.BoxGeometry(41.6, 3.2, 4.0),
      darkWoodMat
    );
    counterBody.position.set(0, -1.84, 0.55);
    this.scene.add(counterBody);

    // 6. Warm brass desk lamp between TV and workbench corner
    const lampGroup = new THREE.Group();
    lampGroup.position.set(4.15, 0, 0.3);
    this.scene.add(lampGroup);

    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xcfa055,
      roughness: 0.28,
      metalness: 0.82,
    });
    this.deskLampShadeMat = new THREE.MeshStandardMaterial({
      color: 0x1d5b40,
      emissive: new THREE.Color(0x163826),
      emissiveIntensity: 0.35,
      roughness: 0.35,
      metalness: 0.1,
    });

    const lampBase = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.36, 0.12, 24), brassMat);
    lampBase.position.y = 0.06;
    lampGroup.add(lampBase);

    const lampStem = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 2.0, 14), brassMat);
    lampStem.position.y = 1.06;
    lampGroup.add(lampStem);

    const lampShade = new THREE.Mesh(
      new THREE.ConeGeometry(0.52, 0.44, 24, 1, true),
      this.deskLampShadeMat
    );
    lampShade.position.set(-0.06, 2.1, 0.05);
    lampShade.rotation.z = 0.12;
    lampGroup.add(lampShade);

    this.deskLampBulbMat = new THREE.MeshBasicMaterial({ color: 0xffe6b8 });
    const bulb = new THREE.Mesh(
      new THREE.SphereGeometry(0.1, 14, 14),
      this.deskLampBulbMat
    );
    bulb.position.set(-0.06, 1.98, 0.05);
    lampGroup.add(bulb);

    // 7. Cozy handmade ceramic coffee mug with live animated GLSL steam wisps beside the lamp!
    const mugGroup = new THREE.Group();
    mugGroup.position.set(3.22, 0, 1.12);
    this.scene.add(mugGroup);

    const coaster = new THREE.Mesh(
      new THREE.CylinderGeometry(0.24, 0.24, 0.025, 20),
      new THREE.MeshStandardMaterial({ color: 0x8f633a, roughness: 0.88 })
    );
    coaster.position.y = 0.012;
    mugGroup.add(coaster);

    const ceramicMat = new THREE.MeshStandardMaterial({
      color: 0xf1e8d6,
      roughness: 0.34,
      metalness: 0.04,
    });
    const mugBody = new THREE.Mesh(
      new THREE.CylinderGeometry(0.17, 0.15, 0.34, 22),
      ceramicMat
    );
    mugBody.position.y = 0.19;
    mugBody.castShadow = castShadows;
    mugGroup.add(mugBody);

    const coffeeSurface = new THREE.Mesh(
      new THREE.CircleGeometry(0.145, 20),
      new THREE.MeshStandardMaterial({ color: 0x24140a, roughness: 0.14, metalness: 0.08 })
    );
    coffeeSurface.rotation.x = -Math.PI / 2;
    coffeeSurface.position.y = 0.33;
    mugGroup.add(coffeeSurface);

    const mugHandle = new THREE.Mesh(
      new THREE.TorusGeometry(0.095, 0.024, 10, 18, Math.PI * 1.15),
      ceramicMat
    );
    mugHandle.position.set(0.16, 0.20, 0);
    mugHandle.rotation.z = -Math.PI * 0.57;
    mugGroup.add(mugHandle);

    this.coffeeSteamMat = createCoffeeSteamShader();
    const steamPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(0.42, 0.72),
      this.coffeeSteamMat
    );
    steamPlane.position.set(0, 0.68, 0);
    mugGroup.add(steamPlane);
  }

  /**
   * Build the tall sunlit multi-pane boutique shop window on the right gallery wall
   * with live GLSL Time-of-Day/Weather sky shader, sliding raindrop glass shader,
   * swaying komorebi volumetric sunbeams, and animated dappled light gobos.
   */
  private buildSunlitWindow(): void {
    const castShadows = !this.isMobile;
    const winX = 7.72;
    const winY = 6.26;
    const winZ = -2.36;
    const winW = 2.38;
    const winH = 5.65;

    const winGroup = new THREE.Group();
    winGroup.position.set(winX, winY, winZ);
    this.scene.add(winGroup);

    const oakFrameMat = new THREE.MeshStandardMaterial({
      map: createWoodTexture('oak'),
      bumpMap: createWoodBumpTexture(),
      bumpScale: 0.014,
      roughness: 0.48,
      metalness: 0.04,
    });
    const mullionMat = new THREE.MeshStandardMaterial({
      color: 0x2b241d,
      roughness: 0.42,
      metalness: 0.42,
    });

    // Live GLSL Time-of-Day outdoor sky backdrop (Golden / Rainy / Midnight)
    this.windowSkyMat = createWindowSkyShader();
    const skyBackdrop = new THREE.Mesh(
      new THREE.PlaneGeometry(winW - 0.12, winH - 0.12),
      this.windowSkyMat
    );
    skyBackdrop.position.z = -0.05;
    winGroup.add(skyBackdrop);

    // Live GLSL window glass with animated sliding raindrops in Rainy mood + soft glass sheen
    this.windowGlassMat = createWindowGlassRainShader();
    const glassPane = new THREE.Mesh(
      new THREE.PlaneGeometry(winW - 0.14, winH - 0.14),
      this.windowGlassMat
    );
    glassPane.position.z = 0.05;
    winGroup.add(glassPane);

    // Deep oak outer window casing (top, bottom, left, right)
    const casingD = 0.34;
    const frameThick = 0.15;
    const topBar = new THREE.Mesh(
      new THREE.BoxGeometry(winW + 0.18, frameThick, casingD),
      oakFrameMat
    );
    topBar.position.set(0, winH * 0.5, 0.08);
    topBar.castShadow = castShadows;
    winGroup.add(topBar);

    const botBar = new THREE.Mesh(
      new THREE.BoxGeometry(winW + 0.14, frameThick, casingD),
      oakFrameMat
    );
    botBar.position.set(0, -winH * 0.5, 0.08);
    winGroup.add(botBar);

    const sideBarGeo = new THREE.BoxGeometry(frameThick, winH + 0.1, casingD);
    for (const sx of [-winW * 0.5, winW * 0.5]) {
      const side = new THREE.Mesh(sideBarGeo, oakFrameMat);
      side.position.set(sx, 0, 0.08);
      side.castShadow = castShadows;
      winGroup.add(side);
    }

    // Protruding warm sunlit wooden windowsill
    const sill = new THREE.Mesh(
      new THREE.BoxGeometry(winW + 0.42, 0.12, 0.52),
      oakFrameMat
    );
    sill.position.set(0, -winH * 0.5 - 0.05, 0.22);
    sill.castShadow = castShadows;
    sill.receiveShadow = castShadows;
    winGroup.add(sill);

    // Industrial dark-bronze 2x3 multi-pane mullions
    const vMullion = new THREE.Mesh(
      new THREE.BoxGeometry(0.055, winH - 0.12, 0.08),
      mullionMat
    );
    vMullion.position.set(0, 0, 0.08);
    winGroup.add(vMullion);

    for (const my of [-winH * 0.17, winH * 0.17]) {
      const hMullion = new THREE.Mesh(
        new THREE.BoxGeometry(winW - 0.12, 0.055, 0.08),
        mullionMat
      );
      hMullion.position.set(0, my, 0.08);
      winGroup.add(hMullion);
    }

    // Little backlit terracotta potted plant sitting on the sunlit wooden sill
    const potMat = new THREE.MeshStandardMaterial({ color: 0xc26e48, roughness: 0.78 });
    const pot = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.13, 0.28, 14),
      potMat
    );
    pot.position.set(-0.62, -winH * 0.5 + 0.15, 0.26);
    pot.castShadow = castShadows;
    winGroup.add(pot);

    const plantLeafMat = new THREE.MeshStandardMaterial({
      color: 0x4c8244,
      emissive: new THREE.Color(0x233818),
      emissiveIntensity: 0.35,
      roughness: 0.58,
      side: THREE.DoubleSide,
    });
    const frondGeo = new THREE.CircleGeometry(0.12, 7);
    for (let i = 0; i < 11; i++) {
      const angle = (i / 11) * Math.PI * 2;
      const frond = new THREE.Mesh(frondGeo, plantLeafMat);
      frond.position.set(
        -0.62 + Math.cos(angle) * 0.16,
        -winH * 0.5 + 0.34 + (i % 3) * 0.09,
        0.26 + Math.sin(angle) * 0.14
      );
      frond.rotation.set(0.45, angle, 0.3);
      frond.scale.set(0.7, 1.35, 1);
      winGroup.add(frond);
    }

    // ── Live GLSL Volumetric Sunbeams with Swaying Komorebi Leaf Shadows ──
    const beamSpecs = [
      { pos: [4.85, 5.15, -1.55], rot: [0.06, 0.16, -0.60], size: [3.4, 9.2], opacity: 0.28, additive: false },
      { pos: [3.75, 4.35, -0.65], rot: [0.08, 0.24, -0.62], size: [2.9, 10.2], opacity: 0.20, additive: false },
      { pos: [5.45, 5.65, -1.92], rot: [0.04, 0.12, -0.58], size: [2.5, 8.2], opacity: 0.28, additive: true },
    ];
    for (const bs of beamSpecs) {
      const mat = createVolumetricSunbeamShader(bs.opacity, bs.additive);
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(bs.size[0], bs.size[1]), mat);
      mesh.position.set(bs.pos[0], bs.pos[1], bs.pos[2]);
      mesh.rotation.set(bs.rot[0], bs.rot[1], bs.rot[2]);
      this.scene.add(mesh);
      this.sunbeamMats.push({ mat, baseOpacity: bs.opacity });
    }

    // ── Live GLSL Swaying Komorebi Window-Pane Light Projections on Plaster Wall & Oak Counter ──
    const wallGoboMat = createKomorebiGoboShader(0.28);
    const wallGobo = new THREE.Mesh(new THREE.PlaneGeometry(6.0, 5.8), wallGoboMat);
    wallGobo.position.set(2.95, 5.1, -2.422);
    this.scene.add(wallGobo);
    this.goboMats.push({ mat: wallGoboMat, baseOpacity: 0.28 });

    const counterGoboMat = createKomorebiGoboShader(0.26);
    const counterGobo = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 3.4), counterGoboMat);
    counterGobo.rotation.x = -Math.PI / 2;
    counterGobo.position.set(3.55, 0.014, 0.72);
    this.scene.add(counterGobo);
    this.goboMats.push({ mat: counterGoboMat, baseOpacity: 0.26 });
  }

  /**
   * Place 12 indie record-shop poster slots on the gallery plaster wall.
   * Automatically loads user-provided images from public/posters/poster-01.(jpg|png|webp) .. poster-12.
   */
  private buildPosterGallery(): void {
    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x1d1b19,
      roughness: 0.48,
      metalness: 0.15,
    });
    const shadowMat = new THREE.MeshBasicMaterial({
      map: createPosterShadowTexture(),
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
    });
    const loader = new THREE.TextureLoader();

    for (const spec of POSTER_SLOTS) {
      const placeholderTex = createPosterPlaceholderTexture(
        spec.slot,
        spec.accent,
        spec.bg,
        spec.hint
      );
      const posterMat = new THREE.MeshStandardMaterial({
        map: placeholderTex,
        roughness: 0.84,
        metalness: 0.02,
      });

      const posterGroup = new THREE.Group();
      posterGroup.position.set(spec.x, spec.y, -2.41);
      // Slight handmade wall-hang imperfection for unframed posters
      if (!spec.framed) {
        posterGroup.rotation.z = ((spec.slot % 5) - 2) * 0.008;
      }

      // Soft physical wall drop shadow offset gently opposite the window sunlight
      const dropShadow = new THREE.Mesh(
        new THREE.PlaneGeometry(spec.w + 0.24, spec.h + 0.24),
        shadowMat
      );
      dropShadow.position.set(-0.055, -0.055, -0.025);
      posterGroup.add(dropShadow);

      if (spec.framed) {
        const frame = new THREE.Mesh(
          new THREE.BoxGeometry(spec.w + 0.14, spec.h + 0.14, 0.05),
          frameMat
        );
        frame.position.z = -0.015;
        posterGroup.add(frame);
      }

      const print = new THREE.Mesh(new THREE.PlaneGeometry(spec.w, spec.h), posterMat);
      print.position.z = 0.014;
      posterGroup.add(print);
      this.scene.add(posterGroup);

      // Load user's album cover poster asset directly (with numbered poster-XX fallback)
      const num = String(spec.slot).padStart(2, '0');
      void this.tryLoadPosterAsset(spec.file, num, loader, posterMat);
    }
  }

  private async tryLoadPosterAsset(
    directFile: string,
    num: string,
    loader: THREE.TextureLoader,
    mat: THREE.MeshStandardMaterial
  ): Promise<void> {
    const candidates = [
      `./posters/${encodeURIComponent(directFile)}`,
      `./posters/poster-${num}.jpg`,
      `./posters/poster-${num}.jpeg`,
      `./posters/poster-${num}.png`,
      `./posters/poster-${num}.webp`,
    ];
    for (const url of candidates) {
      try {
        const head = await fetch(url, { method: 'HEAD' });
        const ct = head.headers.get('content-type') ?? '';
        if (head.ok && ct.startsWith('image/')) {
          loader.load(url, (tex) => {
            tex.colorSpace = THREE.SRGBColorSpace;
            tex.anisotropy = 4;
            mat.map?.dispose();
            mat.map = tex;
            mat.needsUpdate = true;
          });
          return;
        }
      } catch {
        // try next candidate
      }
    }
  }

  /**
   * Build the dedicated 3D "Open Box" close-up chest on the left counter.
   * Shows the large vintage burned-wood cassette chest open at an elevated 3/4 angle
   * with 2 rows x 5 slots (10 max capacity) holding real interactive 3D cassettes inside!
   */
  private buildOpenBoxStage(): void {
    const castShadows = !this.isMobile;
    const W = 3.60;
    const baseH = 0.88;
    const D = 1.68;
    const wallT = 0.11;
    const lidH = 0.24;

    this.openBoxGroup.position.copy(this.boxStageOrigin);
    this.openBoxGroup.rotation.y = 0.12;
    this.scene.add(this.openBoxGroup);

    const torchedMat = new THREE.MeshStandardMaterial({
      map: createWoodTexture('torched'),
      bumpMap: createWoodBumpTexture(),
      bumpScale: 0.02,
      roughness: 0.54,
      metalness: 0.05,
    });
    const interiorMat = new THREE.MeshStandardMaterial({
      color: 0x382012,
      roughness: 0.78,
      metalness: 0.03,
    });
    const feltMat = new THREE.MeshStandardMaterial({
      color: 0x221712,
      roughness: 0.94,
    });
    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xc2984c,
      roughness: 0.32,
      metalness: 0.84,
    });

    const add = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      x: number,
      y: number,
      z: number,
      parent: THREE.Object3D = this.openBoxGroup
    ) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.castShadow = castShadows;
      m.receiveShadow = castShadows;
      parent.add(m);
      return m;
    };

    // Floor & dark velvet inner liner
    add(new THREE.BoxGeometry(W, wallT, D), torchedMat, 0, wallT * 0.5, 0);
    add(
      new THREE.BoxGeometry(W - wallT * 2.1, 0.02, D - wallT * 2.1),
      feltMat,
      0,
      wallT + 0.01,
      0
    );

    // 4 outer wooden walls (front slightly lower for even better cassette visibility)
    add(
      new THREE.BoxGeometry(W, baseH * 0.72, wallT),
      torchedMat,
      0,
      baseH * 0.36,
      D * 0.5 - wallT * 0.5
    );
    add(
      new THREE.BoxGeometry(W, baseH, wallT),
      torchedMat,
      0,
      baseH * 0.5,
      -D * 0.5 + wallT * 0.5
    );
    add(
      new THREE.BoxGeometry(wallT, baseH, D - wallT * 2),
      torchedMat,
      -W * 0.5 + wallT * 0.5,
      baseH * 0.5,
      0
    );
    add(
      new THREE.BoxGeometry(wallT, baseH, D - wallT * 2),
      torchedMat,
      W * 0.5 - wallT * 0.5,
      baseH * 0.5,
      0
    );

    // Center interior wooden divider separating Back Row (slots 1-5) & Front Row (slots 6-10)
    add(
      new THREE.BoxGeometry(W - wallT * 2, baseH * 0.66, 0.06),
      interiorMat,
      0,
      baseH * 0.36,
      0
    );

    // 10 recessed slot dividers (4 thin wooden partition ribs per row -> 5 crisp slots x 2 rows)
    const innerW = W - wallT * 2 - 0.06;
    const stepX = innerW / 5;
    for (let i = 1; i < 5; i++) {
      const sx = -innerW * 0.5 + i * stepX;
      for (const rz of [-D * 0.24, D * 0.24]) {
        add(
          new THREE.BoxGeometry(0.025, 0.22, D * 0.42),
          interiorMat,
          sx,
          wallT + 0.11,
          rz
        );
      }
    }

    // 4 antique brass corner brackets
    const cornerGeo = new THREE.BoxGeometry(0.22, 0.22, 0.22);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        add(
          cornerGeo,
          brassMat,
          sx * (W * 0.5 - 0.06),
          0.11,
          sz * (D * 0.5 - 0.06)
        );
      }
    }

    // Front brass latch clasp & hinged ring
    add(
      new THREE.BoxGeometry(0.32, 0.26, 0.06),
      brassMat,
      0,
      baseH * 0.56,
      D * 0.5 + 0.025
    );
    add(
      new THREE.TorusGeometry(0.085, 0.02, 10, 20),
      brassMat,
      0,
      baseH * 0.42,
      D * 0.5 + 0.045
    );

    // Handwritten Caveat paper name tag on front face (offset left of brass clasp)
    this.openBoxTagCanvas = document.createElement('canvas');
    drawBoxNameTagCanvas(this.openBoxTagCanvas, 'Playlist Box', 0, false);
    this.openBoxTagTexture = new THREE.CanvasTexture(this.openBoxTagCanvas);
    this.openBoxTagTexture.colorSpace = THREE.SRGBColorSpace;
    this.openBoxTagTexture.anisotropy = 4;

    const tagMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1.18, 0.39),
      new THREE.MeshStandardMaterial({
        map: this.openBoxTagTexture,
        roughness: 0.85,
        metalness: 0.02,
      })
    );
    tagMesh.position.set(-0.92, baseH * 0.38, D * 0.5 + 0.015);
    tagMesh.rotation.z = -0.02;
    this.openBoxGroup.add(tagMesh);

    // Hinged Torched-Wood Lid (pivots along back-top edge, swings open to showcase interior!)
    this.openBoxLidPivot.position.set(0, baseH, -D * 0.5);
    this.openBoxGroup.add(this.openBoxLidPivot);

    add(
      new THREE.BoxGeometry(W + 0.04, wallT * 0.9, D + 0.04),
      torchedMat,
      0,
      lidH - wallT * 0.45,
      D * 0.5,
      this.openBoxLidPivot
    );
    add(
      new THREE.BoxGeometry(W + 0.04, lidH, wallT * 0.85),
      torchedMat,
      0,
      lidH * 0.5,
      D - wallT * 0.4,
      this.openBoxLidPivot
    );
    add(
      new THREE.BoxGeometry(W + 0.04, lidH, wallT * 0.85),
      torchedMat,
      0,
      lidH * 0.5,
      wallT * 0.4,
      this.openBoxLidPivot
    );
    add(
      new THREE.BoxGeometry(wallT * 0.85, lidH, D),
      torchedMat,
      -W * 0.5,
      lidH * 0.5,
      D * 0.5,
      this.openBoxLidPivot
    );
    add(
      new THREE.BoxGeometry(wallT * 0.85, lidH, D),
      torchedMat,
      W * 0.5,
      lidH * 0.5,
      D * 0.5,
      this.openBoxLidPivot
    );
    // Brass lid top catch & 2 rear hinges
    add(
      new THREE.BoxGeometry(0.28, 0.1, 0.06),
      brassMat,
      0,
      0.06,
      D + 0.03,
      this.openBoxLidPivot
    );
    for (const hx of [-0.95, 0.95]) {
      add(new THREE.BoxGeometry(0.24, 0.12, 0.07), brassMat, hx, 0, -0.02, this.openBoxLidPivot);
    }

    // Group holding the real 3D cassettes standing inside the opened box
    this.openBoxGroup.add(this.openBoxTapesGroup);
  }

  /**
   * Populate the 3D Open Box chest with up to 10 real interactive 3D cassettes (2 rows x 5 slots).
   */
  public syncOpenBoxScene(box: PlaylistBox | null, allTapes: TapeItem[]): void {
    // Dispose previous open-box 3D cassettes
    for (const entry of this.openBoxCassettes) {
      this.openBoxTapesGroup.remove(entry.view.group);
      entry.view.dispose();
    }
    this.openBoxCassettes = [];
    this.hoveredOpenBoxIdx = -1;

    if (!box) return;

    drawBoxNameTagCanvas(this.openBoxTagCanvas, box.name, box.tapeIds.length, false);
    this.openBoxTagTexture.needsUpdate = true;

    const tapeMap = new Map(allTapes.map((t) => [t.id, t]));
    const innerW = 3.60 - 0.11 * 2 - 0.06;
    const stepX = innerW / 5;
    const castShadows = !this.isMobile;

    box.tapeIds.slice(0, MAX_BOX_CAPACITY).forEach((tid, idx) => {
      const tape = tapeMap.get(tid);
      if (!tape) return;

      const row = Math.floor(idx / 5); // 0 = back row (slots 1..5), 1 = front row (slots 6..10)
      const col = idx % 5;
      const x = -innerW * 0.5 + stepX * (col + 0.5);
      const z = row === 0 ? -0.40 : 0.40;
      const y = row === 0 ? 0.62 : 0.46; // back row raised slightly for clear visual stagger

      const view = new CassetteView(tape, castShadows);
      view.group.scale.setScalar(0.61);
      const basePos = new THREE.Vector3(x, y, z);
      view.group.position.copy(basePos);
      view.group.rotation.set(-0.22, 0, 0);
      view.isLoaded = true; // disable default shelf hover math; we drive crisp vertical pull-out lift

      // Tag all descendant meshes so raycasting identifies this open-box cassette slot
      view.group.traverse((obj) => {
        obj.userData.openBoxTrackIdx = idx;
        obj.userData.openBoxCassette = view;
      });

      this.openBoxTapesGroup.add(view.group);
      this.openBoxCassettes.push({
        view,
        basePos,
        hoverLift: 0,
        trackIdx: idx,
      });
    });
  }

  /**
   * Build the dedicated 3D "Make a Tape" workbench corner on the right side of the counter.
   */
  private buildWorkbenchCorner(): void {
    const ox = this.workbenchOrigin.x;
    const oz = this.workbenchOrigin.z;

    // Dark studio cutting mat resting on the oak counter
    const matMesh = new THREE.Mesh(
      new THREE.BoxGeometry(3.2, 0.03, 2.0),
      new THREE.MeshStandardMaterial({
        color: 0x1e2b26,
        roughness: 0.78,
        metalness: 0.05,
      })
    );
    matMesh.position.set(ox, 0.015, oz);
    matMesh.receiveShadow = !this.isMobile;
    this.scene.add(matMesh);

    // Subtle brass mat border frame
    const borderMat = new THREE.MeshStandardMaterial({
      color: 0xcfa055,
      roughness: 0.35,
      metalness: 0.7,
    });
    const borderFront = new THREE.Mesh(new THREE.BoxGeometry(3.16, 0.035, 0.03), borderMat);
    borderFront.position.set(ox, 0.02, oz + 0.98);
    this.scene.add(borderFront);

    // Small wooden craft tray / easel behind the hero cassette
    const easel = new THREE.Mesh(
      new THREE.BoxGeometry(1.9, 0.09, 0.55),
      new THREE.MeshStandardMaterial({
        map: createWoodTexture('walnut'),
        roughness: 0.55,
      })
    );
    easel.position.set(ox - 0.55, 0.07, oz - 0.12);
    this.scene.add(easel);

    // Felt-tip marker pen prop resting on the mat
    const penBody = new THREE.Mesh(
      new THREE.CylinderGeometry(0.035, 0.035, 0.95, 12),
      new THREE.MeshStandardMaterial({ color: 0x1a1a1f, roughness: 0.35 })
    );
    penBody.rotation.z = Math.PI / 2;
    penBody.rotation.y = 0.28;
    penBody.position.set(ox - 0.4, 0.065, oz + 0.62);
    this.scene.add(penBody);

    // Little stack of blank paper J-card inserts on the left corner of the cutting mat
    const jCardMat = new THREE.MeshStandardMaterial({ color: 0xf4ebd7, roughness: 0.88 });
    for (let i = 0; i < 3; i++) {
      const card = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.014, 0.44), jCardMat);
      card.position.set(ox - 1.25 + i * 0.02, 0.038 + i * 0.015, oz + 0.55 - i * 0.015);
      card.rotation.y = -0.18 + i * 0.09;
      this.scene.add(card);
    }

    // Hero 3D Cassette on the workbench (positioned on left-center so right Add Menu never overlaps it!)
    this.workbenchCassette = new CassetteView(null, !this.isMobile);
    this.workbenchCassette.group.scale.setScalar(1.62);
    this.workbenchCassette.group.position.set(ox - 0.55, 0.72, oz - 0.02);
    this.workbenchCassette.group.rotation.set(-0.22, 0.16, 0);
    this.workbenchCassette.isLoaded = true; // prevent shelf hover jitter
    this.scene.add(this.workbenchCassette.group);
  }

  /**
   * Live-update the hero 3D cassette in the Make-a-Tape corner as the user fills the right-side form.
   */
  public updateWorkbenchDraft(draft: TapeCornerDraft): void {
    const seq = ++this.draftBlobSeq;
    const tempTape: TapeItem = {
      id: 'workbench-draft',
      slug: 'workbench-draft',
      title: draft.title,
      artist: draft.artist,
      sideLabel: draft.sideLabel,
      shellColor: draft.shellColor,
      source: 'custom',
    };

    if (!draft.posterBlob) {
      this.workbenchCassette.applyDraftVisuals(tempTape, null);
      return;
    }

    void loadImageFromBlobOrUrl(draft.posterBlob)
      .then((img) => {
        if (seq !== this.draftBlobSeq) return;
        this.workbenchCassette.applyDraftVisuals(tempTape, img);
      })
      .catch(() => {
        if (seq !== this.draftBlobSeq) return;
        this.workbenchCassette.applyDraftVisuals(tempTape, null);
      });
  }

  public setWorkbenchCreatedReady(ready: boolean): void {
    this.workbenchCreatedReady = ready;
  }

  /** Spin the hero 3D cassette reels briskly on the workbench while crafting/reeling a new tape. */
  public triggerWorkbenchReel(seconds = 1.05): void {
    this.workbenchReelTimer = Math.max(this.workbenchReelTimer, seconds);
  }

  private buildDustParticles(): void {
    const count = 130;
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      if (i < 90) {
        // Golden dust motes sparkling inside the slanted window sunbeam path
        const t = Math.random();
        pos[i * 3] = 7.4 - t * 6.8 + (Math.random() - 0.5) * 2.2;
        pos[i * 3 + 1] = 8.4 - t * 6.2 + (Math.random() - 0.5) * 1.8;
        pos[i * 3 + 2] = -2.0 + t * 2.8 + (Math.random() - 0.5) * 1.1;
      } else {
        pos[i * 3] = -6 + Math.random() * 17;
        pos[i * 3 + 1] = 0.8 + Math.random() * 8.2;
        pos[i * 3 + 2] = -2.0 + Math.random() * 4.5;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xffe4a8,
      size: 0.042,
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.dustPoints = new THREE.Points(geo, mat);
    this.scene.add(this.dustPoints);
  }

  /**
   * Populate the 3D oak shelves with the 10 shop tapes + blank tape + custom tapes.
   */
  public setTapes(shelfTapes: TapeItem[], customTapes: TapeItem[]): void {
    const activeId = this.loadedCassette?.tape?.id ?? null;

    for (const c of this.cassettes) {
      this.scene.remove(c.group);
      c.dispose();
    }
    for (const cc of this.cassetteCases) {
      this.scene.remove(cc.group);
      cc.dispose();
    }
    this.cassetteCases = [];
    this.cassettes = [];
    this.shelfCassettes = [];
    this.customCassettes = [];
    this.loadedCassette = null;
    this.hoveredCassette = null;
    this.flights = [];

    const castShadows = !this.isMobile;

    shelfTapes.forEach((tape) => {
      const view = new CassetteView(tape, castShadows);
      this.scene.add(view.group);
      this.shelfCassettes.push(view);
      this.cassettes.push(view);
    });

    this.blankCassette = new CassetteView(null, castShadows);
    this.scene.add(this.blankCassette.group);
    this.cassettes.push(this.blankCassette);

    customTapes.forEach((tape) => {
      const view = new CassetteView(tape, castShadows);
      this.scene.add(view.group);
      this.customCassettes.push(view);
      this.cassettes.push(view);
    });

    this.layoutShelfRows();
    this.requestShadowRefresh(3);
    for (const cassette of this.cassettes) {
      const cc = new CassetteCase(cassette.tape);
      cc.group.position.copy(cassette.homePos);
      cc.group.position.z -= 0.18;
      cc.group.rotation.copy(cassette.homeRot);
      this.scene.add(cc.group);
      this.cassetteCases.push(cc);
    }

    if (activeId) {
      const found = this.findCassetteByTapeId(activeId);
      if (found) {
        this.loadedCassette = found;
        found.isLoaded = true;
        found.group.position.copy(this.player.getBayWorldPosition());
        found.group.rotation.set(0, 0, 0);
      }
    }
  }

  /**
   * Render all 3D vintage burned-wood Playlist Boxes on the dedicated shelf row (y = 4.10).
   */
  public setBoxes(boxes: PlaylistBox[], allTapes: TapeItem[]): void {
    for (const bv of this.boxViews) {
      this.scene.remove(bv.group);
      bv.dispose();
    }
    this.boxViews = [];
    this.hoveredBox = null;
    this.dragTargetBox = null;

    const castShadows = !this.isMobile;
    for (const box of boxes) {
      const view = new PlaylistBoxView(box, castShadows);
      view.isOpen = this.openBoxId === box.id;
      view.syncContents(allTapes);
      this.scene.add(view.group);
      this.boxViews.push(view);
    }

    // Always place a clickable "+ New Box" slot at the right end of the boxes shelf (up to 4 boxes fit comfortably)
    if (boxes.length < 4) {
      const newSlot = new PlaylistBoxView(null, castShadows);
      this.scene.add(newSlot.group);
      this.boxViews.push(newSlot);
    }

    // Layout boxes evenly across the PLAYLIST BOXES oak plank (y = 4.10 + 0.055)
    const n = this.boxViews.length;
    const maxSpan = 5.8;
    const idealStep = BOX_W + 0.34;
    const step = n > 1 ? Math.min(idealStep, maxSpan / (n - 1)) : 0;
    const startX = -((n - 1) * step) * 0.5;
    const y = 4.155;
    const z = -1.78;

    this.boxViews.forEach((bv, idx) => {
      bv.setHome(new THREE.Vector3(startX + idx * step, y, z));
    });
    this.requestShadowRefresh(3);
  }

  public setOpenBox(boxId: string | null): void {
    this.openBoxId = boxId;
    for (const bv of this.boxViews) {
      bv.isOpen = Boolean(boxId && bv.box?.id === boxId);
    }
  }

  public updateSingleBoxVisual(box: PlaylistBox, allTapes: TapeItem[]): void {
    const view = this.boxViews.find((b) => b.box?.id === box.id);
    if (view) {
      view.box = box;
      view.syncContents(allTapes);
    }
  }

  private layoutShelfRows(): void {
    const shelfZ = -1.78;
    const restingYOffset = CASSETTE_H * 0.5 + 0.06;

    // Row 1 (top, y=7.26): shop tapes 0..4
    this.placeRow(this.shelfCassettes.slice(0, 5), 7.26 + restingYOffset, shelfZ, 6.2);
    // Row 2 (middle, y=6.22): shop tapes 5..9
    this.placeRow(this.shelfCassettes.slice(5, 10), 6.22 + restingYOffset, shelfZ, 6.2);
    // Row 3 (y=5.18): blank tape + user's custom tapes
    const myRow = [this.blankCassette, ...this.customCassettes];
    this.placeRow(myRow, 5.18 + restingYOffset, shelfZ, 6.2);
  }

  private placeRow(
    items: CassetteView[],
    y: number,
    baseZ: number,
    maxSpan: number
  ): void {
    const n = items.length;
    if (n === 0) return;

    const idealStep = 1.24;
    const step = n > 1 ? Math.min(idealStep, maxSpan / (n - 1)) : 0;
    const startX = -((n - 1) * step) * 0.5;
    const crowded = step < 1.05;

    items.forEach((c, idx) => {
      const x = startX + idx * step;
      const z = baseZ + (crowded ? idx * 0.032 : 0);
      const rotY = crowded ? 0.14 : (idx - (n - 1) * 0.5) * -0.02;
      c.setHome(new THREE.Vector3(x, y, z), new THREE.Euler(-0.08, rotY, 0));
    });
  }

  public redrawAllLabels(): void {
    for (const c of this.cassettes) c.redrawLabel();
    for (const b of this.boxViews) b.updateNameTag();
    for (const entry of this.openBoxCassettes) entry.view.redrawLabel();
  }

  public findCassetteByTapeId(tapeId: string): CassetteView | undefined {
    return this.cassettes.find((c) => c.tape?.id === tapeId);
  }

  public setCalm(calm: boolean): void {
    this.calm = calm;
    if (this.dustPoints) this.dustPoints.visible = !calm;
    const cVal = calm ? 1 : 0;
    if (this.windowSkyMat) this.windowSkyMat.uniforms.u_calm.value = cVal;
    if (this.windowGlassMat) this.windowGlassMat.uniforms.u_calm.value = cVal;
    if (this.coffeeSteamMat) this.coffeeSteamMat.uniforms.u_calm.value = cVal;
    if (this.overheadConeMat) this.overheadConeMat.uniforms.u_calm.value = cVal;
    if (this.filmPass) this.filmPass.uniforms.u_calm.value = cVal;
    for (const b of this.sunbeamMats) b.mat.uniforms.u_calm.value = cVal;
    for (const g of this.goboMats) g.mat.uniforms.u_calm.value = cVal;
    if (this.bloomPass) {
      this.bloomPass.enabled = this.roomBloomEnabled && !calm;
    }
  }

  public getRoomMood(): RoomMood {
    return this.roomMood;
  }

  public getStation(): CameraStation {
    return this.station;
  }

  private computeStationPose(
    station: CameraStation,
    outPos: THREE.Vector3,
    outTarget: THREE.Vector3
  ): void {
    const aspect = this.camera.aspect || 1.6;
    const portraitBoost = aspect < 1.1 ? (1.1 - aspect) * 7.2 : 0;

    if (station === 'shelf') {
      // Wide indie shop gallery framing: 12 wall posters + concrete beam + 4 oak shelves (with boxes!) + top of TV
      outTarget.set(0, 5.45, -1.85);
      outPos.set(0, 5.85, 13.4 + portraitBoost);
    } else if (station === 'box') {
      // Close-up elevated 3/4 view looking down into the opened wooden playlist chest (left-center, right side clear for panel!)
      const bx = this.boxStageOrigin.x;
      const bz = this.boxStageOrigin.z;
      outTarget.set(bx + 0.72, 0.72, bz - 0.08);
      outPos.set(bx + 0.58, 2.95, bz + 4.25 + portraitBoost * 0.85);
    } else if (station === 'workbench') {
      // Close craft corner framing: hero 3D cassette on the left-center, right side clear for Add menu!
      const ox = this.workbenchOrigin.x;
      const oz = this.workbenchOrigin.z;
      outTarget.set(ox + 0.18, 0.65, oz);
      outPos.set(ox + 0.25, 1.55, oz + 3.45 + portraitBoost * 0.6);
    } else if (station === 'theater') {
      // Theater Mode: fill the viewport cleanly with the bordered 3D CRT screen (no HUD, no clipping)
      const halfFovRad = THREE.MathUtils.degToRad(this.camera.fov * 0.5);
      const tanHalf = Math.tan(halfFovRad);
      const distV = 1.44 / tanHalf;
      const distH = 2.04 / (tanHalf * Math.max(0.45, aspect));
      const dist = Math.max(distV, distH);
      outTarget.set(0, 2.50, 1.325);
      outPos.set(0, 2.50, 1.325 + dist);
    } else {
      // Counter listening view: wide bordered CRT TV + deck bay & 3D controls
      outTarget.set(0, 2.04, 0.65);
      outPos.set(0, 2.22, 7.65 + portraitBoost * 0.95);
    }
  }

  public setStation(next: CameraStation, immediate = false): void {
    this.station = next;
    this.callbacks.onStationChange(next);
    this.computeStationPose(next, this.camGoalPos, this.camGoalTarget);

    if (immediate) {
      this.camPos.copy(this.camGoalPos);
      this.camTarget.copy(this.camGoalTarget);
      this.camTween = 1.0;
      if (next === 'box') {
        this.openBoxLidAngle = -1.42;
        this.openBoxLidPivot.rotation.x = -1.42;
      }
    } else {
      this.camStartPos.copy(this.camPos);
      this.camStartTarget.copy(this.camTarget);
      this.camTween = 0;
      this.camTweenDur = this.calm ? 0.32 : 0.88;
    }
  }

  /**
   * Seamless flight of a newly created tape from the Make-a-Tape workbench onto the Shelf!
   */
  public animateNewTapeToShelf(tapeId: string): void {
    this.setStation('shelf');
    const target = this.findCassetteByTapeId(tapeId);
    if (!target) return;

    const startPos = this.workbenchCassette.group.position.clone();
    const startRot = this.workbenchCassette.group.rotation.clone();
    target.group.position.copy(startPos);
    target.group.rotation.copy(startRot);
    target.isAnimating = true;

    this.startFlight({
      cassette: target,
      fromPos: startPos,
      toPos: target.homePos.clone(),
      fromRot: startRot,
      toRot: target.homeRot.clone(),
      arcHeight: 1.4,
      elapsed: 0,
      duration: this.calm ? 0.3 : 0.78,
      onDone: () => {
        target.isAnimating = false;
      },
    });
  }

  /**
   * Seamless flight of a tape (from workbench or shelf) into a 3D wooden Playlist Box!
   * When it lands inside the box, `onDone` removes it from the shelf so it lives physically in the box.
   */
  public animateTapeIntoBox(
    tapeId: string,
    boxId: string,
    fromWorkbench = false,
    onDone?: () => void,
    tapeFallback?: TapeItem
  ): void {
    this.setStation('shelf');
    const shelfCas = this.findCassetteByTapeId(tapeId);
    const boxView = this.boxViews.find((b) => b.box?.id === boxId);
    if (!boxView || (!shelfCas && !tapeFallback)) {
      onDone?.();
      return;
    }

    let cas: CassetteView;
    let isTemp = false;
    if (shelfCas) {
      cas = shelfCas;
    } else {
      cas = new CassetteView(tapeFallback!, !this.isMobile);
      this.scene.add(cas.group);
      isTemp = true;
    }

    boxView.isDragTarget = true;
    const startPos = fromWorkbench
      ? this.workbenchCassette.group.position.clone()
      : cas.group.position.clone();
    const startRot = fromWorkbench
      ? this.workbenchCassette.group.rotation.clone()
      : cas.group.rotation.clone();
    const dropPos = boxView.getDropWorldPosition();

    cas.group.position.copy(startPos);
    cas.isAnimating = true;

    this.startFlight({
      cassette: cas,
      fromPos: startPos,
      toPos: dropPos,
      fromRot: startRot,
      toRot: new THREE.Euler(0.35, 0, 0),
      arcHeight: fromWorkbench ? 1.5 : 0.65,
      elapsed: 0,
      duration: this.calm ? 0.25 : 0.62,
      onDone: () => {
        boxView.isDragTarget = false;
        cas.isAnimating = false;
        if (isTemp) {
          this.scene.remove(cas.group);
          cas.dispose();
        }
        onDone?.();
      },
    });
  }

  public triggerLoadedRewind(durationSec = 1.05): void {
    this.loadedRewindDuration = Math.max(0.2, durationSec);
    this.loadedRewindTimer = this.loadedRewindDuration;
  }

  public cancelLoadedRewind(): void {
    this.loadedRewindTimer = 0;
  }

  public animateLoadTape(
    tapeId: string,
    onInserted?: () => void,
    tapeFallback?: TapeItem,
    options?: { stayOnStation?: boolean; immediate?: boolean }
  ): void {
    let target = this.findCassetteByTapeId(tapeId);
    let spawnedForBox = false;

    // If the tape lives inside a playlist box (not on the shelf), spawn a dedicated deck cassette
    // starting from the box so it flies seamlessly into the Counter player!
    if (!target && tapeFallback) {
      const boxCas = new CassetteView(tapeFallback, !this.isMobile);
      const startBox = this.boxViews.find((b) => b.box?.tapeIds.includes(tapeId));
      const startPos =
        this.station === 'box'
          ? this.boxStageOrigin.clone().add(new THREE.Vector3(0, 1.1, 0.2))
          : startBox
            ? startBox.getDropWorldPosition()
            : new THREE.Vector3(0, 4.5, -1.5);
      boxCas.setHome(startPos, new THREE.Euler(0.18, 0, 0));
      this.scene.add(boxCas.group);
      target = boxCas;
      spawnedForBox = true;
    }

    if (!target) {
      onInserted?.();
      return;
    }

    const performInsert = () => {
      if (!options?.stayOnStation) {
        this.setStation('counter');
      }

      const bayPos = this.player.getBayWorldPosition();

      if (options?.immediate) {
        target!.group.position.copy(bayPos);
        target!.group.rotation.set(0, 0, 0);
        target!.isAnimating = false;
        target!.isHovered = false;
        target!.isLoaded = true;
        this.loadedCassette = target!;
        if (spawnedForBox) {
          this.ephemeralLoadedCassette = target!;
        }
        this.player.setLidOpen(false);
        this.requestShadowRefresh(3);
        onInserted?.();
        return;
      }

      this.player.setLidOpen(true);

      target!.isAnimating = true;
      target!.isHovered = false;
      this.loadedCassette = target!;
      if (spawnedForBox) {
        this.ephemeralLoadedCassette = target!;
      }

      const approach = this.player.getBayApproachPosition();

      this.startFlight({
        cassette: target!,
        fromPos: target!.group.position.clone(),
        toPos: approach,
        fromRot: target!.group.rotation.clone(),
        toRot: new THREE.Euler(0.18, 0, 0),
        arcHeight: 0.75,
        elapsed: 0,
        duration: this.calm ? 0.26 : 0.56,
        onDone: () => {
          this.startFlight({
            cassette: target!,
            fromPos: target!.group.position.clone(),
            toPos: bayPos,
            fromRot: target!.group.rotation.clone(),
            toRot: new THREE.Euler(0, 0, 0),
            arcHeight: 0.03,
            elapsed: 0,
            duration: this.calm ? 0.14 : 0.24,
            onDone: () => {
              target!.isAnimating = false;
              target!.isLoaded = true;
              this.player.setLidOpen(false);
              onInserted?.();
            },
          });
        },
      });
    };

    if (this.loadedCassette && this.loadedCassette !== target) {
      this.animateEjectTape(false, performInsert);
    } else if (this.loadedCassette === target) {
      if (!options?.stayOnStation) {
        this.setStation('counter');
      }
      onInserted?.();
    } else {
      performInsert();
    }
  }

  public animateEjectTape(returnCameraToShelf = true, onDone?: () => void): void {
    this.loadedRewindTimer = 0;
    const current = this.loadedCassette;
    if (!current) {
      if (returnCameraToShelf) this.setStation('shelf');
      onDone?.();
      return;
    }

    const wasEphemeral = current === this.ephemeralLoadedCassette;
    this.loadedCassette = null;
    if (wasEphemeral) this.ephemeralLoadedCassette = null;
    current.isLoaded = false;
    current.isAnimating = true;
    this.player.setLidOpen(true);

    const approach = this.player.getBayApproachPosition();

    this.startFlight({
      cassette: current,
      fromPos: current.group.position.clone(),
      toPos: approach,
      fromRot: current.group.rotation.clone(),
      toRot: new THREE.Euler(0.22, 0, 0),
      arcHeight: 0.05,
      elapsed: 0,
      duration: this.calm ? 0.12 : 0.22,
      onDone: () => {
        this.player.setLidOpen(false);
        if (returnCameraToShelf) this.setStation('shelf');

        this.startFlight({
          cassette: current,
          fromPos: current.group.position.clone(),
          toPos: current.homePos.clone(),
          fromRot: current.group.rotation.clone(),
          toRot: current.homeRot.clone(),
          arcHeight: 0.65,
          elapsed: 0,
          duration: this.calm ? 0.25 : 0.52,
          onDone: () => {
            current.isAnimating = false;
            if (wasEphemeral) {
              this.scene.remove(current.group);
              current.dispose();
            }
            onDone?.();
          },
        });
      },
    });
  }

  private startFlight(anim: FlightAnim): void {
    this.flights = this.flights.filter((f) => f.cassette !== anim.cassette);
    this.flights.push(anim);
  }

  public setVolumeState(vol: number): void {
    this.currentVolume = vol;
    this.player.setVolumeVisual(vol);
  }

  public resize(): void {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer?.setSize(w, h);
    this.computeStationPose(this.station, this.camGoalPos, this.camGoalTarget);
    if (this.camTween >= 1) {
      this.camPos.copy(this.camGoalPos);
      this.camTarget.copy(this.camGoalTarget);
    }
  }

  private bindInput(): void {
    const dom = this.renderer.domElement;

    const updateNdc = (clientX: number, clientY: number) => {
      const r = dom.getBoundingClientRect();
      this.pointerNdc.set(
        ((clientX - r.left) / r.width) * 2 - 1,
        -((clientY - r.top) / r.height) * 2 + 1
      );
    };

    const pickScene = () => {
      this.raycaster.setFromCamera(this.pointerNdc, this.camera);
      if (this.station === 'box') {
        const boxTargets = this.openBoxCassettes.map((entry) => entry.view.group);
        return this.raycaster.intersectObjects(boxTargets, true);
      }
      const targets: THREE.Object3D[] = [
        this.overheadLampHitGroup,
        this.player.group,
        ...this.cassettes.map((c) => c.group),
        ...this.boxViews.map((b) => b.group),
      ];
      return this.raycaster.intersectObjects(targets, true);
    };

    const isOverheadLampObj = (obj: THREE.Object3D): boolean => {
      let cur: THREE.Object3D | null = obj;
      while (cur) {
        if (cur.userData.overheadLamp) return true;
        cur = cur.parent;
      }
      return false;
    };

    const findCassette = (obj: THREE.Object3D): CassetteView | null => {
      let cur: THREE.Object3D | null = obj;
      while (cur) {
        if (cur.userData.cassette) return cur.userData.cassette as CassetteView;
        cur = cur.parent;
      }
      return null;
    };

    const findBox = (obj: THREE.Object3D): PlaylistBoxView | null => {
      let cur: THREE.Object3D | null = obj;
      while (cur) {
        if (cur.userData.playlistBox) return cur.userData.playlistBox as PlaylistBoxView;
        cur = cur.parent;
      }
      return null;
    };

    dom.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      updateNdc(e.clientX, e.clientY);
      const hits = pickScene();
      if (hits.length === 0) return;

      const top = hits[0];

      // 0. Open Box close-up scene: clicking any 3D cassette inside the box plays it!
      if (this.station === 'box') {
        const idx = top.object.userData.openBoxTrackIdx as number | undefined;
        if (idx !== undefined && this.openBoxId) {
          this.callbacks.onSelectBoxTape(this.openBoxId, idx);
        }
        return;
      }

      // 0b. Overhead pendant lamp pull-chain click -> toggle warm overhead light ON/OFF
      if (isOverheadLampObj(top.object)) {
        const nextOn = this.toggleOverheadLamp();
        this.callbacks.onHoverLamp?.(true, nextOn, e.clientX, e.clientY);
        return;
      }

      const part = top.object.userData.playerPart as string | undefined;

      // 1. 3D CRT screen click -> shockwave
      if (part === 'screen' && top.uv) {
        if (this.station !== 'counter' && this.station !== 'theater') {
          this.setStation('counter');
          return;
        }
        this.draggingScreen = true;
        this.callbacks.onScreenPointer(top.uv.x, 1 - top.uv.y, true);
        this.callbacks.onScreenRipple(top.uv.x, 1 - top.uv.y, 1.25);
        this.lastScreenRippleMs = performance.now();
        return;
      }

      // 2. 3D Transport button click
      if (part === 'button') {
        const btnId = top.object.userData.buttonId as PlayerButtonId;
        this.player.pressButtonVisual(btnId);
        this.callbacks.onPlayerButton(btnId);
        return;
      }

      // 3. 3D Volume knob drag
      if (part === 'knob') {
        this.draggingKnob = true;
        this.knobStartY = e.clientY;
        this.knobStartVol = this.currentVolume;
        dom.setPointerCapture(e.pointerId);
        return;
      }

      // 4. 3D Playlist Box click on shelf
      const bv = findBox(top.object);
      if (bv) {
        if (bv.isNewSlot) {
          this.callbacks.onNewBoxClick();
        } else if (bv.box) {
          this.callbacks.onSelectBox(bv.box);
        }
        return;
      }

      // 5. Shelf cassette pick / drag (can drop onto Player OR onto any 3D Playlist Box!)
      const cas = findCassette(top.object);
      if (cas && !cas.isLoaded && !cas.isAnimating) {
        if (cas.isBlank) {
          this.callbacks.onBlankTapeClick();
          return;
        }
        this.draggingCassette = cas;
        this.dragStartScreen.set(e.clientX, e.clientY);
        this.didDragMove = false;
        dom.setPointerCapture(e.pointerId);
        return;
      }

      if (part === 'body' && this.station !== 'counter' && this.station !== 'theater') {
        this.setStation('counter');
      }
    });

    dom.addEventListener('pointermove', (e) => {
      updateNdc(e.clientX, e.clientY);

      if (this.draggingKnob) {
        const delta = (this.knobStartY - e.clientY) / 150;
        const nextVol = Math.max(0, Math.min(1, this.knobStartVol + delta));
        this.setVolumeState(nextVol);
        this.callbacks.onVolumeChange(nextVol);
        dom.style.cursor = 'ns-resize';
        return;
      }

      // Dragging a 3D cassette (crack open any box lid we hover over!)
      if (this.draggingCassette) {
        const moved = Math.hypot(
          e.clientX - this.dragStartScreen.x,
          e.clientY - this.dragStartScreen.y
        );
        if (moved > 8) {
          this.didDragMove = true;
          this.draggingCassette.isAnimating = true;
          this.raycaster.setFromCamera(this.pointerNdc, this.camera);
          const pt = new THREE.Vector3();
          if (this.raycaster.ray.intersectPlane(this.dragPlane, pt)) {
            this.draggingCassette.group.position.lerp(pt, 0.45);
            this.draggingCassette.group.rotation.set(0.08, 0, -0.06);
          }

          // Check if hovering over a 3D Playlist Box
          const boxHits = this.raycaster.intersectObjects(
            this.boxViews.map((b) => b.group),
            true
          );
          const hitBox = boxHits.length > 0 ? findBox(boxHits[0].object) : null;
          if (this.dragTargetBox && this.dragTargetBox !== hitBox) {
            this.dragTargetBox.isDragTarget = false;
          }
          this.dragTargetBox = hitBox && !hitBox.isNewSlot ? hitBox : null;
          if (this.dragTargetBox) this.dragTargetBox.isDragTarget = true;

          dom.style.cursor = 'grabbing';
          this.callbacks.onHoverTape(null, false, 0, 0);
          this.callbacks.onHoverBox(null, false, 0, 0);
        }
        return;
      }

      const hits = pickScene();

      // Open Box close-up scene hover handling: lift hovered 3D cassette straight out of its wooden slot!
      if (this.station === 'box') {
        let hitIdx = -1;
        let hitCas: CassetteView | null = null;
        if (hits.length > 0) {
          const idx = hits[0].object.userData.openBoxTrackIdx as number | undefined;
          const cas = hits[0].object.userData.openBoxCassette as CassetteView | undefined;
          if (idx !== undefined && cas) {
            hitIdx = idx;
            hitCas = cas;
          }
        }
        this.hoveredOpenBoxIdx = hitIdx;
        if (hitCas?.tape) {
          this.callbacks.onHoverTape(hitCas.tape, false, e.clientX, e.clientY);
          dom.style.cursor = 'pointer';
        } else {
          this.callbacks.onHoverTape(null, false, 0, 0);
          dom.style.cursor = 'default';
        }
        return;
      }

      let newHoverCas: CassetteView | null = null;
      let newHoverBox: PlaylistBoxView | null = null;
      let newHoverLamp = false;
      let cursor = 'default';
      let onScreen = false;

      if (hits.length > 0) {
        const top = hits[0];
        const part = top.object.userData.playerPart as string | undefined;
        if (isOverheadLampObj(top.object)) {
          newHoverLamp = true;
          cursor = 'pointer';
        } else if (part === 'screen' && top.uv) {
          onScreen = true;
          cursor =
            this.station === 'counter' || this.station === 'theater'
              ? 'crosshair'
              : 'pointer';
          this.callbacks.onScreenPointer(top.uv.x, 1 - top.uv.y, true);
          if (
            this.draggingScreen &&
            performance.now() - this.lastScreenRippleMs > 85
          ) {
            this.callbacks.onScreenRipple(top.uv.x, 1 - top.uv.y, 0.72);
            this.lastScreenRippleMs = performance.now();
          }
        } else if (part === 'button') {
          cursor = 'pointer';
        } else if (part === 'knob') {
          cursor = 'ns-resize';
        } else {
          const bv = findBox(top.object);
          if (bv) {
            newHoverBox = bv;
            cursor = 'pointer';
          } else {
            const cas = findCassette(top.object);
            if (cas && !cas.isLoaded && !cas.isAnimating) {
              newHoverCas = cas;
              cursor = 'pointer';
            } else if (part === 'body' && this.station !== 'counter') {
              cursor = 'pointer';
            }
          }
        }
      }

      if (!onScreen) {
        this.callbacks.onScreenPointer(0.5, 0.5, false);
      }

      if (this.hoveredCassette && this.hoveredCassette !== newHoverCas) {
        this.hoveredCassette.isHovered = false;
      }
      this.hoveredCassette = newHoverCas;
      if (newHoverCas) {
        newHoverCas.isHovered = true;
        this.callbacks.onHoverTape(
          newHoverCas.tape,
          newHoverCas.isBlank,
          e.clientX,
          e.clientY
        );
      } else {
        this.callbacks.onHoverTape(null, false, 0, 0);
      }

      if (this.hoveredBox && this.hoveredBox !== newHoverBox) {
        this.hoveredBox.isHovered = false;
      }
      this.hoveredBox = newHoverBox;
      if (newHoverBox) {
        newHoverBox.isHovered = true;
        this.callbacks.onHoverBox(
          newHoverBox.box,
          newHoverBox.isNewSlot,
          e.clientX,
          e.clientY
        );
      } else {
        this.callbacks.onHoverBox(null, false, 0, 0);
      }

      if (newHoverLamp) {
        this.hoveringLamp = true;
        this.callbacks.onHoverLamp?.(true, this.overheadLampOn, e.clientX, e.clientY);
      } else if (this.hoveringLamp) {
        this.hoveringLamp = false;
        if (!newHoverCas && !newHoverBox) {
          this.callbacks.onHoverLamp?.(false, this.overheadLampOn, 0, 0);
        }
      }

      dom.style.cursor = cursor;
    });

    const releasePointer = (e: PointerEvent) => {
      this.draggingScreen = false;
      if (this.draggingKnob) {
        this.draggingKnob = false;
        dom.style.cursor = 'default';
        return;
      }

      if (this.draggingCassette) {
        const cas = this.draggingCassette;
        const targetBox = this.dragTargetBox;
        this.draggingCassette = null;
        if (this.dragTargetBox) {
          this.dragTargetBox.isDragTarget = false;
          this.dragTargetBox = null;
        }
        dom.style.cursor = 'default';

        if (!this.didDragMove) {
          if (cas.tape) this.callbacks.onSelectTape(cas.tape);
          return;
        }

        // Dropped onto a 3D Playlist Box!
        if (targetBox?.box && cas.tape) {
          this.callbacks.onDropTapeInBox(cas.tape, targetBox.box.id);
          return;
        }

        // Dropped onto the 3D Counter Player!
        updateNdc(e.clientX, e.clientY);
        this.raycaster.setFromCamera(this.pointerNdc, this.camera);
        const overPlayer =
          this.raycaster.intersectObject(this.player.group, true).length > 0;

        if (overPlayer && cas.tape) {
          this.callbacks.onSelectTape(cas.tape);
        } else {
          this.startFlight({
            cassette: cas,
            fromPos: cas.group.position.clone(),
            toPos: cas.homePos.clone(),
            fromRot: cas.group.rotation.clone(),
            toRot: cas.homeRot.clone(),
            arcHeight: 0.25,
            elapsed: 0,
            duration: 0.35,
            onDone: () => {
              cas.isAnimating = false;
            },
          });
        }
      }
    };

    dom.addEventListener('pointerup', releasePointer);
    dom.addEventListener('pointercancel', releasePointer);
    dom.addEventListener('pointerleave', () => {
      this.draggingScreen = false;
      this.hoveredOpenBoxIdx = -1;
      this.callbacks.onScreenPointer(0.5, 0.5, false);
      if (this.hoveredCassette) {
        this.hoveredCassette.isHovered = false;
        this.hoveredCassette = null;
        this.callbacks.onHoverTape(null, false, 0, 0);
      }
      if (this.hoveredBox) {
        this.hoveredBox.isHovered = false;
        this.hoveredBox = null;
        this.callbacks.onHoverBox(null, false, 0, 0);
      }
      if (this.hoveringLamp) {
        this.hoveringLamp = false;
        this.callbacks.onHoverLamp?.(false, this.overheadLampOn, 0, 0);
      }
    });
  }

  public render(
    dt: number,
    wallTime: number,
    isPlaying: boolean,
    progress01: number
  ): void {
    if (this.camTween < 1) {
      this.camTween = Math.min(1, this.camTween + dt / this.camTweenDur);
      const e = easeInOutCubic(this.camTween);
      this.camPos.lerpVectors(this.camStartPos, this.camGoalPos, e);
      this.camTarget.lerpVectors(this.camStartTarget, this.camGoalTarget, e);
    }

    const parScale =
      this.calm || this.station === 'theater'
        ? 0
        : this.station === 'shelf'
          ? 0.2
          : 0.08;
    this.smoothParallax.x +=
      (this.pointerNdc.x * parScale - this.smoothParallax.x) * Math.min(1, dt * 4);
    this.smoothParallax.y +=
      (this.pointerNdc.y * parScale * 0.6 - this.smoothParallax.y) * Math.min(1, dt * 4);

    this.camera.position.set(
      this.camPos.x + this.smoothParallax.x,
      this.camPos.y + this.smoothParallax.y,
      this.camPos.z
    );
    this.camera.lookAt(this.camTarget);

    // Gentle floating presentation of the hero 3D cassette on the Make-a-Tape workbench
    if (this.workbenchCassette) {
      const bob = this.calm
        ? 0
        : Math.sin(wallTime * (this.workbenchCreatedReady ? 3.2 : 1.6)) *
          (this.workbenchCreatedReady ? 0.06 : 0.025);
      const lift = this.workbenchCreatedReady ? 0.22 : 0;
      this.workbenchCassette.group.position.y = 0.72 + lift + bob;
      this.workbenchCassette.group.rotation.y =
        0.16 + (this.calm ? 0 : Math.sin(wallTime * 0.9) * 0.14);

      // Fast-spin the 3D workbench cassette's reels while crafting/reeling audio plays!
      if (this.workbenchReelTimer > 0) {
        this.workbenchReelTimer = Math.max(0, this.workbenchReelTimer - dt);
        this.workbenchCassette.updatePlayback(dt * 4.5, true, 0.45);
      }
    }

    for (let i = this.flights.length - 1; i >= 0; i--) {
      const f = this.flights[i];
      f.elapsed += dt;
      const t = Math.min(1, f.elapsed / Math.max(0.01, f.duration));
      const e = easeInOutCubic(t);

      f.cassette.group.position.lerpVectors(f.fromPos, f.toPos, e);
      f.cassette.group.position.y += Math.sin(e * Math.PI) * f.arcHeight;
      f.cassette.group.rotation.set(
        THREE.MathUtils.lerp(f.fromRot.x, f.toRot.x, e),
        THREE.MathUtils.lerp(f.fromRot.y, f.toRot.y, e),
        THREE.MathUtils.lerp(f.fromRot.z, f.toRot.z, e)
      );

      if (t >= 1) {
        this.flights.splice(i, 1);
        f.onDone?.();
      }
    }

    // Animate the Hero Open Box lid & smooth vertical hover-lift of the 10 3D cassettes inside!
    const targetOpenLid = this.station === 'box' ? -1.42 : 0;
    this.openBoxLidAngle +=
      (targetOpenLid - this.openBoxLidAngle) * Math.min(1, dt * (this.calm ? 16 : 7.5));
    this.openBoxLidPivot.rotation.x = this.openBoxLidAngle;

    for (const entry of this.openBoxCassettes) {
      const targetLift =
        this.station === 'box' && this.hoveredOpenBoxIdx === entry.trackIdx ? 1 : 0;
      entry.hoverLift +=
        (targetLift - entry.hoverLift) * Math.min(1, dt * (this.calm ? 16 : 11));
      entry.view.group.position.set(
        entry.basePos.x,
        entry.basePos.y + entry.hoverLift * 0.34,
        entry.basePos.z + entry.hoverLift * 0.06
      );
      entry.view.group.rotation.x = -0.22 + entry.hoverLift * 0.16;
    }

    for (const c of this.cassettes) c.updateHover(dt, this.calm);
    for (const b of this.boxViews) b.update(dt, this.calm);
    if (this.loadedCassette) {
      if (this.loadedRewindTimer > 0) {
        this.loadedRewindTimer = Math.max(0, this.loadedRewindTimer - dt);
        const rewProg =
          this.loadedRewindTimer / Math.max(0.01, this.loadedRewindDuration);
        this.loadedCassette.updatePlayback(-dt * 7.5, true, rewProg);
      } else {
        this.loadedCassette.updatePlayback(dt, isPlaying, progress01);
      }
    }

    this.player.update(dt);

    // Subtle damped pendulum sway on the overhead pendant lamp when clicked/pulled
    if (this.overheadLampGroup) {
      if (this.calm) {
        this.pendantSwayAngle = 0;
        this.pendantSwayVel = 0;
        this.overheadLampGroup.rotation.z = 0;
      } else if (
        Math.abs(this.pendantSwayAngle) > 0.0005 ||
        Math.abs(this.pendantSwayVel) > 0.0005
      ) {
        const accel = -18.0 * this.pendantSwayAngle - 3.6 * this.pendantSwayVel;
        this.pendantSwayVel += accel * dt;
        this.pendantSwayAngle += this.pendantSwayVel * dt;
        this.overheadLampGroup.rotation.z = this.pendantSwayAngle;
      }
    }

    if (this.dustPoints && !this.calm) {
      this.dustPoints.rotation.y = Math.sin(wallTime * 0.08) * 0.04;
      this.dustPoints.position.y = Math.sin(wallTime * 0.28) * 0.08;
    }

    // Only re-render shadow map when cassettes are flying or layout just changed
    if (this.flights.length > 0 || this.shadowDirtyFrames > 0) {
      this.renderer.shadowMap.needsUpdate = true;
      if (this.shadowDirtyFrames > 0) this.shadowDirtyFrames--;
    }

    // Drive live GLSL uniforms on window sky, sliding rain, komorebi sunbeams, coffee steam & film grade
    if (this.windowSkyMat) this.windowSkyMat.uniforms.u_time.value = wallTime;
    if (this.windowGlassMat) this.windowGlassMat.uniforms.u_time.value = wallTime;
    if (this.coffeeSteamMat) this.coffeeSteamMat.uniforms.u_time.value = wallTime;
    if (this.overheadConeMat) this.overheadConeMat.uniforms.u_time.value = wallTime;
    if (this.filmPass) this.filmPass.uniforms.u_time.value = wallTime;
    for (const b of this.sunbeamMats) b.mat.uniforms.u_time.value = wallTime;
    for (const g of this.goboMats) g.mat.uniforms.u_time.value = wallTime;

    // Fast single-pass render by default; use EffectComposer only when 3D Bloom is enabled!
    if (this.composer && this.roomBloomEnabled && !this.calm) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  public dispose(): void {
    for (const c of this.cassettes) c.dispose();
    for (const b of this.boxViews) b.dispose();
    for (const entry of this.openBoxCassettes) entry.view.dispose();
    this.ephemeralLoadedCassette?.dispose();
    this.openBoxTagTexture?.dispose();
    this.workbenchCassette?.dispose();
    this.player.dispose();
    this.composer?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
