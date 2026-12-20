import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { CLASH_CRIMSON_HEX, getEnamelSwatch } from './palette';
import {
  cellToWorld3D,
  CUBE_HALF_SIZE,
  FACE_BASES,
  findAdjacentStep,
  localDirToWorld3D,
  sharedEdgeMidpointWorld3D,
} from './surface';
import { CubeCoreTextureCache } from './textures';
import type { SurfaceArrow, SurfaceCell, Vec3 } from './types';

const TAP_MOVE_THRESHOLD_PX = 8;
const TAP_MAX_DURATION_MS = 450;
const DOUBLE_TAP_WINDOW_MS = 300;
const DEFAULT_THETA = Math.PI * 0.23;
const DEFAULT_PHI = 1.07;

const FLAT_LIFT = 0.011;
const ESCAPE_EXTENSION_UNITS = 3.9;

interface PathSamplePoint {
  readonly pos: THREE.Vector3;
  readonly normal: THREE.Vector3;
  readonly dist: number;
}

interface SampledArrowPath {
  readonly samples: readonly PathSamplePoint[];
  readonly restLength: number;
  readonly totalLength: number;
}

interface ArrowVisual {
  readonly id: number;
  readonly arrow: SurfaceArrow;
  readonly group: THREE.Group;
  readonly ribbonMesh: THREE.Mesh;
  readonly ribbonGeom: THREE.BufferGeometry;
  readonly maxRibbonPoints: number;
  readonly tailCapMesh: THREE.Mesh;
  readonly headMesh: THREE.Mesh;
  readonly hitMeshes: THREE.Mesh[];
  readonly material: THREE.MeshBasicMaterial;
  readonly baseColor: THREE.Color;
  readonly hintHighlightColor: THREE.Color;
  readonly path: SampledArrowPath;
  readonly halfW: number;
  readonly headTrim: number;
  state: 'idle' | 'escaping' | 'clashing';
}

interface EscapeAnim {
  readonly visual: ArrowVisual;
  elapsed: number;
  readonly duration: number;
}

interface ClashAnim {
  readonly visual: ArrowVisual;
  readonly lungeDist: number;
  elapsed: number;
  readonly duration: number;
}

interface ClashMarkerFX {
  readonly group: THREE.Group;
  readonly material: THREE.MeshBasicMaterial;
  readonly geometries: readonly THREE.BufferGeometry[];
  elapsed: number;
  readonly duration: number;
}

interface ParticlePiece {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.MeshBasicMaterial;
  readonly velocity: THREE.Vector3;
  readonly spin: THREE.Vector3;
  elapsed: number;
  readonly life: number;
}

export interface SceneCallbacks {
  onTapArrow(arrowId: number): void;
  onUserOrbit?(): void;
}

function v3(v: Vec3): THREE.Vector3 {
  return new THREE.Vector3(v.x, v.y, v.z);
}

function getCubeBevelRadius(gridSize: number): number {
  const cellStep = (2 * CUBE_HALF_SIZE) / gridSize;
  return Math.min(0.02, cellStep * 0.075);
}

function getFlatRibbonMetrics(gridSize: number): {
  cellStep: number;
  halfW: number;
  lift: number;
  headTrim: number;
} {
  const cellStep = (2 * CUBE_HALF_SIZE) / gridSize;
  // Slightly wider relative stroke on dense 8x8-10x10 grids so arrows stay crisp on 390px screens
  const widthRatio = Math.min(0.185, 0.14 + Math.max(0, gridSize - 4) * 0.0075);
  const halfW = cellStep * widthRatio;
  const lift = FLAT_LIFT;
  const headTrim = cellStep * 0.105;
  return { cellStep, halfW, lift, headTrim };
}

/**
 * Builds an exact arc-length parameterized surface path flush against the cube skin:
 * - Clean quadratic Bezier fillets on same-face 90-degree turns
 * - Tight tape-like fold arcs hugging the micro-beveled cube edges at cubeBevel + lift
 * - Straight off-edge escape extension along headDir for flat slither exit
 */
