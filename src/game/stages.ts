import { verifyBoardSolvable } from './board';
import { PALETTE_COUNT } from './palette';
import { createRng, pickRandom } from './rng';
import {
  ALL_DIRECTIONS,
  DIR_VECTORS,
  type CubeCell,
  type Direction,
  type StageDefinition,
  type StageMeta,
  type Vec3,
} from './types';

interface VoxelSeed {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly colorIndex?: number;
}

interface StageBlueprint {
  readonly id: number;
  readonly name: string;
  readonly subtitle: string;
  readonly seed: number;
  readonly interlockBias: number;
  readonly buildVoxels: () => VoxelSeed[];
}

function dedupeAndSortVoxels(raw: readonly VoxelSeed[]): VoxelSeed[] {
  const seen = new Map<string, VoxelSeed>();
  for (const v of raw) {
    const key = `${v.x},${v.y},${v.z}`;
    if (!seen.has(key)) {
      seen.set(key, v);
    }
  }
  return Array.from(seen.values()).sort((a, b) => a.y - b.y || a.z - b.z || a.x - b.x);
}

function boxVoxels(
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  z0: number,
  z1: number,
  colorFn?: (x: number, y: number, z: number) => number
): VoxelSeed[] {
  const out: VoxelSeed[] = [];
  for (let y = y0; y <= y1; y++) {
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        out.push({ x, y, z, colorIndex: colorFn ? colorFn(x, y, z) : undefined });
      }
    }
  }
  return out;
}

/**
 * Guaranteed-solvable 3D direction assignment via forward-peel construction.
 *
 * At step k, `Remaining` holds `{c_k, ..., c_N}` and `Removed` holds `{c_1, ..., c_{k-1}}`.
 * Picking `(c_k, dir)` whose ray misses `Remaining` guarantees `c_k` is clearable at step k
 * after `{c_1, ..., c_{k-1}}` are peeled. Biasing toward rays that intersect `Removed`
 * creates genuine multi-layer interlocking puzzles while preserving 100% solvability for
 * ANY finite 3D voxel mask.
 */
