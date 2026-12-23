/**
 * Turns source pages and print settings into sheets of paper.
 *
 * Coordinates are in points (1/72 in) relative to the printable area of the
 * paper, with the origin at the top-left. A sheet is laid out in "logical"
 * coordinates: for landscape sheets the logical width is the paper's height.
 * {@link toPhysical} maps a logical placement onto the portrait paper the
 * printer actually feeds.
 */

import { BOTTOM_MARGIN_PT, findPaper, MARGIN_PT } from '../printer/media';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Rotation = 0 | 90 | 180 | 270;
export type Orientation = 'auto' | 'portrait' | 'landscape';
export type ScaleMode = 'fit' | 'fill' | 'actual' | 'custom';
export type PagesPerSheet = 1 | 2 | 4 | 6 | 9 | 16;

export interface LayoutSettings {
  paperId: string;
  orientation: Orientation;
  scaleMode: ScaleMode;
  /** Percentage of actual size, used when scaleMode is 'custom'. */
  customScale: number;
  pagesPerSheet: PagesPerSheet;
  pageOrder: 'across' | 'down';
  pageBorders: boolean;
}

export interface PageSize {
  widthPt: number;
  heightPt: number;
}

export interface Placement<P extends PageSize = PageSize> {
  page: P;
  /** Where the page is drawn, in logical sheet coordinates. May exceed the cell. */
  rect: Rect;
  /** The page's cell; drawing is clipped to it. */
  clip: Rect;
}

export interface Sheet<P extends PageSize = PageSize> {
  landscape: boolean;
  /** Logical size of the printable area. */
  width: number;
  height: number;
  placements: Placement<P>[];
  /** Cell outlines to draw when page borders are on. */
  borders: Rect[];
}

const GRID: Record<PagesPerSheet, [cols: number, rows: number]> = {
  1: [1, 1],
  2: [1, 2],
  4: [2, 2],
  6: [2, 3],
  9: [3, 3],
  16: [4, 4],
};

/** Space between pages when printing several per sheet. */
const CELL_GAP_PT = 6;

export function printableSize(paperId: string): { width: number; height: number } {
  const paper = findPaper(paperId);
  return { width: paper.widthPt - 2 * MARGIN_PT, height: paper.heightPt - MARGIN_PT - BOTTOM_MARGIN_PT };
}

function grid(n: PagesPerSheet, landscape: boolean): [number, number] {
  const [c, r] = GRID[n];
  return landscape ? [r, c] : [c, r];
}

function cells(width: number, height: number, n: PagesPerSheet, landscape: boolean, order: 'across' | 'down'): Rect[] {
  const [cols, rows] = grid(n, landscape);
  const gap = n > 1 ? CELL_GAP_PT : 0;
  const cw = (width - gap * (cols - 1)) / cols;
  const ch = (height - gap * (rows - 1)) / rows;
  const out: Rect[] = [];
  for (let i = 0; i < n; i++) {
    const col = order === 'across' ? i % cols : Math.floor(i / rows);
    const row = order === 'across' ? Math.floor(i / cols) : i % rows;
    out.push({ x: col * (cw + gap), y: row * (ch + gap), w: cw, h: ch });
  }
  return out;
}

function scaleFor(page: PageSize, cell: Rect, s: LayoutSettings): number {
  const fit = Math.min(cell.w / page.widthPt, cell.h / page.heightPt);
  switch (s.scaleMode) {
    case 'fit':
      return fit;
    case 'fill':
      return Math.max(cell.w / page.widthPt, cell.h / page.heightPt);
    case 'actual':
      return 1;
    case 'custom':
      return Math.max(1, Math.min(400, s.customScale)) / 100;
  }
}

function place<P extends PageSize>(page: P, cell: Rect, s: LayoutSettings): Placement<P> {
  const k = scaleFor(page, cell, s);
  const w = page.widthPt * k;
  const h = page.heightPt * k;
  return { page, rect: { x: cell.x + (cell.w - w) / 2, y: cell.y + (cell.h - h) / 2, w, h }, clip: cell };
}

/** Picks the orientation that shows the first page of the sheet largest. */
function autoLandscape(first: PageSize | undefined, s: LayoutSettings, width: number, height: number): boolean {
  if (!first) return false;
  const score = (landscape: boolean) => {
    const [lw, lh] = landscape ? [height, width] : [width, height];
    const cell = cells(lw, lh, s.pagesPerSheet, landscape, s.pageOrder)[0];
    return Math.min(cell.w / first.widthPt, cell.h / first.heightPt);
  };
  return score(true) > score(false) * 1.0001;
}

/** Lays out pages onto sheets, `pagesPerSheet` at a time. */
export function layoutSheets<P extends PageSize>(pages: P[], s: LayoutSettings): Sheet<P>[] {
  const { width, height } = printableSize(s.paperId);
  const sheets: Sheet<P>[] = [];
  for (let i = 0; i < pages.length; i += s.pagesPerSheet) {
    const group = pages.slice(i, i + s.pagesPerSheet);
    const landscape =
      s.orientation === 'landscape' || (s.orientation === 'auto' && autoLandscape(group[0], s, width, height));
    const [lw, lh] = landscape ? [height, width] : [width, height];
    const cellRects = cells(lw, lh, s.pagesPerSheet, landscape, s.pageOrder);
    sheets.push({
      landscape,
      width: lw,
      height: lh,
      placements: group.map((p, j) => place(p, cellRects[j], s)),
      borders: s.pageBorders && s.pagesPerSheet > 1 ? cellRects.slice(0, group.length) : [],
    });
  }
  return sheets;
}

/** A blank sheet (used to pad two-sided jobs). */
export function blankSheet<P extends PageSize>(paperId: string): Sheet<P> {
  const { width, height } = printableSize(paperId);
  return { landscape: false, width, height, placements: [], borders: [] };
}

/**
 * Maps a rectangle from logical sheet coordinates to the portrait printable
 * area. Landscape content is turned 90° counter-clockwise (PPD
 * LandscapeOrientation: Plus90), so it must be drawn rotated 270° clockwise.
 */
export function toPhysical(sheet: Sheet<PageSize>, r: Rect): Rect {
  if (!sheet.landscape) return r;
  // Logical width equals the physical height.
  return { x: r.y, y: sheet.width - (r.x + r.w), w: r.h, h: r.w };
}

export function contentRotation(sheet: Sheet<PageSize>): Rotation {
  return sheet.landscape ? 270 : 0;
}
