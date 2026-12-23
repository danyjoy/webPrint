import { describe, expect, it } from 'vitest';
import { layoutSheets, printableSize, toPhysical, type LayoutSettings } from '../src/document/layout';
import { parsePageRange, planPasses } from '../src/document/jobPlan';

const A4_PAGE = { widthPt: 595.44, heightPt: 841.68 };
const LANDSCAPE_PAGE = { widthPt: 841.68, heightPt: 595.44 };

const base: LayoutSettings = {
  paperId: 'A4',
  orientation: 'auto',
  scaleMode: 'fit',
  customScale: 100,
  pagesPerSheet: 1,
  pageOrder: 'across',
  pageBorders: false,
};

describe('layoutSheets', () => {
  it('fits a portrait page inside the printable area, centred', () => {
    const [sheet] = layoutSheets([A4_PAGE], base);
    const { width, height } = printableSize('A4');
    expect(sheet.landscape).toBe(false);
    const r = sheet.placements[0].rect;
    expect(r.w).toBeLessThanOrEqual(width + 1e-9);
    expect(r.h).toBeLessThanOrEqual(height + 1e-9);
    // One side touches the printable area; the page is centred both ways.
    expect(Math.max(r.w / width, r.h / height)).toBeCloseTo(1, 6);
    expect(r.x).toBeCloseTo((width - r.w) / 2, 6);
    expect(r.y).toBeCloseTo((height - r.h) / 2, 6);
  });

  it('turns the sheet for landscape pages in auto mode', () => {
    const [sheet] = layoutSheets([LANDSCAPE_PAGE], base);
    expect(sheet.landscape).toBe(true);
  });

  it('uses actual size when asked, even if it overflows', () => {
    const [sheet] = layoutSheets([A4_PAGE], { ...base, scaleMode: 'actual' });
    expect(sheet.placements[0].rect.w).toBeCloseTo(595.44, 6);
  });

  it('applies a custom percentage of actual size', () => {
    const [sheet] = layoutSheets([A4_PAGE], { ...base, scaleMode: 'custom', customScale: 50 });
    expect(sheet.placements[0].rect.w).toBeCloseTo(297.72, 6);
  });

  it('fill covers the cell', () => {
    const [sheet] = layoutSheets([LANDSCAPE_PAGE], { ...base, orientation: 'portrait', scaleMode: 'fill' });
    const p = sheet.placements[0];
    expect(p.rect.h).toBeCloseTo(p.clip.h, 6);
    expect(p.rect.w).toBeGreaterThan(p.clip.w);
  });

  it('puts two portrait pages side by side on a landscape sheet', () => {
    const sheets = layoutSheets([A4_PAGE, A4_PAGE, A4_PAGE], { ...base, pagesPerSheet: 2 });
    expect(sheets).toHaveLength(2);
    expect(sheets[0].landscape).toBe(true);
    const [a, b] = sheets[0].placements;
    expect(a.clip.y).toBe(b.clip.y);
    expect(b.clip.x).toBeGreaterThan(a.clip.x);
    expect(sheets[1].placements).toHaveLength(1);
  });

  it('orders 4-up pages across or down', () => {
    const pages = [A4_PAGE, A4_PAGE, A4_PAGE, A4_PAGE];
    const across = layoutSheets(pages, { ...base, pagesPerSheet: 4, orientation: 'portrait' })[0].placements;
    const down = layoutSheets(pages, { ...base, pagesPerSheet: 4, orientation: 'portrait', pageOrder: 'down' })[0]
      .placements;
    expect(across[1].clip.x).toBeGreaterThan(across[0].clip.x);
    expect(across[1].clip.y).toBe(across[0].clip.y);
    expect(down[1].clip.y).toBeGreaterThan(down[0].clip.y);
    expect(down[1].clip.x).toBe(down[0].clip.x);
  });

  it('maps landscape content onto the portrait paper', () => {
    const [sheet] = layoutSheets([LANDSCAPE_PAGE], base);
    const { width, height } = printableSize('A4');
    const full = toPhysical(sheet, { x: 0, y: 0, w: sheet.width, h: sheet.height });
    expect(full.x).toBeCloseTo(0, 6);
    expect(full.y).toBeCloseTo(0, 6);
    expect(full.w).toBeCloseTo(width, 6);
    expect(full.h).toBeCloseTo(height, 6);
    // The logical top-left corner ends up at the physical bottom-left.
    const corner = toPhysical(sheet, { x: 0, y: 0, w: 10, h: 10 });
    expect(corner.x).toBe(0);
    expect(corner.y).toBeCloseTo(height - 10, 6);
  });
});

describe('parsePageRange', () => {
  it('selects all pages when empty', () => {
    expect(parsePageRange('  ', 3)).toEqual([1, 2, 3]);
  });
  it('handles lists, ranges and open ends', () => {
    expect(parsePageRange('5, 1-2, 2, 7-', 8)).toEqual([1, 2, 5, 7, 8]);
    expect(parsePageRange('-2', 8)).toEqual([1, 2]);
  });
  it('clips ranges that run past the end', () => {
    expect(parsePageRange('3-10', 4)).toEqual([3, 4]);
  });
  it('rejects bad input', () => {
    expect(() => parsePageRange('abc', 3)).toThrow();
    expect(() => parsePageRange('4-2', 5)).toThrow();
    expect(() => parsePageRange('9', 5)).toThrow();
    expect(() => parsePageRange('0', 5)).toThrow();
  });
});

describe('planPasses', () => {
  const sheets = layoutSheets([1, 2, 3].map(() => A4_PAGE), base);
  const plan = { paperId: 'A4', copies: 1, collate: true, reverse: false, twoSided: false, reverseBackSides: false };

  it('repeats collated and uncollated copies', () => {
    const [a, b, c] = sheets;
    expect(planPasses(sheets, { ...plan, copies: 2 })[0].sheets).toEqual([a, b, c, a, b, c]);
    expect(planPasses(sheets, { ...plan, copies: 2, collate: false })[0].sheets).toEqual([a, a, b, b, c, c]);
    expect(planPasses(sheets, { ...plan, reverse: true })[0].sheets).toEqual([c, b, a]);
  });

  it('splits two-sided jobs into fronts and backs, padding odd counts', () => {
    const passes = planPasses(sheets, { ...plan, twoSided: true });
    expect(passes).toHaveLength(2);
    expect(passes[0].sheets).toEqual([sheets[0], sheets[2]]);
    expect(passes[1].sheets[0]).toBe(sheets[1]);
    expect(passes[1].sheets[1].placements).toHaveLength(0);
  });

  it('keeps pairs together across collated copies', () => {
    const passes = planPasses(sheets, { ...plan, twoSided: true, copies: 2 });
    expect(passes[0].sheets).toEqual([sheets[0], sheets[2], sheets[0], sheets[2]]);
    expect(passes[1].sheets.map((s) => s.placements.length)).toEqual([1, 0, 1, 0]);
  });
});