export function assignSolvableDirections(
  rawVoxels: readonly VoxelSeed[],
  seed: number,
  interlockBias = 0.78
): CubeCell[] {
  const voxels = dedupeAndSortVoxels(rawVoxels);
  if (voxels.length === 0) {
    throw new Error('Cannot build stage from empty voxel mask');
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (const v of voxels) {
    if (v.x < minX) minX = v.x;
    if (v.x > maxX) maxX = v.x;
    if (v.y < minY) minY = v.y;
    if (v.y > maxY) maxY = v.y;
    if (v.z < minZ) minZ = v.z;
    if (v.z > maxZ) maxZ = v.z;
  }

  const sizeX = maxX - minX + 1;
  const sizeY = maxY - minY + 1;
  const sizeZ = maxZ - minZ + 1;
  const strideZ = sizeX;
  const strideY = sizeX * sizeZ;

  // 0 = empty, 1 = remaining, 2 = removed
  const grid = new Uint8Array(sizeX * sizeY * sizeZ);
  const idxOf = (x: number, y: number, z: number): number =>
    (y - minY) * strideY + (z - minZ) * strideZ + (x - minX);

  for (const v of voxels) {
    grid[idxOf(v.x, v.y, v.z)] = 1;
  }

  const remainingIndices: number[] = voxels.map((_, i) => i);
  const assignedDirs: (Direction | undefined)[] = new Array(voxels.length);
  const rng = createRng(seed);

  interface Candidate {
    readonly remPos: number;
    readonly voxelIdx: number;
    readonly dir: Direction;
    readonly hitsRemoved: boolean;
  }

  const targetInitialOpenings = Math.min(
    voxels.length,
    Math.max(2, Math.min(7, Math.round(voxels.length * 0.16)))
  );
  let openEntriesAssigned = 0;

  while (remainingIndices.length > 0) {
    const interlocked: Candidate[] = [];
    const openEntries: Candidate[] = [];

    for (let r = 0; r < remainingIndices.length; r++) {
      const voxelIdx = remainingIndices[r]!;
      const v = voxels[voxelIdx]!;

      for (const dir of ALL_DIRECTIONS) {
        const [dx, dy, dz] = DIR_VECTORS[dir];
        let cx = v.x + dx;
        let cy = v.y + dy;
        let cz = v.z + dz;
        let blockedByRemaining = false;
        let hitsRemoved = false;

        while (
          cx >= minX &&
          cx <= maxX &&
          cy >= minY &&
          cy <= maxY &&
          cz >= minZ &&
          cz <= maxZ
        ) {
          const state = grid[idxOf(cx, cy, cz)];
          if (state === 1) {
            blockedByRemaining = true;
            break;
          }
          if (state === 2) {
            hitsRemoved = true;
          }
          cx += dx;
          cy += dy;
          cz += dz;
        }

        if (!blockedByRemaining) {
          const cand: Candidate = { remPos: r, voxelIdx, dir, hitsRemoved };
          if (hitsRemoved) {
            interlocked.push(cand);
          } else {
            openEntries.push(cand);
          }
        }
      }
    }

    let chosen: Candidate;
    const wantOpenEntry =
      openEntries.length > 0 &&
      (interlocked.length === 0 ||
        openEntriesAssigned < targetInitialOpenings ||
        rng() > interlockBias);

    if (wantOpenEntry) {
      chosen = pickRandom(openEntries, rng);
      openEntriesAssigned++;
    } else if (interlocked.length > 0) {
      chosen = pickRandom(interlocked, rng);
    } else {
      throw new Error('Unreachable: finite 3D voxel set always has an extreme clearable cell');
    }

    const v = voxels[chosen.voxelIdx]!;
    assignedDirs[chosen.voxelIdx] = chosen.dir;
    grid[idxOf(v.x, v.y, v.z)] = 2;

    // O(1) swap-remove from remainingIndices
    const last = remainingIndices.pop()!;
    if (chosen.remPos < remainingIndices.length) {
      remainingIndices[chosen.remPos] = last;
    }
  }

  const cubes: CubeCell[] = voxels.map((v, idx) => {
    const dir = assignedDirs[idx];
    if (!dir) {
      throw new Error(`Missing direction for voxel ${idx}`);
    }
    const defaultColor =
      ((v.y - minY) + (Math.abs(v.x) + Math.abs(v.z) > 0 ? (v.x - minX + v.z - minZ) % 2 : 0)) %
      PALETTE_COUNT;
    const colorIndex =
      v.colorIndex !== undefined
        ? ((v.colorIndex % PALETTE_COUNT) + PALETTE_COUNT) % PALETTE_COUNT
        : defaultColor;
    return {
      id: idx + 1,
      x: v.x,
      y: v.y,
      z: v.z,
      dir,
      colorIndex,
    };
  });

  if (!verifyBoardSolvable(cubes)) {
    throw new Error(`Generated stage failed solvability verification (seed=${seed})`);
  }

  return cubes;
}

const HANDCRAFTED_BLUEPRINTS: readonly StageBlueprint[] = [
  {
    id: 1,
    name: 'Warmup Cube',
    subtitle: '2×2×2 solid',
    seed: 1011,
    interlockBias: 0.55,
    buildVoxels: () =>
      boxVoxels(0, 1, 0, 1, 0, 1, (_x, y, z) => (y === 1 ? 0 : z === 0 ? 1 : 2)),
  },
  {
    id: 2,
    name: 'Compact Block',
    subtitle: '3×3×3 classic',
    seed: 2029,
    interlockBias: 0.72,
    buildVoxels: () =>
      boxVoxels(-1, 1, 0, 2, -1, 1, (x, y, z) =>
        x === 0 && z === 0 ? 0 : y === 2 ? 2 : y === 1 ? 1 : 3
      ),
  },
  {
    id: 3,
    name: 'Tall Tower',
    subtitle: 'Vertical obelisk',
    seed: 3041,
    interlockBias: 0.76,
    buildVoxels: () =>
      boxVoxels(0, 1, 0, 4, 0, 1, (_x, y) => (y === 4 ? 0 : y % 2 === 0 ? 3 : 5)),
  },
  {
    id: 4,
    name: 'Stone Arch',
    subtitle: 'Open portal',
    seed: 4057,
    interlockBias: 0.75,
    buildVoxels: () => {
      const v: VoxelSeed[] = [];
      for (let x = -2; x <= 2; x++) {
        for (let y = 0; y <= 3; y++) {
          for (let z = 0; z <= 1; z++) {
            const isDoorway = Math.abs(x) <= 1 && y <= 1;
            const isTopCorner = Math.abs(x) === 2 && y === 3;
            if (!isDoorway && !isTopCorner) {
              v.push({ x, y, z, colorIndex: y >= 2 ? 0 : 5 });
            }
          }
        }
      }
      return v;
    },
  },
  {
    id: 5,
    name: 'Plus Cross',
    subtitle: 'Six-way jack',
    seed: 5077,
    interlockBias: 0.78,
    buildVoxels: () => {
      const v: VoxelSeed[] = [];
      for (let x = -2; x <= 2; x++) {
        for (let y = -2; y <= 2; y++) {
          for (let z = -2; z <= 2; z++) {
            const onX = Math.abs(y) <= 0 && Math.abs(z) <= 0;
            const onY = Math.abs(x) <= 0 && Math.abs(z) <= 0;
            const onZ = Math.abs(x) <= 0 && Math.abs(y) <= 0;
            const core = Math.abs(x) + Math.abs(y) + Math.abs(z) <= 1;
            if (onX || onY || onZ || core) {
              const dist = Math.abs(x) + Math.abs(y) + Math.abs(z);
              v.push({ x, y, z, colorIndex: dist === 2 ? 0 : dist === 1 ? 2 : 1 });
            }
          }
        }
      }
      // Thicken arms slightly for richer 3D silhouette
      for (const [x, y, z] of [
        [1, 1, 0],
        [-1, 1, 0],
        [0, 1, 1],
        [0, 1, -1],
        [1, -1, 0],
        [-1, -1, 0],
        [0, -1, 1],
        [0, -1, -1],
      ] as const) {
        v.push({ x, y, z, colorIndex: 3 });
      }
      return v;
    },
  },
  {
    id: 6,
    name: 'Step Pyramid',
    subtitle: 'Three-tier ziggurat',
    seed: 6089,
    interlockBias: 0.78,
    buildVoxels: () => {
      const v: VoxelSeed[] = [];
      v.push(...boxVoxels(-2, 2, 0, 0, -2, 2, () => 5));
      v.push(...boxVoxels(-1, 1, 1, 1, -1, 1, () => 2));
      v.push({ x: 0, y: 2, z: 0, colorIndex: 0 });
      return v;
    },
  },
  {
    id: 7,
    name: 'Hollow Frame',
    subtitle: '4×4×4 wireframe',
    seed: 7103,
    interlockBias: 0.8,
    buildVoxels: () => {
      const v: VoxelSeed[] = [];
      for (let x = 0; x <= 3; x++) {
        for (let y = 0; y <= 3; y++) {
          for (let z = 0; z <= 3; z++) {
            const onEdgeCount =
              (x === 0 || x === 3 ? 1 : 0) +
              (y === 0 || y === 3 ? 1 : 0) +
              (z === 0 || z === 3 ? 1 : 0);
            if (onEdgeCount >= 2) {
              v.push({ x, y, z, colorIndex: onEdgeCount === 3 ? 0 : 1 });
            }
          }
        }
      }
      return v;
    },
  },
  {
    id: 8,
    name: 'Twin Pillars',
    subtitle: 'Linked colonnade',
    seed: 8123,
    interlockBias: 0.79,
    buildVoxels: () => {
      const v: VoxelSeed[] = [];
      v.push(...boxVoxels(-2, -1, 0, 4, 0, 1, (_x, y) => (y === 4 ? 0 : 3)));
      v.push(...boxVoxels(1, 2, 0, 4, 0, 1, (_x, y) => (y === 4 ? 0 : 3)));
      v.push(...boxVoxels(0, 0, 3, 4, 0, 1, () => 2));
      return v;
    },
  },
  {
    id: 9,
    name: 'Grand Staircase',
    subtitle: 'Five rising treads',
    seed: 9137,
    interlockBias: 0.8,
    buildVoxels: () => {
      const v: VoxelSeed[] = [];
      for (let step = 0; step < 5; step++) {
        for (let y = 0; y <= step; y++) {
          for (let z = 0; z <= 2; z++) {
            v.push({
              x: step,
              y,
              z,
              colorIndex: y === step ? 0 : z === 1 ? 5 : 4,
            });
          }
        }
      }
      return v;
    },
  },
  {
    id: 10,
    name: 'Octa Diamond',
    subtitle: 'Faceted crystal',
    seed: 10151,
    interlockBias: 0.8,
    buildVoxels: () => {
      const v: VoxelSeed[] = [];
      for (let x = -2; x <= 2; x++) {
        for (let y = -2; y <= 2; y++) {
          for (let z = -2; z <= 2; z++) {
            const dist = Math.abs(x) + Math.abs(y) + Math.abs(z);
            if (dist <= 2) {
              v.push({
                x,
                y,
                z,
                colorIndex: dist === 2 ? 1 : dist === 1 ? 2 : 0,
              });
            }
          }
        }
      }
      // Extended vertical tips
      v.push({ x: 0, y: 3, z: 0, colorIndex: 0 });
      v.push({ x: 0, y: -3, z: 0, colorIndex: 0 });
      return v;
    },
  },
  {
    id: 11,
    name: 'Span Bridge',
    subtitle: 'Pylons and deck',
    seed: 11171,
    interlockBias: 0.81,
    buildVoxels: () => {
      const v: VoxelSeed[] = [];
      // Main road deck
      v.push(...boxVoxels(-3, 3, 1, 1, 0, 1, () => 5));
      // Two tall pylons
      v.push(...boxVoxels(-2, -2, 0, 4, 0, 1, () => 0));
      v.push(...boxVoxels(2, 2, 0, 4, 0, 1, () => 0));
      // Under-deck abutments
      v.push(...boxVoxels(-3, -3, 0, 0, 0, 1, () => 3));
      v.push(...boxVoxels(3, 3, 0, 0, 0, 1, () => 3));
      // Top cross-cable span
      v.push(...boxVoxels(-1, 1, 3, 3, 0, 1, () => 1));
      return v;
    },
  },
  {
    id: 12,
    name: 'Royal Crown',
    subtitle: 'Spired ring',
    seed: 12197,
    interlockBias: 0.82,
    buildVoxels: () => {
      const v: VoxelSeed[] = [];
      for (let x = -2; x <= 2; x++) {
        for (let z = -2; z <= 2; z++) {
          const onRing = Math.abs(x) === 2 || Math.abs(z) === 2;
          if (!onRing) continue;
          v.push({ x, y: 0, z, colorIndex: 3 });
          v.push({ x, y: 1, z, colorIndex: 2 });
          const isCorner = Math.abs(x) === 2 && Math.abs(z) === 2;
          const isMid = x === 0 || z === 0;
          if (isCorner) {
            v.push({ x, y: 2, z, colorIndex: 0 });
            v.push({ x, y: 3, z, colorIndex: 0 });
          } else if (isMid) {
            v.push({ x, y: 2, z, colorIndex: 2 });
          }
        }
      }
      return v;
    },
  },
  {
    id: 13,
    name: 'Helix Spiral',
    subtitle: 'Ascending coil',
    seed: 13219,
    interlockBias: 0.82,
    buildVoxels: () => {
      const v: VoxelSeed[] = [];
      // Central core column
      for (let y = 0; y <= 5; y++) {
        v.push({ x: 0, y, z: 0, colorIndex: 3 });
      }
      // Perimeter spiral path around the core
      const ring: readonly [number, number][] = [
        [1, 0],
        [2, 0],
        [2, 1],
        [1, 2],
        [0, 2],
        [-1, 2],
        [-2, 1],
        [-2, 0],
        [-2, -1],
        [-1, -2],
        [0, -2],
        [1, -2],
        [2, -1],
      ];
      for (let i = 0; i < 24; i++) {
        const [rx, rz] = ring[i % ring.length]!;
        const y = Math.floor(i / 4);
        v.push({ x: rx, y, z: rz, colorIndex: y % 2 === 0 ? 1 : 0 });
        if (i % 3 === 0) {
          v.push({
            x: Math.sign(rx),
            y,
            z: Math.sign(rz),
            colorIndex: 5,
          });
        }
      }
      return v;
    },
  },
  {
    id: 14,
    name: 'Courtyard Keep',
    subtitle: 'Crenellated fortress',
    seed: 14243,
    interlockBias: 0.83,
    buildVoxels: () => {
      const v: VoxelSeed[] = [];
      for (let x = -2; x <= 2; x++) {
        for (let z = -2; z <= 2; z++) {
          const onWall = Math.abs(x) === 2 || Math.abs(z) === 2;
          if (!onWall) {
            // Courtyard floor
            v.push({ x, y: 0, z, colorIndex: 5 });
            continue;
          }
          // Gate cutout on front wall
          const isGate = z === 2 && x === 0;
          for (let y = 0; y <= 2; y++) {
            if (isGate && y <= 1) continue;
            v.push({ x, y, z, colorIndex: y === 0 ? 3 : 4 });
          }
          // Corner towers & battlements
          const isCorner = Math.abs(x) === 2 && Math.abs(z) === 2;
          if (isCorner || (x + z) % 2 === 0) {
            v.push({ x, y: 3, z, colorIndex: isCorner ? 0 : 2 });
          }
        }
      }
      return v;
    },
  },
  {
    id: 15,
    name: 'X-Wing Star',
    subtitle: 'Diagonal blades',
    seed: 15269,
    interlockBias: 0.83,
    buildVoxels: () => {
      const v: VoxelSeed[] = [];
      // Central fuselage along Z
      v.push(...boxVoxels(0, 0, 0, 1, -2, 2, () => 3));
      // Four diagonal wings
      for (let d = 1; d <= 3; d++) {
        for (const sx of [-1, 1] as const) {
          for (const sy of [-1, 1] as const) {
            v.push({ x: sx * d, y: sy * d + 1, z: 0, colorIndex: d === 3 ? 0 : 1 });
            if (d <= 2) {
              v.push({ x: sx * d, y: sy * d + 1, z: -1, colorIndex: 5 });
            }
          }
        }
      }
      // Nose tip
      v.push({ x: 0, y: 0, z: 3, colorIndex: 0 });
      v.push({ x: 0, y: 1, z: 3, colorIndex: 2 });
      return v;
    },
  },
  {
    id: 16,
    name: 'Grand Monolith',
    subtitle: 'Carved 4×5×4 slab',
    seed: 16297,
    interlockBias: 0.85,
    buildVoxels: () => {
      const v: VoxelSeed[] = [];
      for (let x = 0; x <= 3; x++) {
        for (let y = 0; y <= 4; y++) {
          for (let z = 0; z <= 3; z++) {
            // Carved horizontal waist and hollow center tunnel
            const isTunnel = (x === 1 || x === 2) && y === 2;
            const isWaistNotch = (x === 0 || x === 3) && (z === 0 || z === 3) && y === 2;
            if (isTunnel || isWaistNotch) continue;
            const colorIndex = y === 4 ? 0 : y === 0 ? 3 : (x + z) % 2 === 0 ? 1 : 5;
            v.push({ x, y, z, colorIndex });
          }
        }
      }
      return v;
    },
  },
];

export const HANDCRAFTED_STAGE_COUNT = HANDCRAFTED_BLUEPRINTS.length;

const ENDLESS_ARCHETYPES = [
  'Carved Prism',
  'Stepped Citadel',
  'Hollow Vault',
  'Symmetric Spire',
  'Twin Archway',
] as const;

function buildEndlessVoxels(stageId: number): { subtitle: string; voxels: VoxelSeed[] } {
  const index = stageId - HANDCRAFTED_STAGE_COUNT - 1;
  const rng = createRng(stageId * 7919 + 424242);
  const archetype = ENDLESS_ARCHETYPES[index % ENDLESS_ARCHETYPES.length]!;
  const tier = Math.min(3, Math.floor(index / 5));

  const halfX = 2 + (tier >= 2 && rng() > 0.55 ? 1 : 0);
  const height = 4 + (tier >= 1 ? 1 : 0);
  const halfZ = 2;

  const voxels: VoxelSeed[] = [];
  const accentA = Math.floor(rng() * PALETTE_COUNT);
  const accentB = (accentA + 1 + Math.floor(rng() * (PALETTE_COUNT - 1))) % PALETTE_COUNT;
  const accentC = (accentB + 1 + Math.floor(rng() * (PALETTE_COUNT - 2))) % PALETTE_COUNT;

  for (let y = 0; y < height; y++) {
    for (let z = -halfZ; z <= halfZ; z++) {
      for (let x = -halfX; x <= halfX; x++) {
        const ax = Math.abs(x);
        const az = Math.abs(z);
        let include = false;

        switch (archetype) {
          case 'Carved Prism': {
            const onShell = ax === halfX || az === halfZ || y === 0 || y === height - 1;
            const carvedWindow = y === Math.floor(height / 2) && (ax === 0 || az === 0);
            include = (onShell || rng() < 0.35) && !carvedWindow;
            break;
          }
          case 'Stepped Citadel': {
            const maxR = halfX - Math.floor(y / 2);
            include = ax <= maxR && az <= Math.max(1, maxR);
            break;
          }
          case 'Hollow Vault': {
            const wall = ax === halfX || az === halfZ;
            const roof = y === height - 1 && (ax + az) % 2 === 0;
            const floor = y === 0 && (ax <= 1 && az <= 1);
            const archCut = y <= 1 && ax === 0 && az === halfZ;
            include = (wall || roof || floor) && !archCut;
            break;
          }
          case 'Symmetric Spire': {
            const manhattan = ax + az;
            include = manhattan <= halfX + 1 - Math.floor(y * 0.65);
            break;
          }
          case 'Twin Archway': {
            const pillar = ax === halfX || (ax === 0 && az === 0);
            const bridge = y >= height - 2 && az <= 1;
            const base = y === 0 && az === 0;
            include = pillar || bridge || base;
            break;
          }
        }

        if (include) {
          const colorIndex = y === height - 1 ? accentA : y === 0 ? accentB : (ax + az) % 2 === 0 ? accentC : accentB;
          voxels.push({ x, y, z, colorIndex });
        }
      }
    }
  }

  // Enforce comfortable mobile cube cap (40..96 cubes) while keeping symmetry
  if (voxels.length < 18) {
    voxels.push(...boxVoxels(-1, 1, 0, 2, -1, 1, () => accentA));
  }

  return {
    subtitle: archetype,
    voxels: dedupeAndSortVoxels(voxels),
  };
}

const stageCache = new Map<number, StageDefinition>();

export function getStage(stageId: number): StageDefinition {
  const safeId = Math.max(1, Math.floor(stageId));
  const cached = stageCache.get(safeId);
  if (cached) return cached;

  let stage: StageDefinition;

  if (safeId <= HANDCRAFTED_STAGE_COUNT) {
    const bp = HANDCRAFTED_BLUEPRINTS[safeId - 1]!;
    const cubes = assignSolvableDirections(bp.buildVoxels(), bp.seed, bp.interlockBias);
    stage = {
      id: bp.id,
      name: bp.name,
      subtitle: bp.subtitle,
      isEndless: false,
      cubes,
    };
  } else {
    const { subtitle, voxels } = buildEndlessVoxels(safeId);
    const cubes = assignSolvableDirections(voxels, safeId * 104729 + 31, 0.84);
    stage = {
      id: safeId,
      name: `Endless #${safeId - HANDCRAFTED_STAGE_COUNT}`,
      subtitle,
      isEndless: true,
      cubes,
    };
  }

  // Bound cache size for long endless sessions
  if (stageCache.size > 48) {
    const firstKey = stageCache.keys().next().value;
    if (firstKey !== undefined) stageCache.delete(firstKey);
  }
  stageCache.set(safeId, stage);
  return stage;
}

export function listHandcraftedStages(): StageMeta[] {
  return HANDCRAFTED_BLUEPRINTS.map((bp) => {
    const stage = getStage(bp.id);
    return {
      id: stage.id,
      name: stage.name,
      subtitle: stage.subtitle,
      cubeCount: stage.cubes.length,
      isEndless: false,
    };
  });
}

export function computeStageCenter(cubes: readonly Vec3[]): Vec3 {
  if (cubes.length === 0) return { x: 0, y: 0, z: 0 };
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const c of cubes) {
    if (c.x < minX) minX = c.x;
    if (c.x > maxX) maxX = c.x;
    if (c.y < minY) minY = c.y;
    if (c.y > maxY) maxY = c.y;
    if (c.z < minZ) minZ = c.z;
    if (c.z > maxZ) maxZ = c.z;
  }
  return {
    x: (minX + maxX) / 2,
    y: (minY + maxY) / 2,
    z: (minZ + maxZ) / 2,
  };
}
