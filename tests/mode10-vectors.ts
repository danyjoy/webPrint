/**
 * Deterministic test rows for the Mode 10 encoder. The same rows are fed to
 * HPLIP's reference compressor to produce tests/fixtures/mode10-expected.bin.gz.
 */

export type Step = { kind: 'row'; data: Uint8Array } | { kind: 'reset' };

function prng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function buildVectors(width: number, rows: number, seed: number): Step[] {
  const rand = prng(seed);
  const steps: Step[] = [];
  let prev = new Uint8Array(width * 3).fill(0xff);
  const palette = [
    [255, 255, 255], [0, 0, 0], [255, 0, 0], [0, 128, 255], [30, 30, 30], [255, 255, 254], [254, 255, 255],
  ];
  for (let r = 0; r < rows; r++) {
    const kind = Math.floor(rand() * 10);
    let row = new Uint8Array(width * 3);
    if (kind === 0) {
      row.fill(0xff); // blank
    } else if (kind === 1) {
      row = prev.slice(); // identical to previous row
    } else if (kind === 2) {
      for (let i = 0; i < row.length; i++) row[i] = Math.floor(rand() * 256); // noise
    } else if (kind === 3) {
      // small deltas from previous row (exercises short-delta encoding)
      for (let i = 0; i < row.length; i++) row[i] = Math.max(0, Math.min(255, prev[i] + Math.floor(rand() * 41) - 20));
    } else if (kind === 4) {
      // text-like: white with black runs of varying length
      row.fill(0xff);
      let x = 0;
      while (x < width) {
        x += Math.floor(rand() * 40);
        const len = Math.floor(rand() * 600);
        for (let i = x; i < Math.min(width, x + len); i++) row.fill(0, i * 3, i * 3 + 3);
        x += len;
      }
    } else if (kind === 5) {
      // palette runs
      let x = 0;
      while (x < width) {
        const c = palette[Math.floor(rand() * palette.length)];
        const len = 1 + Math.floor(rand() * (rand() < 0.2 ? 700 : 12));
        for (let i = x; i < Math.min(width, x + len); i++) row.set(c, i * 3);
        x += len;
      }
    } else if (kind === 6) {
      // horizontal gradient
      for (let i = 0; i < width; i++) row.set([i & 0xff, (i * 3) & 0xff, 255 - (i & 0xff)], i * 3);
    } else if (kind === 7) {
      // previous row with sparse changes
      row = prev.slice();
      const n = Math.floor(rand() * 20);
      for (let k = 0; k < n; k++) row[Math.floor(rand() * row.length)] = Math.floor(rand() * 256);
    } else if (kind === 8) {
      // same as previous except the last pixel (end-of-row edge cases)
      row = prev.slice();
      row.set([Math.floor(rand() * 256), Math.floor(rand() * 256), Math.floor(rand() * 256)], (width - 1) * 3);
    } else {
      steps.push({ kind: 'reset' });
      prev = new Uint8Array(width * 3).fill(0xff);
      row.fill(0xff);
      row.set([0, 0, 0], (width - 2) * 3);
    }
    steps.push({ kind: 'row', data: row });
    prev = row;
  }
  return steps;
}

export const VECTOR_SETS: Array<[width: number, rows: number, seed: number]> = [
  [2, 50, 1],
  [3, 50, 2],
  [17, 300, 3],
  [263, 400, 4],
  [1500, 120, 5],
];

/** Serialises steps in the reference harness input format. */
export function encodeHarnessInput(width: number, steps: Step[]): Uint8Array {
  const size = 8 + steps.reduce((n, s) => n + 1 + (s.kind === 'row' ? s.data.length : 0), 0);
  const buf = new Uint8Array(size);
  const dv = new DataView(buf.buffer);
  dv.setUint32(0, width, true);
  dv.setUint32(4, steps.length, true);
  let o = 8;
  for (const s of steps) {
    buf[o++] = s.kind === 'row' ? 0 : 1;
    if (s.kind === 'row') {
      buf.set(s.data, o);
      o += s.data.length;
    }
  }
  return buf;
}
