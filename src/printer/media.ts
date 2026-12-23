/**
 * Paper sizes, media types and print qualities supported by the HP DeskJet 2300
 * series, taken from HPLIP's hp-deskjet_2300_series.ppd (hpcups 3.25.8).
 */

export interface PaperSize {
  id: string;
  label: string;
  /** Physical size in PostScript points (1/72 in). */
  widthPt: number;
  heightPt: number;
  /** PCL paper size code (the PPD's cupsInteger0). */
  pclId: number;
  /** Photo-paper media types are only allowed on these sizes (PPD UIConstraints). */
  photoSize: boolean;
}

/** Unprintable margin at the top, left and right: 8.4 pt (≈3 mm), as in HPLIP's PPD. */
export const MARGIN_PT = 8.4;

/**
 * Unprintable margin at the bottom. HPLIP's PPD claims 3 mm, but the DeskJet
 * 2331 stops printing about 14 mm from the bottom edge (measured with the test
 * page; HP support also gives 12.7–14.5 mm for DeskJets). 14.5 mm ≈ 41.1 pt.
 */
export const BOTTOM_MARGIN_PT = (14.5 * 72) / 25.4;

/** HPMechOffset from the PPD, in 1/1000 inch. */
export const MECH_OFFSET = 117;

export const PAPER_SIZES: PaperSize[] = [
  { id: 'A4', label: 'A4 (210 × 297 mm)', widthPt: 595.44, heightPt: 841.68, pclId: 26, photoSize: false },
  { id: 'Letter', label: 'Letter (8.5 × 11 in)', widthPt: 612, heightPt: 792, pclId: 2, photoSize: false },
  { id: 'Legal', label: 'Legal (8.5 × 14 in)', widthPt: 612, heightPt: 1008, pclId: 3, photoSize: false },
  { id: 'A5', label: 'A5 (148 × 210 mm)', widthPt: 419.76, heightPt: 595.44, pclId: 25, photoSize: false },
  { id: 'A6', label: 'A6 (105 × 148 mm)', widthPt: 297.36, heightPt: 419.76, pclId: 73, photoSize: true },
  { id: 'B5', label: 'B5 (176 × 250 mm)', widthPt: 498.96, heightPt: 708.48, pclId: 101, photoSize: false },
  { id: 'Executive', label: 'Executive (7.25 × 10.5 in)', widthPt: 522, heightPt: 756, pclId: 1, photoSize: false },
  { id: 'Statement', label: 'Statement (5.5 × 8.5 in)', widthPt: 396, heightPt: 612, pclId: 15, photoSize: false },
  { id: '8.5x13', label: 'Folio (8.5 × 13 in)', widthPt: 612, heightPt: 936, pclId: 10, photoSize: false },
  { id: 'Photo4x6', label: 'Photo 4 × 6 in', widthPt: 288, heightPt: 432, pclId: 74, photoSize: true },
  { id: 'Photo5x7', label: 'Photo 5 × 7 in', widthPt: 360, heightPt: 504, pclId: 122, photoSize: true },
  { id: 'Env10', label: '#10 Envelope (4.125 × 9.5 in)', widthPt: 297, heightPt: 684, pclId: 81, photoSize: false },
  { id: 'EnvDL', label: 'DL Envelope (110 × 220 mm)', widthPt: 311.76, heightPt: 623.52, pclId: 90, photoSize: false },
];

export interface MediaType {
  id: string;
  label: string;
  /** PCL media type (the PPD's cupsMediaType). */
  pclType: number;
  /** HP photo paper: only allowed on photo sizes. */
  photoOnly: boolean;
}

export const MEDIA_TYPES: MediaType[] = [
  { id: 'Plain', label: 'Plain paper', pclType: 0, photoOnly: false },
  { id: 'Glossy', label: 'HP photo paper', pclType: 5, photoOnly: true },
  { id: 'CoatedMatte', label: 'Matte brochure / presentation', pclType: 2, photoOnly: false },
  { id: 'BrochureGlossy', label: 'Glossy brochure', pclType: 8, photoOnly: false },
];

export interface Quality {
  id: 'draft' | 'normal' | 'best';
  label: string;
  dpi: number;
  /** The PPD's OutputType, sent as ESC*o#M. */
  pclQuality: number;
  /** Draft is only allowed on plain paper. */
  plainOnly: boolean;
}

export const QUALITIES: Quality[] = [
  { id: 'draft', label: 'Draft (300 dpi, faster)', dpi: 300, pclQuality: -2, plainOnly: true },
  { id: 'normal', label: 'Normal (600 dpi)', dpi: 600, pclQuality: 0, plainOnly: false },
  { id: 'best', label: 'Best (600 dpi, slower)', dpi: 600, pclQuality: 1, plainOnly: false },
];

/** Values of the PCL3GUI grayscale command (the PPD's cupsRowStep). */
export type ColorMode = 'color' | 'gray' | 'black';
export const COLOR_MODES: { id: ColorMode; label: string; pclMode: 0 | 1 | 2 }[] = [
  { id: 'color', label: 'Color', pclMode: 0 },
  { id: 'gray', label: 'Grayscale (high quality, uses color ink)', pclMode: 1 },
  { id: 'black', label: 'Black ink only', pclMode: 2 },
];

export function findPaper(id: string): PaperSize {
  return PAPER_SIZES.find((p) => p.id === id) ?? PAPER_SIZES[0];
}
export function findMedia(id: string): MediaType {
  return MEDIA_TYPES.find((m) => m.id === id) ?? MEDIA_TYPES[0];
}
export function findQuality(id: string): Quality {
  return QUALITIES.find((q) => q.id === id) ?? QUALITIES[1];
}

/** Printable area of a paper size in device pixels, as CUPS computes cupsWidth/cupsHeight. */
export function printableArea(paper: PaperSize, dpi: number): { width: number; height: number } {
  return {
    width: Math.round(((paper.widthPt - 2 * MARGIN_PT) * dpi) / 72),
    height: Math.round(((paper.heightPt - MARGIN_PT - BOTTOM_MARGIN_PT) * dpi) / 72),
  };
}
