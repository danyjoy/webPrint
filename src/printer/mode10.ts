/*
 * PCL "Mode 10" (delta-row RGB) compression, as used by the PCL3GUI2 printer
 * language of the HP DeskJet 2300 series.
 *
 * Ported from HPLIP prnt/hpcups/Mode10.cpp.
 * Copyright (c) 1996 - 2015, HP Co. All rights reserved.
 * Redistributed under HP's BSD-style license; see THIRD_PARTY_NOTICES.md.
 */

/** Pixels compare with the least significant bit of blue dropped, as in HPLIP. */
const WHITE = 0x00fffffe;

const LITERAL = 0x00;
const RLE = 0x80;

const NEW_PIXEL = 0x00;
const W_PIXEL = 0x20;
const NE_PIXEL = 0x40;
const CACHED_COLOR = 0x60;

function getPixel(row: Uint8Array, i: number): number {
  const o = i * 3;
  return WHITE & ((row[o] << 16) | (row[o + 1] << 8) | row[o + 2]);
}

function putPixel(row: Uint8Array, i: number, pixel: number): void {
  const o = i * 3;
  const p = pixel & WHITE;
  row[o] = (p >> 16) & 0xff;
  row[o + 1] = (p >> 8) & 0xff;
  row[o + 2] = p & 0xff;
}

function shortDelta(pixel: number, upper: number): number {
  const dr = ((pixel >> 16) & 0xff) - ((upper >> 16) & 0xff);
  const dg = ((pixel >> 8) & 0xff) - ((upper >> 8) & 0xff);
  const db = (pixel & 0xff) - (upper & 0xff);
  if (dr <= 15 && dr >= -16 && dg <= 15 && dg >= -16 && db <= 30 && db >= -32) {
    return (((dr << 10) & 0x7c00) | ((dg << 5) & 0x03e0) | ((db >> 1) & 0x1f) | 0x8000) & 0xffff;
  }
  return 0;
}

/**
 * Stateful row compressor. Each call to {@link compress} encodes one RGB row
 * against the previous row (the seed row). Call {@link reset} whenever the
 * printer's seed row is reset, for example after skipping blank rows.
 */
export class Mode10Encoder {
  readonly rowBytes: number;
  private readonly seed: Uint8Array;
  private readonly cur: Uint8Array;
  private readonly out: Uint8Array;
  private seeded = false;

  constructor(widthPixels: number) {
    if (widthPixels < 2) throw new Error('Mode 10 needs rows of at least 2 pixels');
    this.rowBytes = widthPixels * 3;
    this.seed = new Uint8Array(this.rowBytes).fill(0xff);
    this.cur = new Uint8Array(this.rowBytes);
    // Worst case expands data by 50 %, plus a little headroom for count bytes.
    this.out = new Uint8Array(this.rowBytes + (this.rowBytes >> 1) + 64);
  }

  /** Resets the seed row to white, mirroring Mode10::Flush. */
  reset(): void {
    if (!this.seeded) return;
    this.seeded = false;
    this.seed.fill(0xff);
  }