function buildSampledArrowPath(gridSize: number, arrow: SurfaceArrow): SampledArrowPath {
  const { cellStep, lift } = getFlatRibbonMetrics(gridSize);
  const cubeBevel = getCubeBevelRadius(gridSize);
  const filletDist = cellStep * 0.3;

  const rawPos: THREE.Vector3[] = [];
  const rawNorm: THREE.Vector3[] = [];

  const pushPoint = (p: THREE.Vector3, n: THREE.Vector3): void => {
    const prev = rawPos[rawPos.length - 1];
    if (prev && prev.distanceToSquared(p) < 1e-9) return;
    rawPos.push(p.clone());
    rawNorm.push(n.clone().normalize());
  };

  const cells = arrow.cells;
  const centers = cells.map((c) => v3(cellToWorld3D(gridSize, c, lift, CUBE_HALF_SIZE)));
  const faceNormals = cells.map((c) => v3(FACE_BASES[c.face]!.normal));

  for (let i = 0; i < cells.length; i++) {
    const curCell = cells[i]!;
    const curCenter = centers[i]!;
    const curNormal = faceNormals[i]!;

    // Smooth rounded corner fillet on ANY 90-degree turn on curCell.face
    // (including turns immediately after or immediately before wrapping over a cube edge!)
    let addedFillet = false;
    if (i > 0 && i < cells.length - 1) {
      const prevCell = cells[i - 1]!;
      const nextCell = cells[i + 1]!;
      const stepIn = findAdjacentStep(gridSize, prevCell, curCell);
      const stepOut = findAdjacentStep(gridSize, curCell, nextCell);
      if (stepIn && stepOut) {
        const dirIn = v3(localDirToWorld3D(curCell.face, stepIn.arriveDir));
        const dirOut = v3(localDirToWorld3D(curCell.face, stepOut.leaveDir));
        if (dirIn.dot(dirOut) < 0.5) {
          const p0 = curCenter.clone().addScaledVector(dirIn, -filletDist);
          const p1 = curCenter.clone();
          const p2 = curCenter.clone().addScaledVector(dirOut, filletDist);
          const steps = 6;
          for (let s = 0; s <= steps; s++) {
            const t = s / steps;
            const omt = 1 - t;
            const pt = new THREE.Vector3()
              .addScaledVector(p0, omt * omt)
              .addScaledVector(p1, 2 * omt * t)
              .addScaledVector(p2, t * t);
            pushPoint(pt, curNormal);
          }
          addedFillet = true;
        }
      }
    }

    if (!addedFillet) {
      pushPoint(curCenter, curNormal);
    }

    // Crisp tape-like fold wrap hugging the cube edge when crossing onto an adjacent face
    if (i < cells.length - 1) {
      const nextCell = cells[i + 1]!;
      if (nextCell.face !== curCell.face) {
        const step = findAdjacentStep(gridSize, curCell, nextCell);
        if (step) {
          const edgeMid = v3(
            sharedEdgeMidpointWorld3D(gridSize, curCell, step.leaveDir, CUBE_HALF_SIZE)
          );
          const nA = curNormal;
          const nB = faceNormals[i + 1]!;
          const arcCenter = edgeMid
            .clone()
            .addScaledVector(nA, -cubeBevel)
            .addScaledVector(nB, -cubeBevel);
          const arcR = cubeBevel + lift;
          const arcSteps = 4;
          for (let s = 0; s <= arcSteps; s++) {
            const ang = (s / arcSteps) * (Math.PI * 0.5);
            const nInterp = new THREE.Vector3()
              .addScaledVector(nA, Math.cos(ang))
              .addScaledVector(nB, Math.sin(ang))
              .normalize();
            const pt = arcCenter.clone().addScaledVector(nInterp, arcR);
            pushPoint(pt, nInterp);
          }
        }
      }
    }
  }

  const samples: PathSamplePoint[] = [];
  let accum = 0;
  for (let i = 0; i < rawPos.length; i++) {
    if (i > 0) {
      accum += rawPos[i]!.distanceTo(rawPos[i - 1]!);
    }
    samples.push({
      pos: rawPos[i]!,
      normal: rawNorm[i]!,
      dist: accum,
    });
  }

  const restLength = accum;

  // Straight off-edge escape extension along headDir on head.face
  const headCell = cells[cells.length - 1]!;
  const headNormal = v3(FACE_BASES[headCell.face]!.normal);
  const headDir3D = v3(localDirToWorld3D(headCell.face, arrow.headDir));
  const headPos = samples[samples.length - 1]!.pos;
  const escapeEnd = headPos.clone().addScaledVector(headDir3D, ESCAPE_EXTENSION_UNITS);
  const totalLength = restLength + ESCAPE_EXTENSION_UNITS;

  samples.push({
    pos: escapeEnd,
    normal: headNormal,
    dist: totalLength,
  });

  return { samples, restLength, totalLength };
}

function samplePathAt(
  path: SampledArrowPath,
  dist: number,
  outPos: THREE.Vector3,
  outNormal: THREE.Vector3,
  outTangent: THREE.Vector3
): void {
  const samples = path.samples;
  const clamped = Math.max(0, Math.min(path.totalLength, dist));

  let lo = 0;
  let hi = samples.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (samples[mid]!.dist <= clamped) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const a = samples[lo]!;
  const b = samples[hi]!;
  const span = b.dist - a.dist;
  const t = span > 1e-6 ? (clamped - a.dist) / span : 0;

  outPos.lerpVectors(a.pos, b.pos, t);
  outNormal.lerpVectors(a.normal, b.normal, t).normalize();
  outTangent.subVectors(b.pos, a.pos);
  if (outTangent.lengthSq() < 1e-10) {
    outTangent.set(1, 0, 0);
  } else {
    outTangent.normalize();
  }
}

/**
 * Pre-allocates a flat 2D ribbon strip BufferGeometry (2 vertices per path knot).
 * Uses exact clipped polyline knots so tight cube edge wraps never clip into the cube.
 */
