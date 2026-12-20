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

const RADIAL_SEGMENTS = 10;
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
  readonly tubeMesh: THREE.Mesh;
  readonly tubeGeom: THREE.BufferGeometry;
  readonly tubeSegCount: number;
  readonly tailCapMesh: THREE.Mesh;
  readonly headMesh: THREE.Mesh;
  readonly hitMeshes: THREE.Mesh[];
  readonly material: THREE.MeshStandardMaterial;
  readonly baseColor: THREE.Color;
  readonly hintEmissive: THREE.Color;
  readonly path: SampledArrowPath;
  readonly rx: number;
  readonly ry: number;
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

interface ClashRingFX {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.MeshBasicMaterial;
  elapsed: number;
  readonly duration: number;
}

interface ParticlePiece {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.MeshStandardMaterial;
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
  return Math.min(0.075, cellStep * 0.28);
}

function getRibbonMetrics(gridSize: number): {
  cellStep: number;
  rx: number;
  ry: number;
  lift: number;
  headTrim: number;
} {
  const cellStep = (2 * CUBE_HALF_SIZE) / gridSize;
  const rx = Math.min(0.112, cellStep * 0.195);
  const ry = Math.min(0.08, cellStep * 0.14);
  // Slightly embedded bottom so the enamel ribbon sits flush on the porcelain cube with zero floating gap
  const lift = ry * 0.84;
  const headTrim = Math.min(0.088, cellStep * 0.14);
  return { cellStep, rx, ry, lift, headTrim };
}

/**
 * Builds an exact arc-length parameterized polyline along an arrow's surface path:
 * - Smooth corner fillets at same-face 90-degree turns
 * - Exact concentric quarter-circle arcs around 90-degree rounded cube edges
 * - Straight off-edge escape extension along headDir for smooth slither exit
 */
