import type { Pass } from '../document/jobPlan';
import { renderSheet, rgbaRowToRgb } from '../document/rasterize';
import type { SourcePage } from '../document/sources';
import { COLOR_MODES, findMedia, findPaper, findQuality, printableArea, type ColorMode } from '../printer/media';
import { ByteSink, PageEncoder, writeJobEnd, writeJobStart, type PageSettings } from '../printer/pcl3gui2';

/** Where the printer data goes: the USB printer, a network print server, or a file for debugging. */
export interface Output {
  write(data: Uint8Array<ArrayBuffer>, signal?: AbortSignal): Promise<void>;
  /** Called after each pass (one trip of paper) has been written in full. */
  end?(): Promise<void>;
}

export interface DeviceSettings {
  paperId: string;
  mediaId: string;
  qualityId: string;
  colorMode: ColorMode;
}

export interface Progress {
  sheet: number;
  sheets: number;
  /** 0..1 within the current sheet. */
  fraction: number;
}

/** Send data to the output once this much is buffered. */
const FLUSH_BYTES = 256 * 1024;
/** Upper bound on pixels per render band, to keep canvas memory modest on phones. */
const BAND_PIXELS = 8_000_000;

export function pageSettings(d: DeviceSettings): PageSettings {
  const paper = findPaper(d.paperId);
  const quality = findQuality(d.qualityId);
  const media = findMedia(d.mediaId);
  const mode = COLOR_MODES.find((c) => c.id === d.colorMode) ?? COLOR_MODES[0];
  return {
    paper,
    dpi: quality.dpi,
    mediaType: media.pclType,
    quality: quality.pclQuality,
    colorMode: mode.pclMode,
    widthPx: printableArea(paper, quality.dpi).width,
  };
}

function checkAbort(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException('Printing cancelled', 'AbortError');
}

const nextFrame = () => new Promise<void>((r) => setTimeout(r, 0));

/** Rasterises, encodes and sends one pass (one trip of paper) as a single PCL job. */
export async function printPass(
  pass: Pass<SourcePage>,
  device: DeviceSettings,
  jobName: string,
  output: Output,
  onProgress: (p: Progress) => void,
  signal?: AbortSignal,
): Promise<void> {
  const settings = pageSettings(device);
  const { width, height } = printableArea(settings.paper, settings.dpi);
  const scale = settings.dpi / 72;
  const gray = settings.colorMode !== 0;
  const bandHeight = Math.max(16, Math.min(height, Math.floor(BAND_PIXELS / width)));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = bandHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true, alpha: false });
  if (!ctx) throw new Error('This browser could not create a drawing surface.');

  const sink = new ByteSink();
  const flush = async (force = false) => {
    if (sink.length && (force || sink.length >= FLUSH_BYTES)) await output.write(sink.take(), signal);
  };

  writeJobStart(sink, jobName);
  await flush(true);

  const row = new Uint8Array(width * 3);
  for (let s = 0; s < pass.sheets.length; s++) {
    const sheet = pass.sheets[s];
    const page = new PageEncoder(sink, settings);
    for (let y0 = 0; y0 < height; y0 += bandHeight) {
      checkAbort(signal);
      const rows = Math.min(bandHeight, height - y0);
      await renderSheet(ctx, sheet, {
        scale,
        offsetX: 0,
        offsetY: y0,
        width,
        height: bandHeight,
        physical: true,
        intent: 'print',
      });
      const pixels = ctx.getImageData(0, 0, width, rows).data;
      for (let y = 0; y < rows; y++) {
        rgbaRowToRgb(pixels, y * width * 4, width, row, gray);
        page.addRow(row);
        if (sink.length >= FLUSH_BYTES) await flush();
      }
      onProgress({ sheet: s + 1, sheets: pass.sheets.length, fraction: (y0 + rows) / height });
      await nextFrame();
    }
    page.finish();
    await flush(true);
  }
  writeJobEnd(sink);
  await flush(true);
  canvas.width = canvas.height = 0;
  await output.end?.();
}

/** Collects output in memory so it can be downloaded as a .pcl file. */
export class FileOutput implements Output {
  private parts: Uint8Array<ArrayBuffer>[] = [];
  async write(data: Uint8Array<ArrayBuffer>): Promise<void> {
    this.parts.push(data);
  }
  toBlob(): Blob {
    return new Blob(this.parts, { type: 'application/vnd.hp-pcl' });
  }
}
