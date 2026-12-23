/** App preferences, kept on the device (localStorage). */
import type { PagesPerSheet } from './document/layout';
import { PAPER_SIZES } from './printer/media';

export const PAGES_PER_SHEET_OPTIONS: PagesPerSheet[] = [1, 2, 4, 6, 9, 16];

export interface AppPrefs {
  /** Pages per sheet used by label mode, per paper size id. Missing sizes use 1. */
  labelSheets: Record<string, PagesPerSheet>;
}

export const DEFAULT_PREFS: AppPrefs = {
  labelSheets: { A4: 4, A5: 2 },
};

const STORAGE_KEY = 'deskjet-app-prefs-v1';

function isPagesPerSheet(v: unknown): v is PagesPerSheet {
  return PAGES_PER_SHEET_OPTIONS.includes(v as PagesPerSheet);
}

export function loadPrefs(): AppPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PREFS;
    const saved = JSON.parse(raw) as Partial<AppPrefs>;
    const labelSheets: Record<string, PagesPerSheet> = {};
    for (const p of PAPER_SIZES) {
      const v = saved.labelSheets?.[p.id];
      if (isPagesPerSheet(v)) labelSheets[p.id] = v;
    }
    return { labelSheets };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function savePrefs(prefs: AppPrefs): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    /* storage full or disabled */
  }
}

export function labelPagesPerSheet(prefs: AppPrefs, paperId: string): PagesPerSheet {
  return prefs.labelSheets[paperId] ?? 1;
}