function buildSampledArrowPath(gridSize: number, arrow: SurfaceArrow): SampledArrowPath {
  const { cellStep, lift } = getRibbonMetrics(gridSize);
  const cubeBevel = getCubeBevelRadius(gridSize);
  const filletDist = cellStep * 0.34;

  const rawPos: THREE.Vector3[] = [];
  const rawNorm: THREE.Vector3[] = [];

  const pushPoint = (p: THREE.Vector3, n: THREE.Vector3): void => {
    const prev = rawPos[rawPos.length - 1];
    if (prev && prev.distanceToSquared(p) < 1e-8) return;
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

    // Check if cells[i-1] -> cells[i] -> cells[i+1] is a same-face 90-degree turn
    let addedFillet = false;
    if (i > 0 && i < cells.length - 1) {
      const prevCell = cells[i - 1]!;
      const nextCell = cells[i + 1]!;
      if (prevCell.face === curCell.face && nextCell.face === curCell.face) {
        const dirIn = curCenter.clone().sub(centers[i - 1]!).normalize();
        const dirOut = centers[i + 1]!.clone().sub(curCenter).normalize();
        if (dirIn.dot(dirOut) < 0.5) {
          // 90-degree bend on the same face: emit smooth quadratic Bezier fillet
          const p0 = curCenter.clone().addScaledVector(dirIn, -filletDist);
          const p1 = curCenter.clone();
          const p2 = curCenter.clone().addScaledVector(dirOut, filletDist);
          const steps = 5;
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

    // If next cell wraps onto a different face, emit concentric quarter-circle arc over the cube bevel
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
          const arcSteps = 5;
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

  // Build cumulative arc lengths up to the arrow head center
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

  // Binary search for segment containing clamped distance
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
 * Pre-allocates a ring-tube BufferGeometry whose vertices can be updated in-place
 * at zero allocation cost during smooth slither/clash animations.
 */
function createRibbonTubeGeometry(segCount: number): THREE.BufferGeometry {
  const ringVerts = RADIAL_SEGMENTS + 1;
  const vertexCount = (segCount + 1) * ringVerts;
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);

  const indices: number[] = [];
  for (let i = 0; i < segCount; i++) {
    const rowA = i * ringVerts;
    const rowB = (i + 1) * ringVerts;
    for (let j = 0; j < RADIAL_SEGMENTS; j++) {
      const a = rowA + j;
      const b = rowB + j;
      const c = rowB + j + 1;
      const d = rowA + j + 1;
      // Outward winding: (d - a) x (b - a) = N x T = +side
      indices.push(a, d, b);
      indices.push(d, c, b);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geom.setIndex(indices);
  return geom;
}

const _tmpPos = new THREE.Vector3();
const _tmpNorm = new THREE.Vector3();
const _tmpTan = new THREE.Vector3();
const _tmpSide = new THREE.Vector3();
const _tmpOrthoN = new THREE.Vector3();
const _tmpMat = new THREE.Matrix4();

function updateArrowVisualAlongPath(visual: ArrowVisual, travelOffset: number): void {
  const { path, tubeGeom, tubeSegCount, rx, ry, headTrim } = visual;
  const sStart = Math.max(0, Math.min(path.totalLength - 0.02, travelOffset));
  const shaftLen = Math.max(0.02, path.restLength - headTrim);
  const sEnd = Math.min(path.totalLength, sStart + shaftLen);

  const posAttr = tubeGeom.getAttribute('position') as THREE.BufferAttribute;
  const normAttr = tubeGeom.getAttribute('normal') as THREE.BufferAttribute;
  const posArr = posAttr.array as Float32Array;
  const normArr = normAttr.array as Float32Array;

  let vIdx = 0;

  for (let i = 0; i <= tubeSegCount; i++) {
    const frac = i / tubeSegCount;
    const d = sStart + frac * (sEnd - sStart);
    samplePathAt(path, d, _tmpPos, _tmpNorm, _tmpTan);

    // Construct twist-free frame directly from known cube surface normal
    _tmpSide.crossVectors(_tmpNorm, _tmpTan);
    if (_tmpSide.lengthSq() < 1e-8) {
      _tmpSide.set(0, 1, 0);
    } else {
      _tmpSide.normalize();
    }
    _tmpOrthoN.crossVectors(_tmpTan, _tmpSide).normalize();

    for (let j = 0; j <= RADIAL_SEGMENTS; j++) {
      const theta = (j / RADIAL_SEGMENTS) * Math.PI * 2;
      const cs = Math.cos(theta);
      const sn = Math.sin(theta);

      const ox = _tmpSide.x * (cs * rx) + _tmpOrthoN.x * (sn * ry);
      const oy = _tmpSide.y * (cs * rx) + _tmpOrthoN.y * (sn * ry);
      const oz = _tmpSide.z * (cs * rx) + _tmpOrthoN.z * (sn * ry);

      posArr[vIdx] = _tmpPos.x + ox;
      posArr[vIdx + 1] = _tmpPos.y + oy;
      posArr[vIdx + 2] = _tmpPos.z + oz;

      // Exact ellipse outward normal
      let nx = _tmpSide.x * (cs / rx) + _tmpOrthoN.x * (sn / ry);
      let ny = _tmpSide.y * (cs / rx) + _tmpOrthoN.y * (sn / ry);
      let nz = _tmpSide.z * (cs / rx) + _tmpOrthoN.z * (sn / ry);
      const nLen = Math.hypot(nx, ny, nz) || 1;
      nx /= nLen;
      ny /= nLen;
      nz /= nLen;

      normArr[vIdx] = nx;
      normArr[vIdx + 1] = ny;
      normArr[vIdx + 2] = nz;
      vIdx += 3;
    }
  }

  posAttr.needsUpdate = true;
  normAttr.needsUpdate = true;
  tubeGeom.computeBoundingSphere();

  // Position & orient tail endcap sphere at sStart
  samplePathAt(path, sStart, _tmpPos, _tmpNorm, _tmpTan);
  _tmpSide.crossVectors(_tmpNorm, _tmpTan).normalize();
  _tmpOrthoN.crossVectors(_tmpTan, _tmpSide).normalize();
  _tmpMat.makeBasis(_tmpTan, _tmpSide, _tmpOrthoN);
  visual.tailCapMesh.position.copy(_tmpPos);
  visual.tailCapMesh.quaternion.setFromRotationMatrix(_tmpMat);
  visual.tailCapMesh.scale.set(rx, rx, ry);

  // Position & orient chamfered dart arrowhead at head position
  const headDist = Math.min(path.totalLength, sStart + path.restLength);
  samplePathAt(path, headDist, _tmpPos, _tmpNorm, _tmpTan);
  _tmpSide.crossVectors(_tmpNorm, _tmpTan).normalize();
  _tmpOrthoN.crossVectors(_tmpTan, _tmpSide).normalize();
  _tmpMat.makeBasis(_tmpTan, _tmpSide, _tmpOrthoN);
  visual.headMesh.position.copy(_tmpPos);
  visual.headMesh.quaternion.setFromRotationMatrix(_tmpMat);
}

/**
 * Builds a sleek chamfered 3D dart arrowhead lying flat in local XY, extruded along +Z,
 * centered at z = 0, with its sharp apex pointing along +X.
 */
function createArrowheadGeometry(gridSize: number): THREE.BufferGeometry {
  const { cellStep, ry } = getRibbonMetrics(gridSize);
  const tipX = Math.min(0.245, cellStep * 0.41);
  const wingBackX = -Math.min(0.165, cellStep * 0.275);
  const wingHalfY = Math.min(0.195, cellStep * 0.335);
  const notchX = -Math.min(0.085, cellStep * 0.14);

  const shape = new THREE.Shape();
  shape.moveTo(tipX, 0);
  shape.lineTo(wingBackX, wingHalfY);
  shape.lineTo(notchX, 0);
  shape.lineTo(wingBackX, -wingHalfY);
  shape.closePath();

  const depth = ry * 1.45;
  const bevelThickness = ry * 0.24;
  const bevelSize = cellStep * 0.028;

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness,
    bevelSize,
    bevelSegments: 2,
    curveSegments: 2,
  });
  geom.translate(0, 0, -depth * 0.5);
  geom.computeVertexNormals();
  return geom;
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

  private readonly tailCapGeom: THREE.SphereGeometry;
  private readonly particleGeom: THREE.BoxGeometry;
  private readonly hitMaterial: THREE.MeshBasicMaterial;
  private readonly clashColor = new THREE.Color(CLASH_CRIMSON_HEX);

  private currentGridSize = 3;
  private cubeCoreMesh: THREE.Mesh | null = null;
  private sharedArrowheadGeom: THREE.BufferGeometry | null = null;
  private sharedHitboxGeom: THREE.BoxGeometry | null = null;

  private arrowVisuals = new Map<number, ArrowVisual>();
  private escapeAnims: EscapeAnim[] = [];
  private clashAnims: ClashAnim[] = [];
  private clashRings: ClashRingFX[] = [];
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
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;

    const canvas = this.renderer.domElement;
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.touchAction = 'none';
    this.container.appendChild(canvas);

    // Warm sunlit studio lighting rig (high clarity, soft natural shadows, zero neon)
    const hemi = new THREE.HemisphereLight('#FFFDF9', '#D5CCC0', 1.25);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight('#FFFBF2', 1.25);
    keyLight.position.set(5.5, 9.5, 7.5);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.bias = -0.0006;
    keyLight.shadow.camera.near = 2;
    keyLight.shadow.camera.far = 24;
    const sSpan = 2.8;
    keyLight.shadow.camera.left = -sSpan;
    keyLight.shadow.camera.right = sSpan;
    keyLight.shadow.camera.top = sSpan;
    keyLight.shadow.camera.bottom = -sSpan;
    this.scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight('#E2ECF8', 0.65);
    rimLight.position.set(-7, -3.5, -6.5);
    this.scene.add(rimLight);

    const fillLight = new THREE.DirectionalLight('#FDF1E6', 0.5);
    fillLight.position.set(-5, 4.5, 6);
    this.scene.add(fillLight);

    this.boardGroup = new THREE.Group();
    this.fxGroup = new THREE.Group();
    this.hintGuideGroup = new THREE.Group();
    this.scene.add(this.boardGroup);
    this.scene.add(this.fxGroup);
    this.scene.add(this.hintGuideGroup);

    this.textureCache = new CubeCoreTextureCache(this.renderer.capabilities.getMaxAnisotropy());
    this.tailCapGeom = new THREE.SphereGeometry(1, 10, 8);
    this.particleGeom = new THREE.BoxGeometry(0.11, 0.11, 0.11);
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
   * Loads a solid N x N cube core and all active winding multi-face arrows.
   */
  loadBoard(gridSize: number, activeArrows: readonly SurfaceArrow[], resetCamera = true): void {
    this.clearVisuals();
    this.currentGridSize = gridSize;

    // Rebuild shared grid-scaled geometries
    this.sharedArrowheadGeom?.dispose();
    this.sharedArrowheadGeom = createArrowheadGeometry(gridSize);

    const { cellStep } = getRibbonMetrics(gridSize);
    this.sharedHitboxGeom?.dispose();
    this.sharedHitboxGeom = new THREE.BoxGeometry(cellStep * 0.96, cellStep * 0.96, cellStep * 0.36);

    // Solid rounded porcelain cube core with crisp recessed grid texture on all 6 faces
    const cubeBevel = getCubeBevelRadius(gridSize);
    const coreSize = CUBE_HALF_SIZE * 2;
    const coreGeom = new RoundedBoxGeometry(coreSize, coreSize, coreSize, 4, cubeBevel);
    const gridTex = this.textureCache.getFaceGridTexture(gridSize);
    const coreMat = new THREE.MeshStandardMaterial({
      map: gridTex,
      roughness: 0.72,
      metalness: 0.02,
    });
    const coreMesh = new THREE.Mesh(coreGeom, coreMat);
    coreMesh.receiveShadow = true;
    coreMesh.castShadow = true;
    coreMesh.userData['isCubeCore'] = true;
    this.cubeCoreMesh = coreMesh;
    this.boardGroup.add(coreMesh);

    for (const arrow of activeArrows) {
      this.addArrowVisual(arrow);
    }

    this.computeCameraFraming(resetCamera);
  }

  private computeCameraFraming(resetAngles: boolean): void {
    // Cube bounding sphere radius = sqrt(3) * CUBE_HALF_SIZE + ribbon protrusion (~2.02)
    const boundingR = Math.sqrt(3) * CUBE_HALF_SIZE + 0.16;
    const aspect = this.camera.aspect || 0.46;
    const vFovRad = THREE.MathUtils.degToRad(this.camera.fov);
    const hFovRad = 2 * Math.atan(Math.tan(vFovRad / 2) * aspect);
    const limitingFov = Math.min(vFovRad, hFovRad);

    // Generous portrait & landscape framing leaving room for top/bottom chrome and off-edge slithers
    const fitDistance = (boundingR / Math.sin(limitingFov / 2)) * 1.18;
    this.defaultRadius = Math.max(4.8, fitDistance);
    this.minRadius = Math.max(3.4, this.defaultRadius * 0.58);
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
    const hintEmissive = new THREE.Color(swatch.emissiveHintHex);

    const material = new THREE.MeshStandardMaterial({
      color: baseColor.clone(),
      roughness: 0.34,
      metalness: 0.04,
      emissive: new THREE.Color('#000000'),
      emissiveIntensity: 0,
    });

    const path = buildSampledArrowPath(this.currentGridSize, arrow);
    const { rx, ry, headTrim, lift } = getRibbonMetrics(this.currentGridSize);
    const tubeSegCount = Math.max(14, Math.min(72, arrow.cells.length * 6));
    const tubeGeom = createRibbonTubeGeometry(tubeSegCount);

    const tubeMesh = new THREE.Mesh(tubeGeom, material);
    tubeMesh.castShadow = true;
    tubeMesh.receiveShadow = true;

    const tailCapMesh = new THREE.Mesh(this.tailCapGeom, material);
    tailCapMesh.castShadow = true;

    const headMesh = new THREE.Mesh(this.sharedArrowheadGeom!, material);
    headMesh.castShadow = true;
    headMesh.receiveShadow = true;

    const group = new THREE.Group();
    group.add(tubeMesh, tailCapMesh, headMesh);

    // Generous invisible per-cell tap hitboxes over every segment of the arrow
    const hitMeshes: THREE.Mesh[] = [];
    for (const cell of arrow.cells) {
      const basis = FACE_BASES[cell.face]!;
      const hitMesh = new THREE.Mesh(this.sharedHitboxGeom!, this.hitMaterial);
      const pos = v3(cellToWorld3D(this.currentGridSize, cell, lift * 1.1, CUBE_HALF_SIZE));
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
      tubeMesh,
      tubeGeom,
      tubeSegCount,
      tailCapMesh,
      headMesh,
      hitMeshes,
      material,
      baseColor,
      hintEmissive,
      path,
      rx,
      ry,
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
    // Remove any active escape animation for this arrow if still flying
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
   * Slithers the entire bent arrow forward along its own winding track and straight off the cube edge.
   */
  animateArrowClear(arrowId: number): void {
    const visual = this.arrowVisuals.get(arrowId);
    if (!visual) return;

    this.arrowVisuals.delete(arrowId);
    if (this.hintArrowId === arrowId) {
      this.setHintArrow(null);
    }

    // Cancel any active clash animation on this arrow
    this.clashAnims = this.clashAnims.filter((a) => a.visual.id !== arrowId);

    visual.state = 'escaping';
    visual.material.color.copy(visual.baseColor);
    visual.material.emissive.setHex(0x000000);
    visual.material.emissiveIntensity = 0;
    visual.material.transparent = true;
    visual.material.opacity = 1;

    // Disable hitboxes immediately while slithering away
    for (const hm of visual.hitMeshes) {
      hm.visible = false;
    }

    const duration = Math.min(0.46, Math.max(0.32, 0.28 + visual.path.restLength * 0.045));
    this.escapeAnims.push({
      visual,
      elapsed: 0,
      duration,
    });
  }

  /**
   * Lunges a blocked arrow slightly toward its obstacle, flashes crimson, pops a crimson ring
   * at the exact blocking cell, and recoils springily back to rest.
   */
  animateArrowBlocked(arrowId: number, hitCell: SurfaceCell, freeSteps: number): void {
    const visual = this.arrowVisuals.get(arrowId);
    if (!visual) return;

    // Replace any existing clash on this arrow
    this.clashAnims = this.clashAnims.filter((a) => a.visual.id !== arrowId);
    visual.state = 'clashing';

    const { cellStep } = getRibbonMetrics(this.currentGridSize);
    const lungeDist = Math.min(cellStep * 0.34, Math.max(cellStep * 0.18, (freeSteps + 0.24) * cellStep));

    this.clashAnims.push({
      visual,
      lungeDist,
      elapsed: 0,
      duration: 0.32,
    });

    this.spawnClashRing(hitCell);
  }

  private spawnClashRing(hitCell: SurfaceCell): void {
    const { cellStep, ry, lift } = getRibbonMetrics(this.currentGridSize);
    const basis = FACE_BASES[hitCell.face]!;
    const ringGeom = new THREE.RingGeometry(cellStep * 0.28, cellStep * 0.44, 24);
    const ringMat = new THREE.MeshBasicMaterial({
      color: CLASH_CRIMSON_HEX,
      transparent: true,
      opacity: 0.95,
      side: THREE.DoubleSide,
      depthTest: true,
    });
    const ringMesh = new THREE.Mesh(ringGeom, ringMat);
    const pos = v3(cellToWorld3D(this.currentGridSize, hitCell, lift + ry * 1.15, CUBE_HALF_SIZE));
    ringMesh.position.copy(pos);
    const m = new THREE.Matrix4().makeBasis(v3(basis.right), v3(basis.up), v3(basis.normal));
    ringMesh.quaternion.setFromRotationMatrix(m);
    this.fxGroup.add(ringMesh);

    this.clashRings.push({
      mesh: ringMesh,
      material: ringMat,
      elapsed: 0,
      duration: 0.42,
    });
  }

  /**
   * Highlights a clearable arrow and renders a crisp dashed escape guide line straight
   * from its arrowhead off the cube edge. Gently rotates the camera toward its face if facing away.
   */
  setHintArrow(arrowId: number | null): void {
    // Reset previous hinted arrow emissive
    if (this.hintArrowId !== null) {
      const prev = this.arrowVisuals.get(this.hintArrowId);
      if (prev && prev.state === 'idle') {
        prev.material.emissive.setHex(0x000000);
        prev.material.emissiveIntensity = 0;
      }
    }

    this.clearHintGuide();
    this.hintArrowId = arrowId;

    if (arrowId === null) return;
    const visual = this.arrowVisuals.get(arrowId);
    if (!visual) return;

    this.buildHintGuide(visual.arrow);

    // If the hinted arrow's head face is pointing away from camera, smoothly orbit to reveal it
    const headCell = visual.arrow.cells[visual.arrow.cells.length - 1]!;
    const headNorm = v3(FACE_BASES[headCell.face]!.normal);
    const camDir = this.camera.position.clone().normalize();
    if (headNorm.dot(camDir) < 0.2) {
      // Choose an inviting 3/4 angle looking at headNorm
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
    const { cellStep, ry, lift } = getRibbonMetrics(this.currentGridSize);
    const basis = FACE_BASES[headCell.face]!;
    const headNorm = v3(basis.normal);
    const dir3D = v3(localDirToWorld3D(headCell.face, arrow.headDir));
    const side3D = new THREE.Vector3().crossVectors(headNorm, dir3D).normalize();

    const start = v3(
      cellToWorld3D(this.currentGridSize, headCell, lift + ry * 0.9, CUBE_HALF_SIZE)
    ).addScaledVector(dir3D, cellStep * 0.48);

    // Compute distance from head center to face edge + generous off-edge tail
    let cellsToEdge = 0;
    if (arrow.headDir === 0) cellsToEdge = this.currentGridSize - 1 - headCell.u;
    else if (arrow.headDir === 1) cellsToEdge = headCell.u;
    else if (arrow.headDir === 2) cellsToEdge = this.currentGridSize - 1 - headCell.v;
    else cellsToEdge = headCell.v;

    const guideLength = (cellsToEdge + 0.5) * cellStep + 0.34;
    const dashLen = Math.min(0.12, Math.max(0.075, cellStep * 0.22));
    const gapLen = Math.min(0.085, Math.max(0.055, cellStep * 0.15));
    const stride = dashLen + gapLen;
    const dashThick = Math.min(0.036, Math.max(0.022, cellStep * 0.068));

    const dashMat = new THREE.MeshBasicMaterial({
      color: '#B84A2D',
      transparent: true,
      opacity: 0.92,
    });

    const basisMat = new THREE.Matrix4().makeBasis(dir3D, side3D, headNorm);
    const dashQuat = new THREE.Quaternion().setFromRotationMatrix(basisMat);

    for (let d = 0; d < guideLength - dashLen * 0.5; d += stride) {
      const segLen = Math.min(dashLen, guideLength - d);
      const geom = new THREE.BoxGeometry(segLen, dashThick, dashThick * 0.65);
      const mesh = new THREE.Mesh(geom, dashMat.clone());
      mesh.position.copy(start).addScaledVector(dir3D, d + segLen * 0.5);
      mesh.quaternion.copy(dashQuat);
      this.hintGuideGroup.add(mesh);
    }

    // Crisp chevron pointer at the tip of the hint ray
    const tipPos = start.clone().addScaledVector(dir3D, guideLength + dashThick * 1.4);
    const coneGeom = new THREE.ConeGeometry(dashThick * 1.9, dashThick * 3.8, 4);
    coneGeom.rotateZ(-Math.PI / 2);
    const tipMesh = new THREE.Mesh(coneGeom, dashMat);
    tipMesh.position.copy(tipPos);
    tipMesh.quaternion.copy(dashQuat);
    this.hintGuideGroup.add(tipMesh);
  }

  /**
   * Subtle celebratory confetti burst in our enamel palette on stage completion.
   */
  spawnStageClearBurst(): void {
    const colors = ['#2E5FA1', '#C95238', '#1E7C6D', '#D89624', '#7E427A'];
    for (let i = 0; i < 24; i++) {
      const mat = new THREE.MeshStandardMaterial({
        color: colors[i % colors.length]!,
        roughness: 0.35,
        metalness: 0.04,
        transparent: true,
        opacity: 1,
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
          (Math.random() - 0.5) * 7,
          (Math.random() - 0.5) * 7,
          (Math.random() - 0.5) * 7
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
    visual.tubeGeom.dispose();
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

    for (const r of this.clashRings) {
      this.fxGroup.remove(r.mesh);
      r.mesh.geometry.dispose();
      r.material.dispose();
    }
    this.clashRings = [];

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

    // Include solid cube core as an occluder so tapping an empty front cell never hits a back-face arrow!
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
        // Tapped empty spot on the front of the cube — do not pierce through to the back face
        return;
      }
      const arrowId = first.object.userData['arrowId'];
      if (typeof arrowId === 'number') {
        this.callbacks.onTapArrow(arrowId);
        return;
      }
    }

    // Double-tap empty background to recenter camera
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

      // Smooth damped camera orbit
      const damp = 1 - Math.exp(-13 * dt);
      this.theta += (this.targetTheta - this.theta) * damp;
      this.phi += (this.targetPhi - this.phi) * damp;
      this.radius += (this.targetRadius - this.radius) * damp;
      this.applyCameraPosition();

      // Update escaping arrow slither animations
      for (let i = this.escapeAnims.length - 1; i >= 0; i--) {
        const anim = this.escapeAnims[i]!;
        anim.elapsed += dt;
        const p = Math.min(1, anim.elapsed / anim.duration);
        // Smooth ease-in-quad acceleration so the ribbon glides smoothly off the cube
        const eased = p * p * (1.25 - 0.25 * p);
        const travel = eased * (anim.visual.path.restLength + ESCAPE_EXTENSION_UNITS * 0.85);
        updateArrowVisualAlongPath(anim.visual, travel);

        // Fade out gently in final 35% of flight
        if (p > 0.62) {
          anim.visual.material.opacity = Math.max(0, 1 - (p - 0.62) / 0.38);
        }

        if (p >= 1) {
          this.disposeArrowVisual(anim.visual);
          this.escapeAnims.splice(i, 1);
        }
      }

      // Update blocked clash lunges + crimson flash
      for (let i = this.clashAnims.length - 1; i >= 0; i--) {
        const anim = this.clashAnims[i]!;
        anim.elapsed += dt;
        const p = Math.min(1, anim.elapsed / anim.duration);
        // Quick forward lunge peaking at p = 0.28, springy recoil back to 0
        const pulse = p < 0.28 ? Math.sin((p / 0.28) * Math.PI * 0.5) : Math.cos(((p - 0.28) / 0.72) * Math.PI * 0.5);
        const offset = Math.max(0, pulse) * anim.lungeDist;
        updateArrowVisualAlongPath(anim.visual, offset);

        const flashWeight = Math.max(0, 1 - p * 1.15);
        anim.visual.material.color.copy(anim.visual.baseColor).lerp(this.clashColor, flashWeight * 0.85);
        anim.visual.material.emissive.copy(this.clashColor);
        anim.visual.material.emissiveIntensity = flashWeight * 0.28;

        if (p >= 1) {
          updateArrowVisualAlongPath(anim.visual, 0);
          anim.visual.material.color.copy(anim.visual.baseColor);
          anim.visual.material.emissive.setHex(0x000000);
          anim.visual.material.emissiveIntensity = 0;
          anim.visual.state = 'idle';
          this.clashAnims.splice(i, 1);
        }
      }

      // Update blocking cell crimson ring highlights
      for (let i = this.clashRings.length - 1; i >= 0; i--) {
        const ring = this.clashRings[i]!;
        ring.elapsed += dt;
        const p = Math.min(1, ring.elapsed / ring.duration);
        const scale = 0.75 + p * 0.55;
        ring.mesh.scale.set(scale, scale, 1);
        ring.material.opacity = Math.max(0, (1 - p) * 0.92);

        if (p >= 1) {
          this.fxGroup.remove(ring.mesh);
          ring.mesh.geometry.dispose();
          ring.material.dispose();
          this.clashRings.splice(i, 1);
        }
      }

      // Gentle pulse on hinted arrow + guide line
      if (this.hintArrowId !== null) {
        const visual = this.arrowVisuals.get(this.hintArrowId);
        if (visual && visual.state === 'idle') {
          const wave = 0.5 + 0.5 * Math.sin(this.clockTime * 5.2);
          visual.material.emissive.copy(visual.hintEmissive);
          visual.material.emissiveIntensity = 0.14 + wave * 0.22;
        }
      }

      // Stage clear confetti burst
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
