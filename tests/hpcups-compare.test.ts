/**
 * End-to-end comparison with HPLIP's real hpcups filter.
 *
 * Skipped unless HPCUPS points to an hpcups binary built with the Ernie filter
 * disabled and HPCUPS_PPD points to hp-deskjet_2300_series.ppd. See
 * tests/README.md for how to build it.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findPaper, printableArea, type PaperSize } from '../src/printer/media';
import { ByteSink, PageEncoder, writeJobEnd, writeJobStart } from '../src/printer/pcl3gui2';
import { cupsRaster, type RasterPage } from './cups-raster';

const HPCUPS = process.env.HPCUPS;
const PPD = process.env.HPCUPS_PPD;

function syntheticRows(paper: PaperSize, dpi: number, seed: number): Uint8Array[] {
  const { width, height } = printableArea(paper, dpi);
  const rows: Uint8Array[] = [];
  let s = seed;
  const rand = () => ((s = (s * 1103515245 + 12345) >>> 0) / 4294967296);
  for (let y = 0; y < height; y++) {
    const row = new Uint8Array(width * 3).fill(0xff);
    const band = Math.floor((y / height) * 10);
    if (band === 1 || band === 2) {
      // text-like lines
      if (y % 40 < 22) {
        for (let x = 50; x < width - 50; x++) if (((x * 7 + y * 3) % 23) < 9) row.fill(0, x * 3, x * 3 + 3);
      }
    } else if (band === 4) {
      for (let x = 0; x < width; x++) row.set([(x + y) & 0xff, (x * 2) & 0xff, (y * 3) & 0xff], x * 3);
    } else if (band === 6) {
      for (let x = width >> 2; x < (width * 3) >> 2; x++) row.set([rand() * 256, rand() * 256, rand() * 256], x * 3);
    } else if (band === 8) {
      row.fill(0x20, 0, (width >> 1) * 3);
      row.set([255, 0, 0], (width - 1) * 3);
    }
    rows.push(row);
  }
  return rows;
}

function stripPjl(buf: Uint8Array): Uint8Array {
  const marker = Buffer.from('@PJL ENTER LANGUAGE=PCL3GUI\n', 'latin1');
  const idx = Buffer.from(buf).indexOf(marker);
  if (idx < 0) throw new Error('PJL language switch not found');
  return buf.subarray(idx + marker.length);
}

describe.skipIf(!HPCUPS || !PPD)('PCL3GUI2 output vs hpcups', () => {
  const cases: Array<{ name: string; paper: string; dpi: number; media: number; out: number; step: 0 | 1 | 2 }> = [
    { name: 'A4 normal color', paper: 'A4', dpi: 600, media: 0, out: 0, step: 0 },
    { name: 'Letter draft', paper: 'Letter', dpi: 300, media: 0, out: -2, step: 0 },
    { name: 'A6 best grayscale', paper: 'A6', dpi: 600, media: 5, out: 1, step: 1 },
    { name: 'Legal black only', paper: 'Legal', dpi: 300, media: 0, out: -2, step: 2 },
  ];

  for (const c of cases) {
    it(c.name, () => {
      const paper = findPaper(c.paper);
      const pages: RasterPage[] = [1, 2].map((seed) => ({
        paper,
        dpi: c.dpi,
        mediaType: c.media,
        outputType: c.out,
        rowStep: c.step,
        rows: syntheticRows(paper, c.dpi, seed),
      }));

      const dir = mkdtempSync(join(tmpdir(), 'hpcups-'));
      const rasterFile = join(dir, 'in.ras');
      writeFileSync(rasterFile, cupsRaster(pages));
      const theirs = execFileSync(HPCUPS!, ['1', 'user', 'test', '1', '', rasterFile], {
        env: { ...process.env, PPD },
        maxBuffer: 1 << 30,
        stdio: ['ignore', 'pipe', 'ignore'],
      });

      const sink = new ByteSink();
      writeJobStart(sink, 'test');
      for (const p of pages) {
        const enc = new PageEncoder(sink, {
          paper,
          dpi: c.dpi,
          mediaType: c.media,
          quality: c.out,
          colorMode: c.step,
          widthPx: printableArea(paper, c.dpi).width,
        });
        for (const r of p.rows) enc.addRow(r.slice());
        enc.finish();
      }
      writeJobEnd(sink);
      const ours = sink.take();

      // Both start with reset + UEL; the PJL comment lines differ by design.
      expect(Buffer.from(ours.subarray(0, 11)).toString('latin1')).toBe(
        Buffer.from(theirs.subarray(0, 11)).toString('latin1'),
      );
      const a = Buffer.from(stripPjl(ours));
      const b = Buffer.from(stripPjl(new Uint8Array(theirs)));
      if (!a.equals(b)) {
        let i = 0;
        while (i < a.length && a[i] === b[i]) i++;
        throw new Error(
          `outputs differ at byte ${i} (ours ${a.length} bytes, hpcups ${b.length} bytes)\n` +
            `ours:   ${JSON.stringify(a.subarray(Math.max(0, i - 20), i + 20).toString('latin1'))}\n` +
            `hpcups: ${JSON.stringify(b.subarray(Math.max(0, i - 20), i + 20).toString('latin1'))}`,
        );
      }
    }, 120_000);
  }
});
