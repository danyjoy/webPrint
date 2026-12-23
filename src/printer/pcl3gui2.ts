/*
 * PCL3GUI2 job writer for the HP DeskJet 2300 series.
 *
 * Mirrors the byte stream that HPLIP's hpcups filter produces for
 * hpPrinterLanguage "pcl3gui2" (prnt/hpcups/Pcl3Gui2.cpp, Encapsulator.cpp,
 * Job.cpp, HPCupsFilter.cpp). Copyright (c) 1996 - 2015, HP Co.; BSD-style
 * license, see THIRD_PARTY_NOTICES.md.
 *
 * Differences from hpcups, all deliberate:
 * - The "Ernie" smoothing filter is not applied (it only tweaks pixel values).
 * - Only a short PJL header is sent (job name and timestamp, no user/host info).
 *
 * The speed-mech commands in Pcl3Gui2.cpp are not sent. hpcups never sets
 * total_pages, so it never sends them either.
 * - Borderless and duplex printing are not supported by this printer.
 */

import { Mode10Encoder } from './mode10';
import { MARGIN_PT, MECH_OFFSET, type PaperSize } from './media';

const ESC = 0x1b;

export interface PageSettings {
  paper: PaperSize;
  dpi: number;
  /** PCL media type (0 = plain). */
  mediaType: number;
  /** PCL print quality (-2 draft, 0 normal, 1 best). */
  quality: number;
  /** 0 = color, 1 = high-quality grayscale, 2 = black ink only. */
  colorMode: 0 | 1 | 2;
  /** Raster width in pixels (printable area). */
  widthPx: number;
}

/** Growable byte buffer. */
export class ByteSink {
  private buf: Uint8Array<ArrayBuffer> = new Uint8Array(1 << 16);
  private len = 0;

  get length(): number {
    return this.len;
  }

  private ensure(extra: number): void {
    if (this.len + extra <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.len + extra) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.buf.subarray(0, this.len));
    this.buf = next;
  }

  bytes(data: ArrayLike<number>): void {
    this.ensure(data.length);
    this.buf.set(data, this.len);
    this.len += data.length;
  }

  ascii(text: string): void {
    this.ensure(text.length);
    for (let i = 0; i < text.length; i++) this.buf[this.len++] = text.charCodeAt(i) & 0xff;
  }

  /** Returns everything written so far and empties the sink. */
  take(): Uint8Array<ArrayBuffer> {
    const out = this.buf.slice(0, this.len);
    this.len = 0;
    return out;
  }
}

const UEL = '\x1b%-12345X';
const RESET = '\x1bE';

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function timestamp(d: Date): string {
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;
}

/** Keeps PJL strings to printable ASCII without quotes. */
function pjlSafe(text: string): string {
  return text.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, "'").slice(0, 80);
}

/** Writes job start: reset, UEL, PJL header and language switch. */
export function writeJobStart(sink: ByteSink, jobName: string, now = new Date()): void {
  const name = pjlSafe(jobName || 'Document');
  sink.ascii(RESET);
  sink.ascii(UEL);
  sink.ascii('@PJL SET STRINGCODESET=UTF8\n');
  sink.ascii(`@PJL JOBNAME="${name}"\n`);
  sink.ascii(`@PJL SET JOBNAME="${name}"\n`);
  sink.ascii(`@PJL SET TIMESTAMP=${timestamp(now)}\n`);
  sink.ascii('@PJL ENTER LANGUAGE=PCL3GUI\n');
}

/** Writes job end: reset and UEL. */
export function writeJobEnd(sink: ByteSink): void {
  sink.ascii(RESET);
  sink.ascii(UEL);
}

/** Writes the per-page header from Pcl3Gui2::StartPage. */
export function writePageHeader(sink: ByteSink, s: PageSettings): void {
  const mediaSource = 1; // main tray
  sink.ascii(`\x1b&l${mediaSource}H\x1b&l${s.mediaType}M\x1b&l${s.paper.pclId}A\x1b*o${s.quality}M`);
  // Media subtype (always 0 for this printer).
  sink.bytes([ESC, 0x2a, 0x6f, 0x35, 0x57, 0x0d, 0x03, 0x00, 0x00, 0x00]);

  // Configure raster data: RGB only, mode 10 compression, 8 bits per component.
  const h = s.dpi;
  const v = s.dpi;
  sink.bytes([
    ESC, 0x2a, 0x67, 0x31, 0x32, 0x57, 0x06, 0x07, 0x00, 0x01,
    h >> 8, h & 0xff, v >> 8, v & 0xff, 0x0a, 0x01, 0x20, 0x01,
  ]);

  if (s.colorMode !== 0) {
    sink.bytes([ESC, 0x2a, 0x6f, 0x35, 0x57, 0x0b, 0x01, 0x00, 0x00, s.colorMode]);
  }

  sink.ascii(`\x1b&u${Math.min(h, v)}D`);
  sink.ascii(`\x1b*t${v}R`);
  sink.ascii(`\x1b*r${s.widthPx}S`);
  // Media pre-load.
  sink.ascii('\x1b&l-2H');
  // Start raster graphics.
  sink.ascii('\x1b*r1A');

  // CUPS stores PageSize and ImagingBoundingBox as truncated whole points, and
  // hpcups derives the top offset from them. Reproduce that so the vertical
  // position matches the Linux driver exactly.
  const pageHeight = Math.trunc(s.paper.heightPt);
  const imagingTop = Math.trunc(s.paper.heightPt - MARGIN_PT);
  const printableStartY = Math.trunc(((pageHeight - imagingTop) * v) / 72);
  const topMargin = printableStartY - Math.trunc((MECH_OFFSET * v) / 1000);
  sink.ascii(`\x1b*p${topMargin}Y`);
}

function isBlank(row: Uint8Array): boolean {
  for (let i = 0; i < row.length; i++) if (row[i] !== 0xff) return false;
  return true;
}

/**
 * Encodes one page row by row. Feed exactly the page's rows in order via
 * {@link addRow}, then call {@link finish}.
 */
export class PageEncoder {
  private readonly enc: Mode10Encoder;
  private readonly sink: ByteSink;
  private readonly rowBytes: number;
  private skip = 0;
  private dataSent = false;

  constructor(sink: ByteSink, settings: PageSettings) {
    this.sink = sink;
    this.rowBytes = settings.widthPx * 3;
    this.enc = new Mode10Encoder(settings.widthPx);
    writePageHeader(sink, settings);
  }

  /** Adds one row of packed RGB (width * 3 bytes). The buffer may be modified. */
  addRow(row: Uint8Array): void {
    if (row.length !== this.rowBytes) throw new Error('Row has the wrong length');
    if (isBlank(row)) {
      this.skip++;
      return;
    }
    if (this.skip > 0) {
      this.enc.reset();
      this.sink.ascii(`\x1b*b${this.skip}Y`);
      this.skip = 0;
    }
    this.dataSent = true;
    const data = this.enc.compress(row);
    this.sink.ascii(`\x1b*b${data.length}W`);
    if (data.length) this.sink.bytes(data);
  }

  /** Ends the page with a form feed. */
  finish(): void {
    if (!this.dataSent) {
      // Never happens with real rows (the first row is forced non-blank), but
      // keeps the printer from receiving an empty page.
      const blank = new Uint8Array(this.rowBytes).fill(0xff);
      const data = this.enc.compress(blank);
      this.sink.ascii(`\x1b*b${data.length}W`);
      if (data.length) this.sink.bytes(data);
    }
    this.enc.reset();
    this.skip = 0;
    this.sink.ascii('\x1b*rC\x0c');
  }
}
