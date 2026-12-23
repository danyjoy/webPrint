/**
 * Margin test page: millimetre rulers along every paper edge, labelled with the
 * distance from that edge, so the user can see exactly where printing stops.
 */
import { findPaper, MARGIN_PT } from '../printer/media';
import { printableSize } from './layout';
import type { Sheet } from './layout';
import type { SourcePage } from './sources';

const MM = 72 / 25.4;

export function testPageSheet(paperId: string): Sheet<SourcePage> {
  const paper = findPaper(paperId);
  const W = paper.widthPt;
  const H = paper.heightPt;

  const page: SourcePage = {
    key: `test-${paper.id}`,
    widthPt: W,
    heightPt: H,
    async draw(ctx, rect) {
      const k = rect.w / W; // canvas pixels per point
      ctx.save();
      ctx.translate(rect.x, rect.y);
      ctx.scale(k, k);
      ctx.fillStyle = '#000';
      ctx.strokeStyle = '#000';
      ctx.textBaseline = 'middle';

      const label = (text: string, x: number, y: number, align: CanvasTextAlign, size = 7) => {
        ctx.font = `${size}px sans-serif`;
        ctx.textAlign = align;
        ctx.fillText(text, x, y);
      };
      const line = (x1: number, y1: number, x2: number, y2: number, width: number) => {
        ctx.lineWidth = width;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      };

      // Bottom edge: full-width lines every mm up to 40 mm, numbered.
      for (let mm = 0; mm <= 40; mm++) {
        const y = H - mm * MM;
        const major = mm % 5 === 0;
        line(W * 0.3, y, W * 0.7, y, major ? 0.8 : 0.3);
        if (mm % 2 === 0) {
          label(String(mm), W * 0.3 - 4, y, 'right', 5);
          label(String(mm), W * 0.7 + 4, y, 'left', 5);
        }
      }
      label('mm from BOTTOM edge', W / 2, H - 43 * MM, 'center', 9);

      // Top edge, 0–20 mm.
      for (let mm = 0; mm <= 20; mm++) {
        const y = mm * MM;
        line(W * 0.35, y, W * 0.65, y, mm % 5 === 0 ? 0.8 : 0.3);
        if (mm % 2 === 0) label(String(mm), W * 0.35 - 4, y, 'right', 5);
      }
      label('mm from TOP edge', W / 2, 23 * MM, 'center', 9);

      // Left and right edges, 0–20 mm.
      for (let mm = 0; mm <= 20; mm++) {
        const lx = mm * MM;
        const rx = W - mm * MM;
        line(lx, H * 0.4, lx, H * 0.55, mm % 5 === 0 ? 0.8 : 0.3);
        line(rx, H * 0.4, rx, H * 0.55, mm % 5 === 0 ? 0.8 : 0.3);
        if (mm % 2 === 0) {
          ctx.save();
          ctx.translate(lx, H * 0.4 - 6);
          ctx.rotate(-Math.PI / 2);
          label(String(mm), 0, 0, 'left', 5);
          ctx.restore();
          ctx.save();
          ctx.translate(rx, H * 0.4 - 6);
          ctx.rotate(-Math.PI / 2);
          label(String(mm), 0, 0, 'left', 5);
          ctx.restore();
        }
      }
      label('mm from LEFT edge', 24 * MM, H * 0.58, 'left', 9);
      label('mm from RIGHT edge', W - 24 * MM, H * 0.58, 'right', 9);

      ctx.font = 'bold 16px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Printer margin test', W / 2, H * 0.22);
      ctx.font = '10px sans-serif';
      const lines = [
        `Paper: ${paper.label}`,
        'Look at the BOTTOM ruler and note the smallest number',
        'whose line is fully printed. Do the same for the other edges.',
      ];
      lines.forEach((t, i) => ctx.fillText(t, W / 2, H * 0.22 + 22 + i * 14));
      ctx.restore();
    },
  };

  // Place the page at paper coordinates: the printable area starts MARGIN_PT in.
  const { width, height } = printableSize(paper.id);
  return {
    landscape: false,
    width,
    height,
    placements: [{ page, rect: { x: -MARGIN_PT, y: -MARGIN_PT, w: W, h: H }, clip: { x: 0, y: 0, w: width, h: height } }],
    borders: [],
  };
}
