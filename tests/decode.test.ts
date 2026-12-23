import { describe, expect, it } from 'vitest';
import { findPaper } from '../src/printer/media';
import { ByteSink, PageEncoder, writeJobEnd, writeJobStart } from '../src/printer/pcl3gui2';
import { decodePcl } from './tools/decode-pcl';
import { buildVectors } from './mode10-vectors';

/** Pixels compare with the blue LSB dropped, which Mode 10 does not keep. */
function masked(row: Uint8Array): number[] {
  return Array.from(row, (v, i) => (i % 3 === 2 ? v & 0xfe : v));
}

describe('PCL round trip through the test decoder', () => {
  it('reproduces every row', () => {
    const width = 263;
    const steps = buildVectors(width, 400, 11).filter((s) => s.kind === 'row');
    const rows = steps.map((s) => (s.kind === 'row' ? s.data : new Uint8Array()));
    const sink = new ByteSink();
    writeJobStart(sink, 'rt');
    const enc = new PageEncoder(sink, {
      paper: findPaper('A4'),
      dpi: 300,
      mediaType: 0,
      quality: 0,
      colorMode: 0,
      widthPx: width,
    });
    for (const r of rows) enc.addRow(r.slice());
    enc.finish();
    writeJobEnd(sink);

    const [page] = decodePcl(sink.take());
    expect(page.width).toBe(width);
    expect(page.height).toBe(rows.length);
    rows.forEach((r, y) => {
      expect(masked(page.rgb.subarray(y * width * 3, (y + 1) * width * 3)), `row ${y}`).toEqual(masked(r));
    });
  });
});
