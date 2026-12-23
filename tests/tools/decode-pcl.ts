/**
 * Decodes a PCL3GUI file produced by this app back into PNG images, one per
 * page, so output can be checked without a printer.
 *
 *   node tests/tools/decode-pcl.ts job.pcl out-dir
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { deflateSync } from 'node:zlib';

export interface DecodedPage {
  width: number;
  height: number;
  dpi: number;
  /** Header commands seen before raster data, e.g. "&l26A". */
  commands: string[];
  rgb: Uint8Array;
}

function decodeMode10(data: Uint8Array, seed: Uint8Array, width: number): Uint8Array {
  const row = seed.slice();
  const px = (buf: Uint8Array, i: number) => (buf[i * 3] << 16) | (buf[i * 3 + 1] << 8) | (buf[i * 3 + 2] & 0xfe);
  const put = (i: number, p: number) => {
    row[i * 3] = (p >> 16) & 0xff;
    row[i * 3 + 1] = (p >> 8) & 0xff;
    row[i * 3 + 2] = p & 0xff;
  };
  let o = 0;
  let cur = 0;
  let cache = 0xfffffe;
  const vli = () => {
    let n = 0;
    let b: number;
    do {
      b = data[o++];
      n += b;
    } while (b === 255);
    return n;
  };
  const readPixel = (at: number) => {
    const b0 = data[o];
    if (b0 & 0x80) {
      const v = (data[o] << 8) | data[o + 1];
      o += 2;
      const sx = (x: number) => (x & 0x10 ? x - 32 : x);
      const s = px(seed, at);
      const r = ((s >> 16) & 0xff) + sx((v >> 10) & 0x1f);
      const g = ((s >> 8) & 0xff) + sx((v >> 5) & 0x1f);
      const bl = (s & 0xff) + sx(v & 0x1f) * 2;
      return ((r & 0xff) << 16) | ((g & 0xff) << 8) | (bl & 0xff);
    }
    const v = ((data[o] << 16) | (data[o + 1] << 8) | data[o + 2]) << 1;
    o += 3;
    return v & 0xfffffe;
  };
  while (o < data.length && cur < width) {
    const cmd = data[o++];
    const rle = (cmd & 0x80) !== 0;
    const source = (cmd >> 5) & 3;
    let seedCount = (cmd >> 3) & 3;
    const rc = cmd & 7;
    if (seedCount === 3) seedCount += vli();
    cur += seedCount;
    const first = () => {
      if (source === 0) {
        const p = readPixel(cur);
        cache = p;
        return p;
      }
      if (source === 1) return px(row, cur - 1);
      if (source === 2) return px(seed, cur + 1);
      return cache;
    };
    if (rle) {
      const p = first();
      let count = rc + 2;
      if (rc === 7) count += vli();
      for (let k = 0; k < count && cur < width; k++) put(cur++, p);
    } else {
      // Count byte(s) follow the 8th pixel, then every 255 pixels while the
      // previous count byte was 255.
      let total = rc === 7 ? Infinity : rc + 1;
      let extending = rc === 7;
      for (let k = 1; k <= total; k++) {
        put(cur, k === 1 ? first() : readPixel(cur));
        cur++;
        if (extending && k >= 8 && (k - 8) % 255 === 0) {
          const b = data[o++];
          total = k + b;
          extending = b === 255;
        }
      }
    }
  }
  return row;
}

export function decodePcl(buf: Uint8Array): DecodedPage[] {
  const pages: DecodedPage[] = [];
  let width = 0;
  let dpi = 0;
  let rows: Uint8Array[] = [];
  let seed: Uint8Array = new Uint8Array(0);
  let commands: string[] = [];
  let i = 0;
  const white = () => new Uint8Array(width * 3).fill(0xff);
  while (i < buf.length) {
    if (buf[i] === 0x0c) {
      if (width) {
        const rgb = new Uint8Array(width * 3 * rows.length);
        rows.forEach((r, y) => rgb.set(r, y * width * 3));
        pages.push({ width, height: rows.length, dpi, commands, rgb });
      }
      rows = [];
      commands = [];
      i++;
      continue;
    }
    if (buf[i] !== 0x1b) {
      i++;
      continue;
    }
    const group = String.fromCharCode(buf[i + 1]);
    if (group === '%' || group === 'E') {
      // UEL or reset; skip to the next escape or PJL line end.
      i += group === 'E' ? 2 : 9;
      continue;
    }
    const kind = String.fromCharCode(buf[i + 2]);
    i += 3;
    // Parameter list: value + letter, lowercase letters chain.
    for (;;) {
      let num = '';
      while (/[-+0-9.]/.test(String.fromCharCode(buf[i]))) num += String.fromCharCode(buf[i++]);
      const letter = String.fromCharCode(buf[i++]);
      const upper = letter.toUpperCase();
      const n = Number(num || '0');
      const key = `${group}${kind}${upper}`;
      if (key === '*bW' || key === '*bV') {
        const data = buf.subarray(i, i + n);
        i += n;
        if (seed.length !== width * 3) seed = white();
        const row = n === 0 ? seed.slice() : decodeMode10(data, seed, width);
        rows.push(row);
        seed = row;
      } else if (key === '*bY') {
        for (let k = 0; k < n; k++) rows.push(white());
        seed = white();
      } else if (letter === 'W') {
        i += n; // other binary data blocks (e.g. *g, *o)
        commands.push(`${group}${kind}${num}W`);
      } else {
        if (key === '*rS') width = n;
        if (key === '*tR') dpi = n;
        commands.push(`${group}${kind}${num}${upper}`);
      }
      if (letter === upper) break;
    }
  }
  return pages;
}

function crc32(buf: Uint8Array): number {
  let c = ~0;
  for (let n = 0; n < buf.length; n++) {
    c ^= buf[n];
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return ~c >>> 0;
}

export function toPng(width: number, height: number, rgb: Uint8Array): Buffer {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 3 + 1)] = 0;
    raw.set(rgb.subarray(y * width * 3, (y + 1) * width * 3), y * (width * 3 + 1) + 1);
  }
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [file, outDir] = process.argv.slice(2);
  const pages = decodePcl(new Uint8Array(readFileSync(file)));
  mkdirSync(outDir, { recursive: true });
  pages.forEach((p, n) => {
    writeFileSync(join(outDir, `page-${n + 1}.png`), toPng(p.width, p.height, p.rgb));
    console.log(`page ${n + 1}: ${p.width}x${p.height} @ ${p.dpi} dpi  ${p.commands.join(' ')}`);
  });
}
