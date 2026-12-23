import type { LayoutSettings } from './document/layout';
import type { PlanSettings } from './document/jobPlan';
import { findMedia, findPaper, findQuality } from './printer/media';
import type { DeviceSettings } from './print/printJob';

export interface PrintSettings extends LayoutSettings, Omit<PlanSettings, 'paperId'>, DeviceSettings {
  pageRange: string;
  /** Pages per sheet follows the per-paper-size table in the app preferences. */
  labelMode: boolean;
}

export const DEFAULT_SETTINGS: PrintSettings = {
  paperId: 'A4',
  mediaId: 'Plain',
  qualityId: 'normal',
  colorMode: 'color',
  orientation: 'auto',
  scaleMode: 'fit',
  customScale: 100,
  pagesPerSheet: 1,
  pageOrder: 'across',
  pageBorders: false,
  pageRange: '',
  copies: 1,
  collate: true,
  reverse: false,
  twoSided: false,
  reverseBackSides: false,
  labelMode: false,
};

const STORAGE_KEY = 'deskjet-print-settings-v1';

/** Settings that are about one document and should not be remembered. */
const PER_JOB: (keyof PrintSettings)[] = ['pageRange', 'copies'];

/** Applies the printer's PPD constraints. Returns the adjusted settings. */
export function normalize(s: PrintSettings): PrintSettings {
  const out = { ...s };
  const paper = findPaper(out.paperId);
  out.paperId = paper.id;
  if (findMedia(out.mediaId).photoOnly && !paper.photoSize) out.mediaId = 'Plain';
  out.mediaId = findMedia(out.mediaId).id;
  if (findQuality(out.qualityId).plainOnly && out.mediaId !== 'Plain') out.qualityId = 'normal';
  out.qualityId = findQuality(out.qualityId).id;
  out.copies = Math.max(1, Math.min(99, Math.floor(Number(out.copies)) || 1));
  out.customScale = Math.max(10, Math.min(400, Math.round(Number(out.customScale)) || 100));
  return out;
}

export function loadSettings(): PrintSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const saved = JSON.parse(raw) as Partial<PrintSettings>;
    return normalize({ ...DEFAULT_SETTINGS, ...saved });
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(s: PrintSettings): void {
  const copy: Partial<PrintSettings> = { ...s };
  for (const k of PER_JOB) delete copy[k];
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(copy));
  } catch {
    /* storage full or disabled */
  }
}
