/** Page selection, copies, ordering and manual two-sided printing. */

import { blankSheet, type PageSize, type Sheet } from './layout';

/**
 * Parses a page range like "1-3, 5, 8-" into sorted, de-duplicated 1-based
 * page numbers. An empty string selects every page.
 */
export function parsePageRange(text: string, pageCount: number): number[] {
  const trimmed = text.trim();
  if (!trimmed) return Array.from({ length: pageCount }, (_, i) => i + 1);
  const pages = new Set<number>();
  for (const raw of trimmed.split(',')) {
    const part = raw.trim();
    if (!part) continue;
    const m = /^(\d*)\s*(?:(-)\s*(\d*))?$/.exec(part);
    if (!m || (!m[1] && !m[3])) throw new Error(`"${part}" is not a valid page or range.`);
    const start = m[1] ? Number(m[1]) : 1;
    const end = m[2] ? (m[3] ? Number(m[3]) : pageCount) : start;
    if (start < 1 || end < 1) throw new Error('Page numbers start at 1.');
    if (start > end) throw new Error(`"${part}" runs backwards.`);
    if (start > pageCount) throw new Error(`Page ${start} does not exist (there are ${pageCount}).`);
    for (let p = start; p <= Math.min(end, pageCount); p++) pages.add(p);
  }
  if (pages.size === 0) throw new Error('No pages selected.');
  return [...pages].sort((a, b) => a - b);
}

export interface PlanSettings {
  paperId: string;
  copies: number;
  collate: boolean;
  reverse: boolean;
  twoSided: boolean;
  /** Print back sides last-to-first (fallback if the printer stacks the other way). */
  reverseBackSides: boolean;
}

/** One trip of paper through the printer. Two-sided jobs have two passes. */
export interface Pass<P extends PageSize> {
  label: string;
  sheets: Sheet<P>[];
}

function withCopies<T>(items: T[], copies: number, collate: boolean): T[] {
  const out: T[] = [];
  if (collate) {
    for (let c = 0; c < copies; c++) out.push(...items);
  } else {
    for (const item of items) for (let c = 0; c < copies; c++) out.push(item);
  }
  return out;
}

/**
 * Builds the passes for a job. For manual two-sided printing, pass 1 prints the
 * fronts (sheet sides 1, 3, 5, …) and pass 2 the backs (2, 4, 6, …). Odd sheet
 * counts get a blank back so every copy keeps its pairs together.
 */
export function planPasses<P extends PageSize>(sides: Sheet<P>[], s: PlanSettings): Pass<P>[] {
  const copies = Math.max(1, Math.min(99, Math.floor(s.copies) || 1));
  if (!s.twoSided) {
    const ordered = s.reverse ? [...sides].reverse() : sides;
    return [{ label: 'Printing', sheets: withCopies(ordered, copies, s.collate) }];
  }

  const padded = sides.length % 2 === 1 ? [...sides, blankSheet<P>(s.paperId)] : sides;
  const pairs: Array<[Sheet<P>, Sheet<P>]> = [];
  for (let i = 0; i < padded.length; i += 2) pairs.push([padded[i], padded[i + 1]]);
  const ordered = s.reverse ? pairs.reverse() : pairs;
  const physical = withCopies(ordered, copies, s.collate);
  const fronts = physical.map((p) => p[0]);
  let backs = physical.map((p) => p[1]);
  if (s.reverseBackSides) backs = backs.reverse();
  return [
    { label: 'Printing front sides', sheets: fronts },
    { label: 'Printing back sides', sheets: backs },
  ];
}
