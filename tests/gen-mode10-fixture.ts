/**
 * Regenerates tests/fixtures/mode10-expected.bin.gz from HPLIP's reference
 * Mode 10 compressor. Only needed when the vectors change.
 *
 *   node tests/gen-mode10-fixture.ts /path/to/mode10ref
 *
 * mode10ref is a small harness compiled from HPLIP prnt/hpcups/Mode10.cpp,
 * Compressor.cpp and Processor.cpp (see tests/README.md).
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { buildVectors, encodeHarnessInput, VECTOR_SETS } from './mode10-vectors.ts';

const ref = process.argv[2];
if (!ref) throw new Error('usage: node tests/gen-mode10-fixture.ts <mode10ref>');

const outputs: Buffer[] = [];
for (const [w, n, seed] of VECTOR_SETS) {
  const steps = buildVectors(w, n, seed);
  const out = execFileSync(ref, { input: encodeHarnessInput(w, steps), maxBuffer: 1 << 28 });
  const header = Buffer.alloc(4);
  header.writeUInt32LE(out.length);
  outputs.push(header, out);
}
mkdirSync(new URL('./fixtures/', import.meta.url), { recursive: true });
writeFileSync(new URL('./fixtures/mode10-expected.bin.gz', import.meta.url), gzipSync(Buffer.concat(outputs)));
console.log('fixture written');
