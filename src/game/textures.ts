import * as THREE from 'three';
import {
  CUBE_CORE_BASE_HEX,
  CUBE_CORE_GRID_HEX,
  CUBE_CORE_WELL_HEX,
} from './palette';

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/**
 * Generates and caches crisp matte warm-alabaster N x N face grid textures
 * calibrated for high-contrast flat 2D ink arrows from 4x4 through 10x10 density.
 */
export class CubeCoreTextureCache {
  private readonly maxAnisotropy: number;
  private readonly cache = new Map<number, THREE.CanvasTexture>();

  constructor(maxAnisotropy: number) {
    this.maxAnisotropy = Math.min(Math.max(1, maxAnisotropy), 8);
  }

  getFaceGridTexture(gridSize: number): THREE.CanvasTexture {
    const existing = this.cache.get(gridSize);
    if (existing) return existing;

    const size = 1024;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');

    if (ctx) {
      // Base matte warm alabaster skin
      ctx.fillStyle = CUBE_CORE_BASE_HEX;
      ctx.fillRect(0, 0, size, size);

      const cellPx = size / gridSize;
      const pad = Math.max(3, cellPx * (gridSize >= 8 ? 0.045 : 0.055));
      const cornerR = Math.max(4, cellPx * 0.1);

      for (let gx = 0; gx < gridSize; gx++) {
        for (let gy = 0; gy < gridSize; gy++) {
          const x = gx * cellPx + pad;
          const y = gy * cellPx + pad;
          const w = cellPx - pad * 2;
          const h = cellPx - pad * 2;

          roundedRectPath(ctx, x, y, w, h, cornerR);
          ctx.fillStyle = CUBE_CORE_WELL_HEX;
          ctx.fill();

          ctx.strokeStyle = CUBE_CORE_GRID_HEX;
          ctx.lineWidth = Math.max(1.5, cellPx * 0.015);
          ctx.stroke();

          // Subtle center alignment dot for tracing long straight escape rays
          const cx = gx * cellPx + cellPx * 0.5;
          const cy = gy * cellPx + cellPx * 0.5;
          ctx.beginPath();
          ctx.arc(cx, cy, Math.max(2.2, cellPx * 0.026), 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(130, 122, 108, 0.24)';
          ctx.fill();
        }
      }

      // Clean face perimeter border so adjacent cube edges read crisply
      ctx.strokeStyle = 'rgba(148, 138, 122, 0.42)';
      ctx.lineWidth = 5;
      ctx.strokeRect(2.5, 2.5, size - 5, size - 5);
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = this.maxAnisotropy;
    texture.needsUpdate = true;

    this.cache.set(gridSize, texture);
    return texture;
  }

  dispose(): void {
    for (const tex of this.cache.values()) {
      tex.dispose();
    }
    this.cache.clear();
  }
}
