import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { getCeramicSwatch } from './palette';
import { computeStageCenter } from './stages';
import { CubeMaterialCache } from './textures';
import { DIR_VECTORS, type CubeCell, type Direction, type Vec3 } from './types';

const CELL_SPACING = 1.04;
const CUBE_SIZE = 0.94;
const TAP_MOVE_THRESHOLD_PX = 8;
const TAP_MAX_DURATION_MS = 450;
const DOUBLE_TAP_WINDOW_MS = 300;
const DEFAULT_THETA = Math.PI * 0.24;
const DEFAULT_PHI = 1.06;

const DIR_QUATERNIONS: Record<Direction, THREE.Quaternion> = {
  '+Y': new THREE.Quaternion(),
  '-Y': new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI),
  '+X': new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -Math.PI / 2),
  '-X': new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2),
  '+Z': new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2),
  '-Z': new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2),
};

interface CubeVisual {
  readonly id: number;
  readonly cell: CubeCell;
  readonly mesh: THREE.Mesh;
  readonly uniqueMaterials: readonly THREE.MeshStandardMaterial[];
  readonly restPosition: THREE.Vector3;
}

interface FlyingAnim {
  readonly mesh: THREE.Mesh;
  readonly uniqueMaterials: readonly THREE.MeshStandardMaterial[];
  readonly startPos: THREE.Vector3;
  readonly dirVec: THREE.Vector3;
  elapsed: number;
  readonly duration: number;
}

interface BumpAnim {
  readonly cubeId: number;
  readonly blockerId: number;
  readonly dirVec: THREE.Vector3;
  readonly lungeDistance: number;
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
  onTapCube(cubeId: number): void;
  onUserOrbit?(): void;
}

