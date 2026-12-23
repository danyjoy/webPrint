/**
 * Minimal CUPS raster (v3, uncompressed, little-endian) writer, used to feed
 * the same pages to HPLIP's hpcups filter for comparison tests.
 */
import type { PaperSize } from '../src/printer/media';
import { BOTTOM_MARGIN_PT, MARGIN_PT, printableArea } from '../src/printer/media';

export interface RasterPage {
  paper: PaperSize;
  dpi: number;
  mediaType: number;
  outputType: number;
  rowStep: 0 | 1 | 2;
  rows: Uint8Array[];
}

const HEADER_SIZE = 1796;

function putString(buf: Buffer, offset: number, text: string): void {
  buf.write(text, offset, 63, 'latin1');
}

export function cupsRaster(pages: RasterPage[]): Buffer {
  const parts: Buffer[] = [Buffer.from('3SaR', 'latin1')];
  for (const p of pages) {
    const { width, height } = printableArea(p.paper, p.dpi);
    if (p.rows.length !== height) throw new Error('row count mismatch');
    const h = Buffer.alloc(HEADER_SIZE);
    const u32 = (off: number, v: number) => h.writeUInt32LE(v >>> 0, off);
    const f32 = (off: number, v: number) => h.writeFloatLE(v, off);
    putString(h, 192, String(p.outputType)); // OutputType
    u32(276, p.dpi);
    u32(280, p.dpi);
    const left = MARGIN_PT;
    const bottom = BOTTOM_MARGIN_PT;
    const right = p.paper.widthPt - MARGIN_PT;
    const top = p.paper.heightPt - MARGIN_PT;
    u32(284, Math.trunc(left));
    u32(288, Math.trunc(bottom));
    u32(292, Math.trunc(right));
    u32(296, Math.trunc(top));
    u32(312, Math.trunc(left)); // Margins
    u32(316, Math.trunc(bottom));
    u32(324, 1); // MediaPosition
    u32(340, 1); // NumCopies
    u32(352, Math.trunc(p.paper.widthPt));
    u32(356, Math.trunc(p.paper.heightPt));
    u32(372, width);
    u32(376, height);
    u32(380, p.mediaType);
    u32(384, 8); // bits per color
    u32(388, 24); // bits per pixel
    u32(392, width * 3);
    u32(396, 0); // chunky
    u32(400, 1); // RGB
    u32(416, p.rowStep);
    u32(420, 3);
    f32(424, 1); // borderless scaling factor
    f32(428, p.paper.widthPt);
    f32(432, p.paper.heightPt);
    f32(436, left);
    f32(440, bottom);
    f32(444, right);
    f32(448, top);
    u32(452, p.paper.pclId); // cupsInteger[0]
    putString(h, 1732, p.paper.id);
    parts.push(h);
    for (const r of p.rows) parts.push(Buffer.from(r));
  }
  return Buffer.concat(parts);
}
