import { contentRotation, toPhysical, type Rect, type Sheet } from './layout';
import type { RenderIntent, SourcePage } from './sources';

export interface RenderRegion {
  /** Canvas pixels per point. */
  scale: number;
  /** Top-left of the region in canvas pixels of the full sheet. */
  offsetX: number;
  offsetY: number;
  /** Region size in pixels (the canvas size). */
  width: number;
  height: number;
  /** Draw on the portrait paper as fed to the printer, instead of the logical sheet. */
  physical: boolean;
  intent: RenderIntent;
}

function toPixels(r: Rect, region: RenderRegion): Rect {
  return {
    x: r.x * region.scale - region.offsetX,
    y: r.y * region.scale - region.offsetY,
    w: r.w * region.scale,
    h: r.h * region.scale,
  };
}

function intersects(r: Rect, width: number, height: number): boolean {
  return r.x < width && r.y < height && r.x + r.w > 0 && r.y + r.h > 0;
}

/** Renders part of a sheet onto a canvas whose size is region.width × region.height. */
export async function renderSheet(
  ctx: CanvasRenderingContext2D,
  sheet: Sheet<SourcePage>,
  region: RenderRegion,
): Promise<void> {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, region.width, region.height);
  const map = (r: Rect) => toPixels(region.physical ? toPhysical(sheet, r) : r, region);
  const rotation = region.physical ? contentRotation(sheet) : 0;

  for (const p of sheet.placements) {
    const clip = map(p.clip);
    if (!intersects(clip, region.width, region.height)) continue;
    ctx.save();
    ctx.beginPath();
    ctx.rect(clip.x, clip.y, clip.w, clip.h);
    ctx.clip();
    await p.page.draw(ctx, map(p.rect), rotation, region.intent);
    ctx.restore();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  if (sheet.borders.length) {
    ctx.save();
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = Math.max(1, 0.5 * region.scale);
    for (const b of sheet.borders) {
      const r = map(b);
      ctx.strokeRect(r.x, r.y, r.w, r.h);
    }
    ctx.restore();
  }
}

/**
 * Copies one canvas row into packed RGB. Gray modes convert to luminance so
 * the printer receives neutral pixels.
 */
export function rgbaRowToRgb(rgba: Uint8ClampedArray, offset: number, width: number, out: Uint8Array, gray: boolean): void {
  let o = 0;
  let i = offset;
  if (gray) {
    for (let x = 0; x < width; x++, i += 4) {
      const y = (rgba[i] * 77 + rgba[i + 1] * 150 + rgba[i + 2] * 29 + 128) >> 8;
      out[o++] = y;
      out[o++] = y;
      out[o++] = y;
    }
  } else {
    for (let x = 0; x < width; x++, i += 4) {
      out[o++] = rgba[i];
      out[o++] = rgba[i + 1];
      out[o++] = rgba[i + 2];
    }
  }
}