  /**
   * Compresses one row of packed RGB bytes (width * 3). Returns a view into an
   * internal buffer that is only valid until the next call. A zero-length result
   * means "repeat the seed row".
   */
  compress(input: Uint8Array): Uint8Array {
    if (input.length !== this.rowBytes) {
      throw new Error(`Expected ${this.rowBytes} bytes per row, got ${input.length}`);
    }
    const cur = this.cur;
    const seed = this.seed;
    const out = this.out;
    cur.set(input);

    let o = 0;
    const vli = (n: number) => {
      do {
        const b = Math.min(n, 255);
        out[o++] = b;
        if (n === 255) out[o++] = 0;
        n -= b;
      } while (n);
    };
    const writePixel = (index: number) => {
      const px = getPixel(cur, index);
      const delta = shortDelta(px, getPixel(seed, index));
      if (delta) {
        out[o++] = delta >> 8;
        out[o++] = delta & 0xff;
      } else {
        const p = px >> 1;
        out[o++] = (p >> 16) & 0xff;
        out[o++] = (p >> 8) & 0xff;
        out[o++] = p & 0xff;
      }
    };

    const lastPixel = this.rowBytes / 3 - 1;
    // A sentinel in the last pixel simplifies the end-of-row checks below.
    const realLastPixel = getPixel(cur, lastPixel);
    let newLastPixel = realLastPixel;
    while (getPixel(cur, lastPixel - 1) === newLastPixel || getPixel(seed, lastPixel) === newLastPixel) {
      newLastPixel += 0x100; // add one to green (unmasked, exactly as HPLIP does)
      putPixel(cur, lastPixel, newLastPixel);
    }

    let curPixel = 0;
    let cachedColor = WHITE;

    rows: do {
      let cmd = 0;
      let replacementCount: number;
      let pixelSource = 0;

      let seedCopyCount = curPixel;
      while (getPixel(seed, curPixel) === getPixel(cur, curPixel)) curPixel++;
      seedCopyCount = curPixel - seedCopyCount;

      if (curPixel === lastPixel) {
        putPixel(cur, lastPixel, realLastPixel);
        if (getPixel(seed, curPixel) === realLastPixel) break rows;
        cmd = LITERAL;
        pixelSource = NEW_PIXEL;
        replacementCount = 1;
        curPixel++;
      } else {
        replacementCount = curPixel;
        const rleRun = getPixel(cur, curPixel);
        curPixel++;
        while (rleRun === getPixel(cur, curPixel)) curPixel++;
        curPixel--;
        replacementCount = curPixel - replacementCount;

        if (replacementCount > 0) {
          curPixel++;
          replacementCount++;
          if (cachedColor === rleRun) {
            pixelSource = CACHED_COLOR;
          } else if (getPixel(seed, curPixel - replacementCount + 1) === rleRun) {
            pixelSource = NE_PIXEL;
          } else if (curPixel - replacementCount > 0 && getPixel(cur, curPixel - replacementCount - 1) === rleRun) {
            pixelSource = W_PIXEL;
          } else {
            pixelSource = NEW_PIXEL;
            cachedColor = rleRun;
          }
          cmd = RLE;
        }

        if (curPixel === lastPixel) {
          if (realLastPixel === rleRun) {
            putPixel(cur, lastPixel, realLastPixel);
            replacementCount++;
            curPixel++;
          }
        }

        if (replacementCount === 0) {
          const tempPixel = getPixel(cur, curPixel);
          cmd = LITERAL;
          if (cachedColor === tempPixel) {
            pixelSource = CACHED_COLOR;
          } else if (getPixel(seed, curPixel + 1) === tempPixel) {
            pixelSource = NE_PIXEL;
          } else if (curPixel > 0 && getPixel(cur, curPixel - 1) === tempPixel) {
            pixelSource = W_PIXEL;
          } else {
            pixelSource = NEW_PIXEL;
            cachedColor = tempPixel;
          }
          replacementCount = curPixel;
          let cachePixel: number;
          let nextPixel = getPixel(cur, curPixel + 1);
          do {
            if (++curPixel === lastPixel) {
              putPixel(cur, lastPixel, realLastPixel);
              curPixel++;
              break;
            }
            cachePixel = nextPixel;
          } while (
            cachePixel !== (nextPixel = getPixel(cur, curPixel + 1)) &&
            cachePixel !== getPixel(seed, curPixel)
          );
          replacementCount = curPixel - replacementCount;
        }
      }

      if (cmd === LITERAL) {
        replacementCount -= 1;
        cmd |= pixelSource | (Math.min(3, seedCopyCount) << 3) | Math.min(7, replacementCount);
        out[o++] = cmd;
        if (seedCopyCount >= 3) vli(seedCopyCount - 3);
        replacementCount += 1;
        const total = replacementCount;
        let upward = 1;
        if (pixelSource !== NEW_PIXEL) {
          replacementCount -= 1;
          upward = 2;
        }
        for (; upward <= total; upward++) {
          writePixel(curPixel - replacementCount);
          if ((upward - 8) % 255 === 0) out[o++] = Math.min(255, total - upward);
          replacementCount--;
        }
      } else {
        replacementCount -= 2;
        cmd |= pixelSource | (Math.min(3, seedCopyCount) << 3) | Math.min(7, replacementCount);
        out[o++] = cmd;
        if (seedCopyCount >= 3) vli(seedCopyCount - 3);
        replacementCount += 2;
        if (pixelSource === NEW_PIXEL) writePixel(curPixel - replacementCount);
        if (replacementCount - 2 >= 7) vli(replacementCount - 9);
      }
    } while (curPixel <= lastPixel);

    // HPLIP compresses in place and seeds the next row with that buffer.
    seed.set(cur);
    this.seeded = true;
    return out.subarray(0, o);
  }
}
