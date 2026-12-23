import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { Mode10Encoder } from '../src/printer/mode10';
import { buildVectors, VECTOR_SETS } from './mode10-vectors';

/** Splits the fixture into one expected byte string per vector set and row. */
function loadExpected(): Uint8Array[][] {
  const buf = gunzipSync(readFileSync(new URL('./fixtures/mode10-expected.bin.gz', import.meta.url)));
  const sets: Uint8Array[][] = [];
  let o = 0;
  while (o < buf.length) {
    const setLen = buf.readUInt32LE(o);
    o += 4;
    const end = o + setLen;
    const rows: Uint8Array[] = [];
    while (o < end) {
      const len = buf.readUInt32LE(o);
      o += 4;
      rows.push(new Uint8Array(buf.subarray(o, o + len)));
      o += len;
    }
    sets.push(rows);
  }
  return sets;
}

describe('Mode10Encoder', () => {
  const expected = loadExpected();

  VECTOR_SETS.forEach(([width, rows, seed], setIndex) => {
    it(`matches HPLIP byte for byte (width ${width}, ${rows} rows)`, () => {
      const enc = new Mode10Encoder(width);
      const steps = buildVectors(width, rows, seed);
      const want = expected[setIndex];
      let r = 0;
      for (const step of steps) {
        if (step.kind === 'reset') {
          enc.reset();
          continue;
        }
        const got = enc.compress(step.data);
        expect(Array.from(got), `row ${r}`).toEqual(Array.from(want[r]));
        r++;
      }
      expect(r).toBe(want.length);
    });
  });

  it('returns an empty result for a row identical to the seed row', () => {
    const enc = new Mode10Encoder(10);
    const white = new Uint8Array(30).fill(0xff);
    expect(enc.compress(white).length).toBe(0);
  });

  it('does not modify the caller buffer', () => {
    const enc = new Mode10Encoder(4);
    const row = new Uint8Array([1, 2, 3, 1, 2, 3, 1, 2, 3, 1, 2, 3]);
    const copy = row.slice();
    enc.compress(row);
    expect(row).toEqual(copy);
  });
});
