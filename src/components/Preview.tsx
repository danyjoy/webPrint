import { useEffect, useRef, useState } from 'react';
import type { Sheet } from '../document/layout';
import { renderSheet } from '../document/rasterize';
import type { SourcePage } from '../document/sources';
import { BOTTOM_MARGIN_PT, findPaper, MARGIN_PT } from '../printer/media';

interface Props {
  sheets: Sheet<SourcePage>[];
  paperId: string;
  index: number;
  onIndexChange: (i: number) => void;
}

/** Longest side of the preview bitmap, in device pixels. */
const MAX_PREVIEW_PX = 1100;

// pdf.js cannot render two pages onto canvases at once efficiently; queue renders.
let queue: Promise<unknown> = Promise.resolve();

export function Preview({ sheets, paperId, index, onIndexChange }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [error, setError] = useState<string | null>(null);
  const sheet = sheets[Math.min(index, sheets.length - 1)];
  const paper = findPaper(paperId);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !sheet) return;
    let cancelled = false;
    const paperW = sheet.landscape ? paper.heightPt : paper.widthPt;
    const paperH = sheet.landscape ? paper.widthPt : paper.heightPt;
    const scale = MAX_PREVIEW_PX / Math.max(paperW, paperH);
    const w = Math.round(paperW * scale);
    const h = Math.round(paperH * scale);
    // Margins as seen on the sheet. Landscape content is turned so the paper's
    // bottom edge (the wide margin) is on the left.
    const top = MARGIN_PT * scale;
    const right = MARGIN_PT * scale;
    const bottom = (sheet.landscape ? MARGIN_PT : BOTTOM_MARGIN_PT) * scale;
    const left = (sheet.landscape ? BOTTOM_MARGIN_PT : MARGIN_PT) * scale;

    const job = queue.then(async () => {
      if (cancelled) return;
      const off = document.createElement('canvas');
      off.width = w;
      off.height = h;
      const ctx = off.getContext('2d', { alpha: false })!;
      await renderSheet(ctx, sheet, {
        scale,
        offsetX: -left,
        offsetY: -top,
        width: w,
        height: h,
        physical: false,
        intent: 'display',
      });
      // Shade the margins the printer cannot reach; anything there is cropped.
      ctx.fillStyle = 'rgba(120, 120, 140, 0.25)';
      ctx.fillRect(0, 0, w, top);
      ctx.fillRect(0, h - bottom, w, bottom);
      ctx.fillRect(0, top, left, h - top - bottom);
      ctx.fillRect(w - right, top, right, h - top - bottom);
      if (cancelled) return;
      canvas.width = w;
      canvas.height = h;
      canvas.getContext('2d')!.drawImage(off, 0, 0);
      off.width = off.height = 0;
      setError(null);
    });
    queue = job.catch((e: unknown) => {
      if (!cancelled) setError(e instanceof Error ? e.message : String(e));
    });
    return () => {
      cancelled = true;
    };
  }, [sheet, paper]);

  if (!sheet) return null;
  const total = sheets.length;
  return (
    <div className="preview">
      <div className={`paper ${sheet.landscape ? 'landscape' : 'portrait'}`}>
        <canvas ref={canvasRef} aria-label={`Preview of sheet ${index + 1}`} />
      </div>
      {error && <p className="error-text">Preview failed: {error}</p>}
      <div className="pager">
        <button type="button" onClick={() => onIndexChange(index - 1)} disabled={index <= 0} aria-label="Previous sheet">
          ‹
        </button>
        <span>
          Sheet {index + 1} of {total}
        </span>
        <button
          type="button"
          onClick={() => onIndexChange(index + 1)}
          disabled={index >= total - 1}
          aria-label="Next sheet"
        >
          ›
        </button>
      </div>
    </div>
  );
}
