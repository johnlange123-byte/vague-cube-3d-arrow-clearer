import * as THREE from 'three';
import { getCeramicSwatch, PALETTE_COUNT, type CeramicSwatch } from './palette';

export interface CubeMaterialSet {
  /** 6-face material array matching RoundedBoxGeometry groups (+X, -X, +Y, -Y, +Z, -Z). */
  readonly materials: THREE.MeshStandardMaterial[];
  dispose(): void;
}

const TEX_SIZE = 512;

function drawCeramicBase(ctx: CanvasRenderingContext2D, swatch: CeramicSwatch): void {
  ctx.fillStyle = swatch.bodyHex;
  ctx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

  // Subtle recessed glaze edge so every cube face separates crisply against adjacent cubes
  const inset = 34;
  const radius = 52;
  ctx.strokeStyle = swatch.bevelHex;
  ctx.lineWidth = 14;
  ctx.beginPath();
  ctx.roundRect(inset, inset, TEX_SIZE - inset * 2, TEX_SIZE - inset * 2, radius);
  ctx.stroke();

  // Gentle studio glaze top-left highlight line inside the recessed border
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.roundRect(inset + 14, inset + 14, TEX_SIZE - (inset + 14) * 2, TEX_SIZE - (inset + 14) * 2, radius - 10);
  ctx.stroke();
}

/**
 * Side face texture (+X, -X, +Z, -Z).
 * Draws a bold, unmistakable upward arrow pointing toward canvas top (v = 1 -> local +Y).
 */
function createSideArrowTexture(swatch: CeramicSwatch, maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = TEX_SIZE;
  canvas.height = TEX_SIZE;
  const ctx = canvas.getContext('2d')!;

  drawCeramicBase(ctx, swatch);

  const cx = TEX_SIZE / 2;

  const drawArrowPath = (offsetY: number) => {
    ctx.beginPath();
    // Solid wide arrow silhouette pointing straight up (toward +Y)
    ctx.moveTo(cx, 110 + offsetY); // sharp apex
    ctx.lineTo(cx + 124, 246 + offsetY); // right wing tip
    ctx.lineTo(cx + 50, 246 + offsetY); // right inner notch
    ctx.lineTo(cx + 50, 392 + offsetY); // right stem bottom
    ctx.lineTo(cx - 50, 392 + offsetY); // left stem bottom
    ctx.lineTo(cx - 50, 246 + offsetY); // left inner notch
    ctx.lineTo(cx - 124, 246 + offsetY); // left wing tip
    ctx.closePath();
  };

  // Subtle engraved drop shadow for crisp readability under angled skylight
  ctx.save();
  ctx.fillStyle = 'rgba(15, 18, 24, 0.18)';
  ctx.lineJoin = 'round';
  drawArrowPath(7);
  ctx.fill();
  ctx.restore();

  // Primary high-contrast ceramic ink arrow
  ctx.save();
  ctx.fillStyle = swatch.arrowHex;
  ctx.strokeStyle = swatch.arrowHex;
  ctx.lineWidth = 14;
  ctx.lineJoin = 'round';
  drawArrowPath(0);
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = maxAnisotropy;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Launch nose texture (+Y face — the face leading the cube's launch path).
 * Renders a crisp dot-inside-ring emblem ("pointing straight toward you").
 */
function createFrontNoseTexture(swatch: CeramicSwatch, maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = TEX_SIZE;
  canvas.height = TEX_SIZE;
  const ctx = canvas.getContext('2d')!;

  drawCeramicBase(ctx, swatch);

  const cx = TEX_SIZE / 2;
  const cy = TEX_SIZE / 2;

  // Outer target ring
  ctx.strokeStyle = swatch.arrowHex;
  ctx.lineWidth = 26;
  ctx.beginPath();
  ctx.arc(cx, cy, 108, 0, Math.PI * 2);
  ctx.stroke();

  // Bold center point (arrow tip viewed head-on)
  ctx.fillStyle = swatch.arrowHex;
  ctx.beginPath();
  ctx.arc(cx, cy, 46, 0, Math.PI * 2);
  ctx.fill();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = maxAnisotropy;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Tail face texture (-Y face — opposite the launch nose).
 * Renders a restrained vector fletching cross ("pointing away from you").
 */
function createBackTailTexture(swatch: CeramicSwatch, maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = TEX_SIZE;
  canvas.height = TEX_SIZE;
  const ctx = canvas.getContext('2d')!;

  drawCeramicBase(ctx, swatch);

  const cx = TEX_SIZE / 2;
  const cy = TEX_SIZE / 2;
  const arm = 76;

  // Subtle ring
  ctx.strokeStyle = swatch.subtleMarkHex;
  ctx.lineWidth = 18;
  ctx.beginPath();
  ctx.arc(cx, cy, 106, 0, Math.PI * 2);
  ctx.stroke();

  // Cross fletching
  ctx.strokeStyle = swatch.arrowHex;
  ctx.lineWidth = 26;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - arm, cy - arm);
  ctx.lineTo(cx + arm, cy + arm);
  ctx.moveTo(cx + arm, cy - arm);
  ctx.lineTo(cx - arm, cy + arm);
  ctx.stroke();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = maxAnisotropy;
  texture.needsUpdate = true;
  return texture;
}

export class CubeMaterialCache {
  private sets: CubeMaterialSet[] = [];

  constructor(maxAnisotropy: number) {
    const capped = Math.min(8, Math.max(1, maxAnisotropy));
    for (let i = 0; i < PALETTE_COUNT; i++) {
      const swatch = getCeramicSwatch(i);
      const sideTex = createSideArrowTexture(swatch, capped);
      const frontTex = createFrontNoseTexture(swatch, capped);
      const backTex = createBackTailTexture(swatch, capped);

      const makeMat = (map: THREE.CanvasTexture) =>
        new THREE.MeshStandardMaterial({
          map,
          roughness: 0.42,
          metalness: 0.04,
          emissive: new THREE.Color(0x000000),
          emissiveIntensity: 0,
        });

      const sideMat = makeMat(sideTex);
      const frontMat = makeMat(frontTex);
      const backMat = makeMat(backTex);

      // Material index order matches RoundedBoxGeometry groups:
      // 0:+X (side), 1:-X (side), 2:+Y (front nose), 3:-Y (back tail), 4:+Z (side), 5:-Z (side)
      const materials = [sideMat, sideMat, frontMat, backMat, sideMat, sideMat];

      this.sets.push({
        materials,
        dispose() {
          sideMat.dispose();
          frontMat.dispose();
          backMat.dispose();
          sideTex.dispose();
          frontTex.dispose();
          backTex.dispose();
        },
      });
    }
  }

  /**
   * Returns a cloned material array per cube instance so individual cubes can
   * independently highlight (hint pulse or collision flash) without sharing emissive state,
   * while still sharing the underlying GPU textures.
   */
  createCubeMaterials(colorIndex: number): THREE.MeshStandardMaterial[] {
    const safe = ((colorIndex % PALETTE_COUNT) + PALETTE_COUNT) % PALETTE_COUNT;
    const base = this.sets[safe]!;
    const side = base.materials[0]!.clone();
    const front = base.materials[2]!.clone();
    const back = base.materials[3]!.clone();
    return [side, side, front, back, side, side];
  }

  dispose(): void {
    for (const set of this.sets) {
      set.dispose();
    }
    this.sets = [];
  }
}