function createBeveledCubeGeometry(): THREE.BufferGeometry {
  const geom = new RoundedBoxGeometry(CUBE_SIZE, CUBE_SIZE, CUBE_SIZE, 3, 0.105);
  // RoundedBoxGeometry converts BoxGeometry to non-indexed without updating groups;
  // assign 6 clean contiguous groups for (+X, -X, +Y, -Y, +Z, -Z).
  geom.clearGroups();
  const posAttr = geom.getAttribute('position');
  const perFaceVerts = posAttr.count / 6;
  for (let f = 0; f < 6; f++) {
    geom.addGroup(f * perFaceVerts, perFaceVerts, f);
  }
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
  private readonly cubeGeometry: THREE.BufferGeometry;
  private readonly particleGeometry: THREE.BufferGeometry;
  private readonly materialCache: CubeMaterialCache;
  private readonly raycaster = new THREE.Raycaster();

  private cubeVisuals = new Map<number, CubeVisual>();
  private flyingAnims: FlyingAnim[] = [];
  private bumpAnims: BumpAnim[] = [];
  private particles: ParticlePiece[] = [];
  private stageCenter: Vec3 = { x: 0, y: 0, z: 0 };

  // Camera spherical orbit state
  private theta = DEFAULT_THETA;
  private phi = DEFAULT_PHI;
  private radius = 9.5;
  private defaultRadius = 9.5;
  private minRadius = 4.2;
  private maxRadius = 24;

  private targetTheta = DEFAULT_THETA;
  private targetPhi = DEFAULT_PHI;
  private targetRadius = 9.5;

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
  private pinchStartRadius = 9.5;
  private lastEmptyTapMs = 0;

  // Hint state
  private hintCubeId: number | null = null;
  private hintOutline: THREE.LineSegments;
  private clockTime = 0;

  // Loop & resize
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

    this.camera = new THREE.PerspectiveCamera(36, 1, 0.1, 120);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;

    const canvas = this.renderer.domElement;
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.touchAction = 'none';
    this.container.appendChild(canvas);

    // Warm studio daylight lighting rig (high key clarity, soft warm bounce, zero neon)
    const hemi = new THREE.HemisphereLight('#FFFDF8', '#D7CEC0', 1.15);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight('#FFFBF2', 1.35);
    keyLight.position.set(8, 14, 10);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.camera.near = 2;
    keyLight.shadow.camera.far = 36;
    const shadowSpan = 7;
    keyLight.shadow.camera.left = -shadowSpan;
    keyLight.shadow.camera.right = shadowSpan;
    keyLight.shadow.camera.top = shadowSpan;
    keyLight.shadow.camera.bottom = -shadowSpan;
    this.scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight('#E3EDF7', 0.65);
    rimLight.position.set(-10, -4, -9);
    this.scene.add(rimLight);

    const fillLight = new THREE.DirectionalLight('#FCEEE2', 0.45);
    fillLight.position.set(-6, 7, 9);
    this.scene.add(fillLight);

    this.boardGroup = new THREE.Group();
    this.fxGroup = new THREE.Group();
    this.scene.add(this.boardGroup);
    this.scene.add(this.fxGroup);

    this.cubeGeometry = createBeveledCubeGeometry();
    this.particleGeometry = new THREE.BoxGeometry(0.18, 0.18, 0.18);
    this.materialCache = new CubeMaterialCache(this.renderer.capabilities.getMaxAnisotropy());

    // Architectural crisp wireframe cue for Hint highlight (no neon glow)
    const hintBox = new THREE.BoxGeometry(CUBE_SIZE + 0.08, CUBE_SIZE + 0.08, CUBE_SIZE + 0.08);
    const edges = new THREE.EdgesGeometry(hintBox);
    hintBox.dispose();
    const hintMat = new THREE.LineBasicMaterial({
      color: '#C85A3A',
      transparent: true,
      opacity: 0.95,
    });
    this.hintOutline = new THREE.LineSegments(edges, hintMat);
    this.hintOutline.visible = false;
    this.scene.add(this.hintOutline);

    this.bindInputEvents(canvas);
    this.handleResize();

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);

    this.lastFrameMs = performance.now();
    this.startLoop();
  }

  private gridToWorld(x: number, y: number, z: number): THREE.Vector3 {
    return new THREE.Vector3(
      (x - this.stageCenter.x) * CELL_SPACING,
      (y - this.stageCenter.y) * CELL_SPACING,
      (z - this.stageCenter.z) * CELL_SPACING
    );
  }

  /**
   * Loads a full stage's active cubes and auto-frames the camera generously.
   */
  loadBoard(allStageCubes: readonly CubeCell[], activeCubes: readonly CubeCell[], resetCamera = true): void {
    this.clearVisuals();
    this.stageCenter = computeStageCenter(allStageCubes);

    for (const cell of activeCubes) {
      this.addCubeMesh(cell);
    }

    // Compute bounding radius of the full stage so framing stays stable as cubes clear
    let maxDist = 1.2;
    for (const c of allStageCubes) {
      const p = this.gridToWorld(c.x, c.y, c.z);
      const d = p.length() + CUBE_SIZE * 0.85;
      if (d > maxDist) maxDist = d;
    }

    // Account for narrow portrait aspect ratio on 390x844 mobile
    const aspect = this.camera.aspect || 0.46;
    const vFovRad = THREE.MathUtils.degToRad(this.camera.fov);
    const hFovRad = 2 * Math.atan(Math.tan(vFovRad / 2) * aspect);
    const limitingFov = Math.min(vFovRad, hFovRad);
    const fitDistance = (maxDist / Math.sin(limitingFov / 2)) * 1.18;

    this.defaultRadius = Math.max(6.2, Math.min(20, fitDistance));
    this.minRadius = Math.max(3.8, this.defaultRadius * 0.48);
    this.maxRadius = Math.max(15, this.defaultRadius * 1.9);

    if (resetCamera) {
      this.theta = DEFAULT_THETA;
      this.phi = DEFAULT_PHI;
      this.radius = this.defaultRadius;
      this.targetTheta = DEFAULT_THETA;
      this.targetPhi = DEFAULT_PHI;
      this.targetRadius = this.defaultRadius;
      this.updateCameraPosition();
    } else {
      this.targetRadius = THREE.MathUtils.clamp(this.targetRadius, this.minRadius, this.maxRadius);
    }
  }

  private addCubeMesh(cell: CubeCell): CubeVisual {
    const mats = this.materialCache.createCubeMaterials(cell.colorIndex);
    const mesh = new THREE.Mesh(this.cubeGeometry, mats);
    const pos = this.gridToWorld(cell.x, cell.y, cell.z);
    mesh.position.copy(pos);
    mesh.quaternion.copy(DIR_QUATERNIONS[cell.dir]);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData = { cubeId: cell.id };

    this.boardGroup.add(mesh);

    const uniqueMaterials = [mats[0]!, mats[2]!, mats[3]!];
    const visual: CubeVisual = {
      id: cell.id,
      cell,
      mesh,
      uniqueMaterials,
      restPosition: pos.clone(),
    };
    this.cubeVisuals.set(cell.id, visual);
    return visual;
  }

  animateCubeClear(cube: CubeCell): void {
    const visual = this.cubeVisuals.get(cube.id);
    if (!visual) return;
    this.cubeVisuals.delete(cube.id);

    if (this.hintCubeId === cube.id) {
      this.setHintCube(null);
    }

    // Cancel any active bump on this cube before launching
    this.bumpAnims = this.bumpAnims.filter((b) => b.cubeId !== cube.id);
    for (const m of visual.uniqueMaterials) {
      m.emissive.setHex(0x000000);
      m.emissiveIntensity = 0;
    }

    const [dx, dy, dz] = DIR_VECTORS[cube.dir];
    const dirVec = new THREE.Vector3(dx, dy, dz);

    this.flyingAnims.push({
      mesh: visual.mesh,
      uniqueMaterials: visual.uniqueMaterials,
      startPos: visual.mesh.position.clone(),
      dirVec,
      elapsed: 0,
      duration: 0.36,
    });
  }

  animateCubeBlocked(cubeId: number, blockerId: number, dir: Direction, distance: number): void {
    const visual = this.cubeVisuals.get(cubeId);
    if (!visual) return;

    // Replace existing bump on the same cube so rapid taps feel snappy
    this.bumpAnims = this.bumpAnims.filter((b) => b.cubeId !== cubeId);
    visual.mesh.position.copy(visual.restPosition);

    const [dx, dy, dz] = DIR_VECTORS[dir];
    const gap = Math.max(0, distance - 1) * CELL_SPACING;
    const lungeDistance = Math.min(0.46, Math.max(0.22, gap * 0.55 + 0.16));

    this.bumpAnims.push({
      cubeId,
      blockerId,
      dirVec: new THREE.Vector3(dx, dy, dz),
      lungeDistance,
      elapsed: 0,
      duration: 0.3,
    });
  }

  restoreCube(cell: CubeCell): void {
    if (this.cubeVisuals.has(cell.id)) return;
    const visual = this.addCubeMesh(cell);
    // Subtle pop-in scale reset handled smoothly in update loop
    visual.mesh.scale.setScalar(0.82);
  }

  setHintCube(cubeId: number | null): void {
    this.hintCubeId = cubeId;
    if (cubeId === null) {
      this.hintOutline.visible = false;
    }
  }

  recenterCamera(): void {
    this.targetTheta = DEFAULT_THETA;
    this.targetPhi = DEFAULT_PHI;
    this.targetRadius = this.defaultRadius;
  }

  spawnStageClearBurst(): void {
    const count = 42;
    const colors = [0, 1, 2, 3, 4, 5].map((i) => getCeramicSwatch(i).bodyHex);

    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshStandardMaterial({
        color: colors[i % colors.length]!,
        roughness: 0.45,
        metalness: 0.05,
        transparent: true,
        opacity: 1,
      });
      const mesh = new THREE.Mesh(this.particleGeometry, mat);
      const scale = 0.7 + Math.random() * 0.9;
      mesh.scale.setScalar(scale);

      const angle = (i / count) * Math.PI * 2 + Math.random() * 0.3;
      const elev = (Math.random() - 0.2) * Math.PI * 0.7;
      const speed = 3.2 + Math.random() * 3.8;
      const velocity = new THREE.Vector3(
        Math.cos(angle) * Math.cos(elev) * speed,
        Math.sin(elev) * speed + 2.4,
        Math.sin(angle) * Math.cos(elev) * speed
      );
      const spin = new THREE.Vector3(
        (Math.random() - 0.5) * 9,
        (Math.random() - 0.5) * 9,
        (Math.random() - 0.5) * 9
      );

      mesh.position.set(
        (Math.random() - 0.5) * 0.8,
        (Math.random() - 0.5) * 0.8,
        (Math.random() - 0.5) * 0.8
      );
      this.fxGroup.add(mesh);

      this.particles.push({
        mesh,
        material: mat,
        velocity,
        spin,
        elapsed: 0,
        life: 0.95 + Math.random() * 0.45,
      });
    }
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    if (!paused) {
      this.lastFrameMs = performance.now();
    }
  }

  /**
   * Projects a cube's 3D world center into viewport pixel coordinates.
   * Useful for automated accessibility/testing verification without breaking encapsulation.
   */
  getCubeScreenPoint(cubeId: number): { x: number; y: number } | null {
    const visual = this.cubeVisuals.get(cubeId);
    if (!visual) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const projected = visual.mesh.position.clone().project(this.camera);
    return {
      x: rect.left + ((projected.x + 1) / 2) * rect.width,
      y: rect.top + ((-projected.y + 1) / 2) * rect.height,
    };
  }

  private clearVisuals(): void {
    for (const visual of this.cubeVisuals.values()) {
      this.boardGroup.remove(visual.mesh);
      for (const m of visual.uniqueMaterials) m.dispose();
    }
    this.cubeVisuals.clear();

    for (const anim of this.flyingAnims) {
      this.boardGroup.remove(anim.mesh);
      for (const m of anim.uniqueMaterials) m.dispose();
    }
    this.flyingAnims = [];
    this.bumpAnims = [];

    for (const p of this.particles) {
      this.fxGroup.remove(p.mesh);
      p.material.dispose();
    }
    this.particles = [];
    this.setHintCube(null);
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
        this.pinchStartDist = this.getPinchDistance();
        this.pinchStartRadius = this.targetRadius;
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!this.activePointers.has(e.pointerId)) return;
      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (this.activePointers.size === 2) {
        const dist = this.getPinchDistance();
        if (this.pinchStartDist > 4 && dist > 4) {
          const ratio = this.pinchStartDist / dist;
          this.targetRadius = THREE.MathUtils.clamp(
            this.pinchStartRadius * ratio,
            this.minRadius,
            this.maxRadius
          );
        }
        return;
      }

      if (e.pointerId !== this.primaryPointerId) return;

      const totalDx = e.clientX - this.downX;
      const totalDy = e.clientY - this.downY;
      if (
        !this.draggedBeyondThreshold &&
        Math.hypot(totalDx, totalDy) > TAP_MOVE_THRESHOLD_PX
      ) {
        this.draggedBeyondThreshold = true;
        this.callbacks.onUserOrbit?.();
      }

      if (this.draggedBeyondThreshold) {
        const dx = e.clientX - this.lastX;
        const dy = e.clientY - this.lastY;
        this.targetTheta -= dx * 0.0082;
        this.targetPhi = THREE.MathUtils.clamp(
          this.targetPhi - dy * 0.0075,
          0.18,
          Math.PI - 0.18
        );
      }

      this.lastX = e.clientX;
      this.lastY = e.clientY;
    };

    const onPointerUpOrCancel = (e: PointerEvent) => {
      const wasPrimary = e.pointerId === this.primaryPointerId;
      const wasSinglePointer = this.activePointers.size === 1;
      this.activePointers.delete(e.pointerId);

      if (wasPrimary) {
        const elapsed = performance.now() - this.downTimeMs;
        const moved = Math.hypot(e.clientX - this.downX, e.clientY - this.downY);
        const isTap =
          e.type === 'pointerup' &&
          wasSinglePointer &&
          !this.draggedBeyondThreshold &&
          moved <= TAP_MOVE_THRESHOLD_PX &&
          elapsed <= TAP_MAX_DURATION_MS;

        if (isTap) {
          this.handleTapAt(e.clientX, e.clientY);
        }
        this.primaryPointerId = null;
      }

      if (this.activePointers.size === 1) {
        const [remainingId, pos] = Array.from(this.activePointers.entries())[0]!;
        this.primaryPointerId = remainingId;
        this.lastX = pos.x;
        this.lastY = pos.y;
        this.draggedBeyondThreshold = true;
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (this.paused) return;
      e.preventDefault();
      const factor = 1 + Math.sign(e.deltaY) * 0.08;
      this.targetRadius = THREE.MathUtils.clamp(
        this.targetRadius * factor,
        this.minRadius,
        this.maxRadius
      );
    };

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUpOrCancel);
    canvas.addEventListener('pointercancel', onPointerUpOrCancel);
    canvas.addEventListener('wheel', onWheel, { passive: false });
  }

  private getPinchDistance(): number {
    const pts = Array.from(this.activePointers.values());
    if (pts.length < 2) return 0;
    return Math.hypot(pts[0]!.x - pts[1]!.x, pts[0]!.y - pts[1]!.y);
  }

  private handleTapAt(clientX: number, clientY: number): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );

    this.raycaster.setFromCamera(ndc, this.camera);
    const meshes: THREE.Object3D[] = [];
    for (const visual of this.cubeVisuals.values()) {
      meshes.push(visual.mesh);
    }

    const hits = this.raycaster.intersectObjects(meshes, false);
    const first = hits[0];
    if (first && typeof first.object.userData['cubeId'] === 'number') {
      this.callbacks.onTapCube(first.object.userData['cubeId'] as number);
      return;
    }

    // Double-tap empty backdrop recenters the 3D view
    const now = performance.now();
    if (now - this.lastEmptyTapMs <= DOUBLE_TAP_WINDOW_MS) {
      this.recenterCamera();
      this.lastEmptyTapMs = 0;
    } else {
      this.lastEmptyTapMs = now;
    }
  }

  private handleResize(): void {
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
  }

  private updateCameraPosition(): void {
    const sinPhi = Math.sin(this.phi);
    this.camera.position.set(
      this.radius * sinPhi * Math.sin(this.theta),
      this.radius * Math.cos(this.phi),
      this.radius * sinPhi * Math.cos(this.theta)
    );
    this.camera.lookAt(0, 0, 0);
  }

  private startLoop(): void {
    const tick = (nowMs: number) => {
      if (this.disposed) return;
      this.rafId = requestAnimationFrame(tick);
      if (this.paused) return;

      const dt = Math.min(0.05, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000));
      this.lastFrameMs = nowMs;
      this.clockTime += dt;

      this.stepSimulation(dt);
      this.renderer.render(this.scene, this.camera);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private stepSimulation(dt: number): void {
    // Smooth inertial camera orbit & zoom
    const damp = 1 - Math.exp(-12 * dt);
    this.theta += (this.targetTheta - this.theta) * damp;
    this.phi += (this.targetPhi - this.phi) * damp;
    this.radius += (this.targetRadius - this.radius) * damp;
    this.updateCameraPosition();

    // Smoothly relax restored cube scale back to 1.0 and reset emissives
    const scaleDamp = 1 - Math.exp(-16 * dt);
    for (const visual of this.cubeVisuals.values()) {
      if (visual.mesh.scale.x < 0.999) {
        const next = visual.mesh.scale.x + (1 - visual.mesh.scale.x) * scaleDamp;
        visual.mesh.scale.setScalar(next > 0.996 ? 1 : next);
      }
      for (const m of visual.uniqueMaterials) {
        m.emissive.setHex(0x000000);
        m.emissiveIntensity = 0;
      }
    }

    // Step flying-off cubes
    for (let i = this.flyingAnims.length - 1; i >= 0; i--) {
      const anim = this.flyingAnims[i]!;
      anim.elapsed += dt;
      const t = Math.min(1, anim.elapsed / anim.duration);
      // Crisp ease-in acceleration with a slight anticipation kick
      const eased = t * t * (2.2 - 1.2 * t);
      const travel = eased * 13.5;
      anim.mesh.position.copy(anim.startPos).addScaledVector(anim.dirVec, travel);

      const scale = t < 0.65 ? 1 : Math.max(0.01, 1 - (t - 0.65) / 0.35);
      anim.mesh.scale.setScalar(scale);

      if (t >= 1) {
        this.boardGroup.remove(anim.mesh);
        for (const m of anim.uniqueMaterials) m.dispose();
        this.flyingAnims.splice(i, 1);
      }
    }

    // Step blocked bump & recoil animations + highlight blocking cube edge
    for (let i = this.bumpAnims.length - 1; i >= 0; i--) {
      const bump = this.bumpAnims[i]!;
      bump.elapsed += dt;
      const t = Math.min(1, bump.elapsed / bump.duration);
      const visual = this.cubeVisuals.get(bump.cubeId);

      if (visual) {
        let offset = 0;
        if (t < 0.36) {
          // Fast lunge forward
          const p = t / 0.36;
          offset = Math.sin(p * (Math.PI / 2)) * bump.lungeDistance;
        } else {
          // Dampened recoil back to rest cell
          const p = (t - 0.36) / 0.64;
          const decay = Math.exp(-4.5 * p) * Math.cos(p * Math.PI * 1.5);
          offset = bump.lungeDistance * Math.max(-0.14, decay);
        }
        visual.mesh.position.copy(visual.restPosition).addScaledVector(bump.dirVec, offset);

        const flash = Math.sin(t * Math.PI) * 0.42;
        for (const m of visual.uniqueMaterials) {
          m.emissive.set('#B43A26');
          m.emissiveIntensity = flash;
        }
      }

      const blockerVisual = this.cubeVisuals.get(bump.blockerId);
      if (blockerVisual) {
        const flash = Math.sin(t * Math.PI) * 0.36;
        for (const m of blockerVisual.uniqueMaterials) {
          m.emissive.set('#D9862A');
          m.emissiveIntensity = flash;
        }
      }

      if (t >= 1) {
        if (visual) {
          visual.mesh.position.copy(visual.restPosition);
        }
        this.bumpAnims.splice(i, 1);
      }
    }

    // Hint architectural outline & gentle ceramic warm highlight
    if (this.hintCubeId !== null) {
      const visual = this.cubeVisuals.get(this.hintCubeId);
      if (visual) {
        const pulse = 0.5 + 0.5 * Math.sin(this.clockTime * 5.2);
        this.hintOutline.visible = true;
        this.hintOutline.position.copy(visual.mesh.position);
        this.hintOutline.quaternion.copy(visual.mesh.quaternion);
        this.hintOutline.scale.setScalar(1 + pulse * 0.045);

        for (const m of visual.uniqueMaterials) {
          m.emissive.set('#E8784E');
          m.emissiveIntensity = 0.18 + pulse * 0.18;
        }
      } else {
        this.hintOutline.visible = false;
      }
    }

    // Celebratory ceramic shard burst particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i]!;
      p.elapsed += dt;
      const t = Math.min(1, p.elapsed / p.life);
      p.velocity.y -= 9.5 * dt;
      p.mesh.position.addScaledVector(p.velocity, dt);
      p.mesh.rotation.x += p.spin.x * dt;
      p.mesh.rotation.y += p.spin.y * dt;
      p.mesh.rotation.z += p.spin.z * dt;
      p.material.opacity = Math.max(0, 1 - t * t);

      if (t >= 1) {
        this.fxGroup.remove(p.mesh);
        p.material.dispose();
        this.particles.splice(i, 1);
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();
    this.clearVisuals();
    this.cubeGeometry.dispose();
    this.particleGeometry.dispose();
    this.hintOutline.geometry.dispose();
    (this.hintOutline.material as THREE.Material).dispose();
    this.materialCache.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