function createFlatRibbonGeometry(maxPoints: number): THREE.BufferGeometry {
  const positions = new Float32Array(maxPoints * 2 * 3);
  const indices: number[] = [];

  for (let i = 0; i < maxPoints - 1; i++) {
    const a = i * 2;
    const b = i * 2 + 1;
    const c = (i + 1) * 2;
    const d = (i + 1) * 2 + 1;
    indices.push(a, c, b);
    indices.push(b, c, d);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setIndex(indices);
  geom.setDrawRange(0, 0);
  return geom;
}

const _tmpPos = new THREE.Vector3();
const _tmpNorm = new THREE.Vector3();
const _tmpTan = new THREE.Vector3();
const _tmpTanPrev = new THREE.Vector3();
const _tmpTanNext = new THREE.Vector3();
const _tmpSide = new THREE.Vector3();
const _tmpOrthoN = new THREE.Vector3();
const _tmpMat = new THREE.Matrix4();

// Reusable scratch buffers for zero-GC clipped polyline extraction
const _clipPos: THREE.Vector3[] = [];
const _clipNorm: THREE.Vector3[] = [];

function ensureClipCapacity(needed: number): void {
  while (_clipPos.length < needed) {
    _clipPos.push(new THREE.Vector3());
    _clipNorm.push(new THREE.Vector3());
  }
}

function updateArrowVisualAlongPath(visual: ArrowVisual, travelOffset: number): void {
  const { path, ribbonGeom, maxRibbonPoints, halfW, headTrim } = visual;
  const sStart = Math.max(0, Math.min(path.totalLength - 0.01, travelOffset));
  const shaftLen = Math.max(0.015, path.restLength - headTrim);
  const sEnd = Math.min(path.totalLength, sStart + shaftLen);

  ensureClipCapacity(maxRibbonPoints);
  let count = 0;

  if (sEnd - sStart > 1e-4) {
    // 1. Start point at sStart
    samplePathAt(path, sStart, _clipPos[count]!, _clipNorm[count]!, _tmpTan);
    count++;

    // 2. Every interior exact path knot strictly inside (sStart, sEnd)
    const samples = path.samples;
    for (let i = 0; i < samples.length && count < maxRibbonPoints - 1; i++) {
      const s = samples[i]!;
      if (s.dist > sStart + 1e-5 && s.dist < sEnd - 1e-5) {
        _clipPos[count]!.copy(s.pos);
        _clipNorm[count]!.copy(s.normal);
        count++;
      }
    }

    // 3. End point at sEnd
    samplePathAt(path, sEnd, _clipPos[count]!, _clipNorm[count]!, _tmpTan);
    count++;
  }

  const posAttr = ribbonGeom.getAttribute('position') as THREE.BufferAttribute;
  const posArr = posAttr.array as Float32Array;

  if (count < 2) {
    ribbonGeom.setDrawRange(0, 0);
  } else {
    let vIdx = 0;
    for (let k = 0; k < count; k++) {
      const p = _clipPos[k]!;
      const n = _clipNorm[k]!;

      if (k === 0) {
        _tmpTan.subVectors(_clipPos[1]!, p);
      } else if (k === count - 1) {
        _tmpTan.subVectors(p, _clipPos[k - 1]!);
      } else {
        _tmpTanPrev.subVectors(p, _clipPos[k - 1]!);
        _tmpTanNext.subVectors(_clipPos[k + 1]!, p);
        if (_tmpTanPrev.lengthSq() > 1e-12) _tmpTanPrev.normalize();
        if (_tmpTanNext.lengthSq() > 1e-12) _tmpTanNext.normalize();
        _tmpTan.addVectors(_tmpTanPrev, _tmpTanNext);
      }

      if (_tmpTan.lengthSq() < 1e-12) {
        _tmpTan.set(1, 0, 0);
      } else {
        _tmpTan.normalize();
      }

      _tmpSide.crossVectors(n, _tmpTan);
      if (_tmpSide.lengthSq() < 1e-10) {
        _tmpSide.set(0, 1, 0);
      } else {
        _tmpSide.normalize();
      }

      const sx = _tmpSide.x * halfW;
      const sy = _tmpSide.y * halfW;
      const sz = _tmpSide.z * halfW;

      // Left edge vertex
      posArr[vIdx++] = p.x - sx;
      posArr[vIdx++] = p.y - sy;
      posArr[vIdx++] = p.z - sz;
      // Right edge vertex
      posArr[vIdx++] = p.x + sx;
      posArr[vIdx++] = p.y + sy;
      posArr[vIdx++] = p.z + sz;
    }

    posAttr.needsUpdate = true;
    ribbonGeom.setDrawRange(0, (count - 1) * 6);
    ribbonGeom.computeBoundingSphere();
  }

  // Orient flat 2D rounded tail semicircle at sStart
  samplePathAt(path, sStart, _tmpPos, _tmpNorm, _tmpTan);
  _tmpSide.crossVectors(_tmpNorm, _tmpTan);
  if (_tmpSide.lengthSq() < 1e-10) _tmpSide.set(0, 1, 0);
  else _tmpSide.normalize();
  _tmpOrthoN.crossVectors(_tmpTan, _tmpSide).normalize();
  _tmpMat.makeBasis(_tmpTan, _tmpSide, _tmpOrthoN);
  visual.tailCapMesh.position.copy(_tmpPos).addScaledVector(_tmpOrthoN, 0.0002);
  visual.tailCapMesh.quaternion.setFromRotationMatrix(_tmpMat);
  visual.tailCapMesh.scale.set(halfW, halfW, 1);

  // Orient razor-sharp flat 2D chevron arrowhead flush on the head face
  const headDist = Math.min(path.totalLength, sStart + path.restLength);
  samplePathAt(path, headDist, _tmpPos, _tmpNorm, _tmpTan);
  _tmpSide.crossVectors(_tmpNorm, _tmpTan);
  if (_tmpSide.lengthSq() < 1e-10) _tmpSide.set(0, 1, 0);
  else _tmpSide.normalize();
  _tmpOrthoN.crossVectors(_tmpTan, _tmpSide).normalize();
  _tmpMat.makeBasis(_tmpTan, _tmpSide, _tmpOrthoN);
  visual.headMesh.position.copy(_tmpPos).addScaledVector(_tmpOrthoN, 0.0005);
  visual.headMesh.quaternion.setFromRotationMatrix(_tmpMat);
}

/**
 * Builds a razor-sharp flat 2D triangular/chevron dart lying completely flush
 * in local XY (z = 0) with its sharp apex pointing along +X.
 */
function createFlatArrowheadGeometry(gridSize: number): THREE.BufferGeometry {
  const { cellStep, halfW } = getFlatRibbonMetrics(gridSize);
  const tipX = cellStep * 0.43;
  const wingBackX = -cellStep * 0.24;
  const wingHalfY = Math.max(halfW * 2.15, cellStep * 0.34);
  const notchX = -cellStep * 0.09;

  const shape = new THREE.Shape();
  shape.moveTo(tipX, 0);
  shape.lineTo(wingBackX, wingHalfY);
  shape.lineTo(notchX, 0);
  shape.lineTo(wingBackX, -wingHalfY);
  shape.closePath();

  return new THREE.ShapeGeometry(shape, 1);
}

export class CubeAwayScene3D {
  private readonly container: HTMLElement;
  private readonly callbacks: SceneCallbacks;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly boardGroup: THREE.Group;
  private readonly fxGroup: THREE.Group;
  private readonly textureCache: CubeCoreTextureCache;
  private readonly raycaster = new THREE.Raycaster();

  private readonly tailCapGeom: THREE.CircleGeometry;
  private readonly particleGeom: THREE.PlaneGeometry;
  private readonly hitMaterial: THREE.MeshBasicMaterial;
  private readonly clashColor = new THREE.Color(CLASH_CRIMSON_HEX);

  private currentGridSize = 4;
  private cubeCoreMesh: THREE.Mesh | null = null;
  private sharedArrowheadGeom: THREE.BufferGeometry | null = null;
  private sharedHitboxGeom: THREE.BoxGeometry | null = null;

  private arrowVisuals = new Map<number, ArrowVisual>();
  private escapeAnims: EscapeAnim[] = [];
  private clashAnims: ClashAnim[] = [];
  private clashMarkers: ClashMarkerFX[] = [];
  private particles: ParticlePiece[] = [];

  // Hint guide line & pulse
  private hintArrowId: number | null = null;
  private hintGuideGroup: THREE.Group;

  // Camera spherical orbit state
  private theta = DEFAULT_THETA;
  private phi = DEFAULT_PHI;
  private radius = 6.2;
  private defaultRadius = 6.2;
  private minRadius = 3.6;
  private maxRadius = 11.5;

  private targetTheta = DEFAULT_THETA;
  private targetPhi = DEFAULT_PHI;
  private targetRadius = 6.2;

  // Pointer & pinch tracking
  private activePointers = new Map<number, { x: number; y: number }>();
  private primaryPointerId: number | null = null;
  private downX = 0;
  private downY = 0;
  private lastX = 0;
  private lastY = 0;
  private downTimeMs = 0;
  private draggedBeyondThreshold = false;
  private pinchStartDist = 0;
  private pinchStartRadius = 6.2;
  private lastEmptyTapMs = 0;

  private clockTime = 0;
  private rafId: number | null = null;
  private lastFrameMs = 0;
  private paused = false;
  private disposed = false;
  private resizeObserver: ResizeObserver;

  constructor(container: HTMLElement, callbacks: SceneCallbacks) {
    this.container = container;
    this.callbacks = callbacks;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#F3EFE7');

    this.camera = new THREE.PerspectiveCamera(35, 1, 0.1, 80);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = false;
    this.renderer.toneMapping = THREE.NoToneMapping;

    const canvas = this.renderer.domElement;
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.touchAction = 'none';
    this.container.appendChild(canvas);

    // Clean luminous matte lighting so alabaster faces stay bright while keeping crisp 3-face tonal separation
    const ambient = new THREE.AmbientLight('#FAF8F4', 0.42);
    this.scene.add(ambient);

    const hemi = new THREE.HemisphereLight('#FFFFFF', '#E6DFD3', 1.62);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight('#FFFDF8', 0.56);
    keyLight.position.set(5.5, 9.5, 7.5);
    this.scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight('#EEF3FA', 0.28);
    fillLight.position.set(-6.5, -3.5, -5.5);
    this.scene.add(fillLight);

    this.boardGroup = new THREE.Group();
    this.fxGroup = new THREE.Group();
    this.hintGuideGroup = new THREE.Group();
    this.scene.add(this.boardGroup);
    this.scene.add(this.fxGroup);
    this.scene.add(this.hintGuideGroup);

    this.textureCache = new CubeCoreTextureCache(this.renderer.capabilities.getMaxAnisotropy());
    // Backward semicircle (-X half-disk) for clean rounded flat tail cap with zero overlap
    this.tailCapGeom = new THREE.CircleGeometry(1, 12, Math.PI * 0.5, Math.PI);
    this.particleGeom = new THREE.PlaneGeometry(0.11, 0.11);
    this.hitMaterial = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      colorWrite: false,
    });

    this.bindInputEvents(canvas);
    this.handleResize();

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);

    this.lastFrameMs = performance.now();
    this.startLoop();
  }

  /**
   * Loads a crisp matte N x N cube core and all active flat 2D surface arrows.
   */
  loadBoard(gridSize: number, activeArrows: readonly SurfaceArrow[], resetCamera = true): void {
    this.clearVisuals();
    this.currentGridSize = gridSize;

    this.sharedArrowheadGeom?.dispose();
    this.sharedArrowheadGeom = createFlatArrowheadGeometry(gridSize);

    const { cellStep } = getFlatRibbonMetrics(gridSize);
    this.sharedHitboxGeom?.dispose();
    this.sharedHitboxGeom = new THREE.BoxGeometry(cellStep * 0.96, cellStep * 0.96, 0.06);

    // Crisp matte alabaster cube core with micro-beveled edges and 1024px grid skin
    const cubeBevel = getCubeBevelRadius(gridSize);
    const coreSize = CUBE_HALF_SIZE * 2;
    const coreGeom = new RoundedBoxGeometry(coreSize, coreSize, coreSize, 2, cubeBevel);
    const gridTex = this.textureCache.getFaceGridTexture(gridSize);
    const coreMat = new THREE.MeshLambertMaterial({
      map: gridTex,
    });
    const coreMesh = new THREE.Mesh(coreGeom, coreMat);
    coreMesh.userData['isCubeCore'] = true;
    this.cubeCoreMesh = coreMesh;
    this.boardGroup.add(coreMesh);

    for (const arrow of activeArrows) {
      this.addArrowVisual(arrow);
    }

    this.computeCameraFraming(resetCamera);
  }

  private computeCameraFraming(resetAngles: boolean): void {
    const boundingR = Math.sqrt(3) * CUBE_HALF_SIZE + 0.08;
    const aspect = this.camera.aspect || 0.46;
    const vFovRad = THREE.MathUtils.degToRad(this.camera.fov);
    const hFovRad = 2 * Math.atan(Math.tan(vFovRad / 2) * aspect);
    const limitingFov = Math.min(vFovRad, hFovRad);

    const fitDistance = (boundingR / Math.sin(limitingFov / 2)) * 1.15;
    this.defaultRadius = Math.max(4.7, fitDistance);
    this.minRadius = Math.max(3.1, this.defaultRadius * 0.52);
    this.maxRadius = this.defaultRadius * 1.75;

    if (resetAngles) {
      this.targetTheta = DEFAULT_THETA;
      this.targetPhi = DEFAULT_PHI;
      this.targetRadius = this.defaultRadius;
      this.theta = this.targetTheta;
      this.phi = this.targetPhi;
      this.radius = this.targetRadius;
      this.applyCameraPosition();
    } else {
      this.targetRadius = Math.min(this.maxRadius, Math.max(this.minRadius, this.targetRadius));
    }
  }

  private addArrowVisual(arrow: SurfaceArrow): void {
    const swatch = getEnamelSwatch(arrow.colorIndex);
    const baseColor = new THREE.Color(swatch.bodyHex);
    const hintHighlightColor = new THREE.Color(swatch.emissiveHintHex);

    const material = new THREE.MeshBasicMaterial({
      color: baseColor.clone(),
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
      toneMapped: false,
    });

    const path = buildSampledArrowPath(this.currentGridSize, arrow);
    const { halfW, headTrim, lift } = getFlatRibbonMetrics(this.currentGridSize);
    const maxRibbonPoints = path.samples.length + 2;
    const ribbonGeom = createFlatRibbonGeometry(maxRibbonPoints);

    const ribbonMesh = new THREE.Mesh(ribbonGeom, material);
    const tailCapMesh = new THREE.Mesh(this.tailCapGeom, material);
    const headMesh = new THREE.Mesh(this.sharedArrowheadGeom!, material);

    const group = new THREE.Group();
    group.add(ribbonMesh, tailCapMesh, headMesh);

    // Generous invisible per-cell tap hitboxes lying just above the cube face (occluded by cubeCoreMesh)
    const hitMeshes: THREE.Mesh[] = [];
    for (const cell of arrow.cells) {
      const basis = FACE_BASES[cell.face]!;
      const hitMesh = new THREE.Mesh(this.sharedHitboxGeom!, this.hitMaterial);
      const pos = v3(cellToWorld3D(this.currentGridSize, cell, lift + 0.03, CUBE_HALF_SIZE));
      hitMesh.position.copy(pos);
      const m = new THREE.Matrix4().makeBasis(v3(basis.right), v3(basis.up), v3(basis.normal));
      hitMesh.quaternion.setFromRotationMatrix(m);
      hitMesh.userData['arrowId'] = arrow.id;
      group.add(hitMesh);
      hitMeshes.push(hitMesh);
    }

    const visual: ArrowVisual = {
      id: arrow.id,
      arrow,
      group,
      ribbonMesh,
      ribbonGeom,
      maxRibbonPoints,
      tailCapMesh,
      headMesh,
      hitMeshes,
      material,
      baseColor,
      hintHighlightColor,
      path,
      halfW,
      headTrim,
      state: 'idle',
    };

    updateArrowVisualAlongPath(visual, 0);
    this.boardGroup.add(group);
    this.arrowVisuals.set(arrow.id, visual);
  }

  /**
   * Restores an arrow via Undo immediately back onto the cube.
   */
  restoreArrow(arrow: SurfaceArrow): void {
    for (let i = this.escapeAnims.length - 1; i >= 0; i--) {
      if (this.escapeAnims[i]!.visual.id === arrow.id) {
        const anim = this.escapeAnims[i]!;
        this.disposeArrowVisual(anim.visual);
        this.escapeAnims.splice(i, 1);
      }
    }
    if (!this.arrowVisuals.has(arrow.id)) {
      this.addArrowVisual(arrow);
    }
  }

  /**
   * Glides the flat 2D ribbon forward along its track and shoots smoothly off the cube edge.
   */
  animateArrowClear(arrowId: number): void {
    const visual = this.arrowVisuals.get(arrowId);
    if (!visual) return;

    this.arrowVisuals.delete(arrowId);
    if (this.hintArrowId === arrowId) {
      this.setHintArrow(null);
    }

    this.clashAnims = this.clashAnims.filter((a) => a.visual.id !== arrowId);

    visual.state = 'escaping';
    visual.material.color.copy(visual.baseColor);
    visual.material.transparent = true;
    visual.material.opacity = 1;

    for (const hm of visual.hitMeshes) {
      hm.visible = false;
    }

    const duration = Math.min(0.44, Math.max(0.3, 0.26 + visual.path.restLength * 0.042));
    this.escapeAnims.push({
      visual,
      elapsed: 0,
      duration,
    });
  }

  /**
   * Lunges a blocked arrow slightly toward its obstacle, flashes crimson, pops a crisp
   * flat 2D crimson ring + X on the exact blocking cell, and recoils back to rest.
   */
  animateArrowBlocked(arrowId: number, hitCell: SurfaceCell, freeSteps: number): void {
    const visual = this.arrowVisuals.get(arrowId);
    if (!visual) return;

    this.clashAnims = this.clashAnims.filter((a) => a.visual.id !== arrowId);
    visual.state = 'clashing';

    const { cellStep } = getFlatRibbonMetrics(this.currentGridSize);
    const lungeDist = Math.min(cellStep * 0.34, Math.max(cellStep * 0.16, (freeSteps + 0.22) * cellStep));

    this.clashAnims.push({
      visual,
      lungeDist,
      elapsed: 0,
      duration: 0.32,
    });

    this.spawnClashMarker(hitCell);
  }

  private spawnClashMarker(hitCell: SurfaceCell): void {
    const { cellStep, lift } = getFlatRibbonMetrics(this.currentGridSize);
    const basis = FACE_BASES[hitCell.face]!;

    const markerMat = new THREE.MeshBasicMaterial({
      color: CLASH_CRIMSON_HEX,
      transparent: true,
      opacity: 0.96,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      toneMapped: false,
    });

    const ringGeom = new THREE.RingGeometry(cellStep * 0.3, cellStep * 0.43, 28);
    const barGeom = new THREE.PlaneGeometry(cellStep * 0.44, cellStep * 0.09);

    const ringMesh = new THREE.Mesh(ringGeom, markerMat);
    const xBarA = new THREE.Mesh(barGeom, markerMat);
    xBarA.rotation.z = Math.PI * 0.25;
    const xBarB = new THREE.Mesh(barGeom, markerMat);
    xBarB.rotation.z = -Math.PI * 0.25;

    const group = new THREE.Group();
    group.add(ringMesh, xBarA, xBarB);

    const pos = v3(cellToWorld3D(this.currentGridSize, hitCell, lift + 0.005, CUBE_HALF_SIZE));
    group.position.copy(pos);
    const m = new THREE.Matrix4().makeBasis(v3(basis.right), v3(basis.up), v3(basis.normal));
    group.quaternion.setFromRotationMatrix(m);
    this.fxGroup.add(group);

    this.clashMarkers.push({
      group,
      material: markerMat,
      geometries: [ringGeom, barGeom],
      elapsed: 0,
      duration: 0.48,
    });
  }

  /**
   * Highlights a clearable arrow and renders a crisp flat 2D dashed escape guide ray
   * straight from its arrowhead off the cube edge. Gently rotates the camera toward its face.
   */
  setHintArrow(arrowId: number | null): void {
    if (this.hintArrowId !== null) {
      const prev = this.arrowVisuals.get(this.hintArrowId);
      if (prev && prev.state === 'idle') {
        prev.material.color.copy(prev.baseColor);
      }
    }

    this.clearHintGuide();
    this.hintArrowId = arrowId;

    if (arrowId === null) return;
    const visual = this.arrowVisuals.get(arrowId);
    if (!visual) return;

    this.buildHintGuide(visual.arrow);

    const headCell = visual.arrow.cells[visual.arrow.cells.length - 1]!;
    const headNorm = v3(FACE_BASES[headCell.face]!.normal);
    const camDir = this.camera.position.clone().normalize();
    if (headNorm.dot(camDir) < 0.2) {
      const desiredDir = headNorm
        .clone()
        .add(new THREE.Vector3(0.32, 0.36, 0.28))
        .normalize();
      this.targetPhi = Math.max(0.28, Math.min(Math.PI - 0.28, Math.acos(desiredDir.y)));
      this.targetTheta = Math.atan2(desiredDir.x, desiredDir.z);
    }
  }

  private clearHintGuide(): void {
    while (this.hintGuideGroup.children.length > 0) {
      const child = this.hintGuideGroup.children[0]!;
      this.hintGuideGroup.remove(child);
      if (child instanceof THREE.Mesh || child instanceof THREE.Line) {
        child.geometry.dispose();
        const mat = child.material;
        if (Array.isArray(mat)) {
          mat.forEach((m) => m.dispose());
        } else {
          mat.dispose();
        }
      }
    }
  }

  private buildHintGuide(arrow: SurfaceArrow): void {
    const headCell = arrow.cells[arrow.cells.length - 1]!;
    const { cellStep, lift } = getFlatRibbonMetrics(this.currentGridSize);
    const basis = FACE_BASES[headCell.face]!;
    const headNorm = v3(basis.normal);
    const dir3D = v3(localDirToWorld3D(headCell.face, arrow.headDir));
    const side3D = new THREE.Vector3().crossVectors(headNorm, dir3D).normalize();

    const start = v3(
      cellToWorld3D(this.currentGridSize, headCell, lift + 0.005, CUBE_HALF_SIZE)
    ).addScaledVector(dir3D, cellStep * 0.46);

    let cellsToEdge = 0;
    if (arrow.headDir === 0) cellsToEdge = this.currentGridSize - 1 - headCell.u;
    else if (arrow.headDir === 1) cellsToEdge = headCell.u;
    else if (arrow.headDir === 2) cellsToEdge = this.currentGridSize - 1 - headCell.v;
    else cellsToEdge = headCell.v;

    const guideLength = (cellsToEdge + 0.5) * cellStep + 0.32;
    const dashLen = Math.min(0.11, Math.max(0.055, cellStep * 0.24));
    const gapLen = Math.min(0.075, Math.max(0.038, cellStep * 0.16));
    const stride = dashLen + gapLen;
    const dashWidth = Math.min(0.038, Math.max(0.022, cellStep * 0.095));

    const dashMat = new THREE.MeshBasicMaterial({
      color: '#B84A2D',
      transparent: true,
      opacity: 0.94,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      toneMapped: false,
    });

    const basisMat = new THREE.Matrix4().makeBasis(dir3D, side3D, headNorm);
    const dashQuat = new THREE.Quaternion().setFromRotationMatrix(basisMat);

    for (let d = 0; d < guideLength - dashLen * 0.45; d += stride) {
      const segLen = Math.min(dashLen, guideLength - d);
      const geom = new THREE.PlaneGeometry(segLen, dashWidth);
      const mesh = new THREE.Mesh(geom, dashMat.clone());
      mesh.position.copy(start).addScaledVector(dir3D, d + segLen * 0.5);
      mesh.quaternion.copy(dashQuat);
      this.hintGuideGroup.add(mesh);
    }

    // Crisp flat 2D chevron pointer at the tip of the hint ray
    const tipShape = new THREE.Shape();
    const tipL = dashWidth * 2.5;
    const tipW = dashWidth * 1.8;
    tipShape.moveTo(tipL, 0);
    tipShape.lineTo(-tipL * 0.45, tipW);
    tipShape.lineTo(-tipL * 0.1, 0);
    tipShape.lineTo(-tipL * 0.45, -tipW);
    tipShape.closePath();

    const tipGeom = new THREE.ShapeGeometry(tipShape, 1);
    const tipMesh = new THREE.Mesh(tipGeom, dashMat);
    tipMesh.position.copy(start).addScaledVector(dir3D, guideLength + dashWidth * 0.6);
    tipMesh.quaternion.copy(dashQuat);
    this.hintGuideGroup.add(tipMesh);
  }

  /**
   * Flat graphic confetti flutter burst in our ink palette on stage completion.
   */
  spawnStageClearBurst(): void {
    const colors = ['#2E5FA1', '#C95238', '#1E7C6D', '#D89624', '#7E427A'];
    for (let i = 0; i < 24; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: colors[i % colors.length]!,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 1,
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(this.particleGeom, mat);
      const theta = (i / 24) * Math.PI * 2 + Math.random() * 0.25;
      const elev = (Math.random() - 0.3) * 1.2;
      const speed = 2.4 + Math.random() * 2.2;
      mesh.position.set(
        (Math.random() - 0.5) * 0.5,
        (Math.random() - 0.5) * 0.5,
        (Math.random() - 0.5) * 0.5
      );
      this.fxGroup.add(mesh);
      this.particles.push({
        mesh,
        material: mat,
        velocity: new THREE.Vector3(
          Math.cos(theta) * Math.cos(elev) * speed,
          Math.sin(elev) * speed + 1.4,
          Math.sin(theta) * Math.cos(elev) * speed
        ),
        spin: new THREE.Vector3(
          (Math.random() - 0.5) * 8,
          (Math.random() - 0.5) * 8,
          (Math.random() - 0.5) * 8
        ),
        elapsed: 0,
        life: 0.85 + Math.random() * 0.3,
      });
    }
  }

  recenterCamera(): void {
    this.targetTheta = DEFAULT_THETA;
    this.targetPhi = DEFAULT_PHI;
    this.targetRadius = this.defaultRadius;
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
  }

  private disposeArrowVisual(visual: ArrowVisual): void {
    this.boardGroup.remove(visual.group);
    visual.ribbonGeom.dispose();
    visual.material.dispose();
  }

  private clearVisuals(): void {
    for (const visual of this.arrowVisuals.values()) {
      this.disposeArrowVisual(visual);
    }
    this.arrowVisuals.clear();

    for (const anim of this.escapeAnims) {
      this.disposeArrowVisual(anim.visual);
    }
    this.escapeAnims = [];
    this.clashAnims = [];

    for (const marker of this.clashMarkers) {
      this.fxGroup.remove(marker.group);
      for (const g of marker.geometries) g.dispose();
      marker.material.dispose();
    }
    this.clashMarkers = [];

    if (this.cubeCoreMesh) {
      this.boardGroup.remove(this.cubeCoreMesh);
      this.cubeCoreMesh.geometry.dispose();
      if (Array.isArray(this.cubeCoreMesh.material)) {
        this.cubeCoreMesh.material.forEach((m) => m.dispose());
      } else {
        this.cubeCoreMesh.material.dispose();
      }
      this.cubeCoreMesh = null;
    }

    this.hintArrowId = null;
    this.clearHintGuide();
  }

  private applyCameraPosition(): void {
    const sinPhi = Math.sin(this.phi);
    const x = this.radius * sinPhi * Math.sin(this.theta);
    const y = this.radius * Math.cos(this.phi);
    const z = this.radius * sinPhi * Math.cos(this.theta);
    this.camera.position.set(x, y, z);
    this.camera.lookAt(0, 0, 0);
  }

  private handleResize(): void {
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
    this.computeCameraFraming(false);
    this.applyCameraPosition();
  }

  private bindInputEvents(canvas: HTMLCanvasElement): void {
    const onPointerDown = (e: PointerEvent) => {
      if (this.paused) return;
      canvas.setPointerCapture(e.pointerId);
      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (this.activePointers.size === 1) {
        this.primaryPointerId = e.pointerId;
        this.downX = e.clientX;
        this.downY = e.clientY;
        this.lastX = e.clientX;
        this.lastY = e.clientY;
        this.downTimeMs = performance.now();
        this.draggedBeyondThreshold = false;
      } else if (this.activePointers.size === 2) {
        this.draggedBeyondThreshold = true;
        const pts = Array.from(this.activePointers.values());
        this.pinchStartDist = Math.hypot(pts[1]!.x - pts[0]!.x, pts[1]!.y - pts[0]!.y);
        this.pinchStartRadius = this.targetRadius;
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!this.activePointers.has(e.pointerId)) return;
      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (this.activePointers.size === 2) {
        const pts = Array.from(this.activePointers.values());
        const dist = Math.hypot(pts[1]!.x - pts[0]!.x, pts[1]!.y - pts[0]!.y);
        if (this.pinchStartDist > 8 && dist > 8) {
          const ratio = this.pinchStartDist / dist;
          this.targetRadius = Math.min(
            this.maxRadius,
            Math.max(this.minRadius, this.pinchStartRadius * ratio)
          );
        }
        return;
      }

      if (e.pointerId === this.primaryPointerId) {
        const totalMove = Math.hypot(e.clientX - this.downX, e.clientY - this.downY);
        if (totalMove > TAP_MOVE_THRESHOLD_PX) {
          if (!this.draggedBeyondThreshold) {
            this.draggedBeyondThreshold = true;
            this.callbacks.onUserOrbit?.();
          }
        }
        if (this.draggedBeyondThreshold) {
          const dx = e.clientX - this.lastX;
          const dy = e.clientY - this.lastY;
          this.targetTheta -= dx * 0.0078;
          this.targetPhi = Math.max(0.16, Math.min(Math.PI - 0.16, this.targetPhi - dy * 0.0078));
        }
        this.lastX = e.clientX;
        this.lastY = e.clientY;
      }
    };

    const onPointerUpOrCancel = (e: PointerEvent) => {
      if (canvas.hasPointerCapture(e.pointerId)) {
        try {
          canvas.releasePointerCapture(e.pointerId);
        } catch {
          // Ignore already-released pointer
        }
      }
      const wasPrimary = e.pointerId === this.primaryPointerId;
      this.activePointers.delete(e.pointerId);

      if (wasPrimary && e.type === 'pointerup' && !this.draggedBeyondThreshold) {
        const elapsed = performance.now() - this.downTimeMs;
        if (elapsed <= TAP_MAX_DURATION_MS) {
          this.handleTapAt(e.clientX, e.clientY);
        }
      }

      if (this.activePointers.size === 1) {
        const [remainingId, pos] = Array.from(this.activePointers.entries())[0]!;
        this.primaryPointerId = remainingId;
        this.lastX = pos.x;
        this.lastY = pos.y;
        this.draggedBeyondThreshold = true;
      } else if (this.activePointers.size === 0) {
        this.primaryPointerId = null;
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (this.paused) return;
      e.preventDefault();
      const factor = 1 + Math.sign(e.deltaY) * 0.08;
      this.targetRadius = Math.min(this.maxRadius, Math.max(this.minRadius, this.targetRadius * factor));
    };

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUpOrCancel);
    canvas.addEventListener('pointercancel', onPointerUpOrCancel);
    canvas.addEventListener('wheel', onWheel, { passive: false });
  }

  private handleTapAt(clientX: number, clientY: number): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);

    // Include solid cube core as an occluder so tapping an empty front cell never hits a back-face arrow
    const targets: THREE.Object3D[] = [];
    if (this.cubeCoreMesh) targets.push(this.cubeCoreMesh);
    for (const visual of this.arrowVisuals.values()) {
      for (const hm of visual.hitMeshes) {
        targets.push(hm);
      }
    }

    const hits = this.raycaster.intersectObjects(targets, false);
    if (hits.length > 0) {
      const first = hits[0]!;
      if (first.object.userData['isCubeCore']) {
        return;
      }
      const arrowId = first.object.userData['arrowId'];
      if (typeof arrowId === 'number') {
        this.callbacks.onTapArrow(arrowId);
        return;
      }
    }

    const now = performance.now();
    if (now - this.lastEmptyTapMs <= DOUBLE_TAP_WINDOW_MS) {
      this.lastEmptyTapMs = 0;
      this.recenterCamera();
    } else {
      this.lastEmptyTapMs = now;
    }
  }

  private startLoop(): void {
    const tick = (nowMs: number) => {
      if (this.disposed) return;
      this.rafId = requestAnimationFrame(tick);

      const dt = Math.min(0.05, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000));
      this.lastFrameMs = nowMs;
      this.clockTime += dt;

      const damp = 1 - Math.exp(-13 * dt);
      this.theta += (this.targetTheta - this.theta) * damp;
      this.phi += (this.targetPhi - this.phi) * damp;
      this.radius += (this.targetRadius - this.radius) * damp;
      this.applyCameraPosition();

      // Update escaping flat ribbon slither animations
      for (let i = this.escapeAnims.length - 1; i >= 0; i--) {
        const anim = this.escapeAnims[i]!;
        anim.elapsed += dt;
        const p = Math.min(1, anim.elapsed / anim.duration);
        const eased = p * p * (1.25 - 0.25 * p);
        const travel = eased * (anim.visual.path.restLength + ESCAPE_EXTENSION_UNITS * 0.85);
        updateArrowVisualAlongPath(anim.visual, travel);

        if (p > 0.62) {
          anim.visual.material.opacity = Math.max(0, 1 - (p - 0.62) / 0.38);
        }

        if (p >= 1) {
          this.disposeArrowVisual(anim.visual);
          this.escapeAnims.splice(i, 1);
        }
      }

      // Update blocked clash lunges + crisp crimson flash
      for (let i = this.clashAnims.length - 1; i >= 0; i--) {
        const anim = this.clashAnims[i]!;
        anim.elapsed += dt;
        const p = Math.min(1, anim.elapsed / anim.duration);
        const pulse =
          p < 0.28
            ? Math.sin((p / 0.28) * Math.PI * 0.5)
            : Math.cos(((p - 0.28) / 0.72) * Math.PI * 0.5);
        const offset = Math.max(0, pulse) * anim.lungeDist;
        updateArrowVisualAlongPath(anim.visual, offset);

        const flashWeight = Math.max(0, 1 - p * 1.15);
        anim.visual.material.color
          .copy(anim.visual.baseColor)
          .lerp(this.clashColor, flashWeight * 0.92);

        if (p >= 1) {
          updateArrowVisualAlongPath(anim.visual, 0);
          anim.visual.material.color.copy(anim.visual.baseColor);
          anim.visual.state = 'idle';
          this.clashAnims.splice(i, 1);
        }
      }

      // Update blocking cell crimson ring + X markers
      for (let i = this.clashMarkers.length - 1; i >= 0; i--) {
        const marker = this.clashMarkers[i]!;
        marker.elapsed += dt;
        const p = Math.min(1, marker.elapsed / marker.duration);
        const scale = 0.82 + p * 0.38;
        marker.group.scale.set(scale, scale, 1);
        marker.material.opacity = Math.max(0, (1 - p) * 0.96);

        if (p >= 1) {
          this.fxGroup.remove(marker.group);
          for (const g of marker.geometries) g.dispose();
          marker.material.dispose();
          this.clashMarkers.splice(i, 1);
        }
      }

      // Crisp graphic pulse on hinted arrow
      if (this.hintArrowId !== null) {
        const visual = this.arrowVisuals.get(this.hintArrowId);
        if (visual && visual.state === 'idle') {
          const wave = 0.5 + 0.5 * Math.sin(this.clockTime * 5.6);
          visual.material.color
            .copy(visual.baseColor)
            .lerp(visual.hintHighlightColor, 0.35 + wave * 0.55);
        }
      }

      // Stage clear flat confetti burst
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const pt = this.particles[i]!;
        pt.elapsed += dt;
        const p = Math.min(1, pt.elapsed / pt.life);
        pt.velocity.y -= 5.4 * dt;
        pt.mesh.position.addScaledVector(pt.velocity, dt);
        pt.mesh.rotation.x += pt.spin.x * dt;
        pt.mesh.rotation.y += pt.spin.y * dt;
        pt.mesh.rotation.z += pt.spin.z * dt;
        pt.material.opacity = Math.max(0, 1 - p * p);

        if (p >= 1) {
          this.fxGroup.remove(pt.mesh);
          pt.material.dispose();
          this.particles.splice(i, 1);
        }
      }

      this.renderer.render(this.scene, this.camera);
    };

    this.rafId = requestAnimationFrame(tick);
  }

  dispose(): void {
    this.disposed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
    }
    this.resizeObserver.disconnect();
    this.clearVisuals();
    this.sharedArrowheadGeom?.dispose();
    this.sharedHitboxGeom?.dispose();
    this.tailCapGeom.dispose();
    this.particleGeom.dispose();
    this.hitMaterial.dispose();
    this.textureCache.dispose();
    this.renderer.dispose();
  }
}
