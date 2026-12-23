import * as pdfjs from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { Rect, Rotation } from './layout';

pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

/** Images have no physical size; treat their pixels as CSS pixels (96 per inch). */
const IMAGE_PX_PER_INCH = 96;

export type RenderIntent = 'display' | 'print';

/** One printable page from a PDF or image. */
export interface SourcePage {
  key: string;
  /** Size in points, after applying the PDF's own /Rotate. */
  widthPt: number;
  heightPt: number;
  /**
   * Draws the page into `rect` (canvas pixels), rotated clockwise by
   * `rotation`. The context transform must be the identity.
   */
  draw(ctx: CanvasRenderingContext2D, rect: Rect, rotation: Rotation, intent: RenderIntent): Promise<void>;
}

export interface SourceDocument {
  id: string;
  name: string;
  kind: 'pdf' | 'image';
  pages: SourcePage[];
  destroy(): void;
}

let nextId = 1;

export async function loadFile(file: File): Promise<SourceDocument> {
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  if (isPdf) return loadPdf(file);
  if (file.type.startsWith('image/') || /\.(jpe?g|png|gif|webp|bmp|avif)$/i.test(file.name)) return loadImage(file);
  throw new Error(`${file.name}: only PDF files and images can be printed.`);
}

async function loadPdf(file: File): Promise<SourceDocument> {
  const id = `doc${nextId++}`;
  const data = new Uint8Array(await file.arrayBuffer());
  const task = pdfjs.getDocument({ data });
  let pdf: pdfjs.PDFDocumentProxy;
  try {
    pdf = await task.promise;
  } catch (e) {
    if (e instanceof Error && e.name === 'PasswordException') {
      throw new Error(`${file.name} is password protected. Open it in another app, remove the password, then try again.`);
    }
    throw new Error(`${file.name} could not be opened as a PDF.`);
  }
  const pages: SourcePage[] = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const vp = page.getViewport({ scale: 1 });
    pages.push({
      key: `${id}-p${i}`,
      widthPt: vp.width,
      heightPt: vp.height,
      async draw(ctx, rect, rotation, intent) {
        const rotatedWidthPt = rotation % 180 === 0 ? vp.width : vp.height;
        const viewport = page.getViewport({
          scale: rect.w / rotatedWidthPt,
          rotation: (page.rotate + rotation) % 360,
        });
        await page.render({
          canvas: null,
          canvasContext: ctx,
          viewport,
          intent,
          annotationMode: pdfjs.AnnotationMode.ENABLE_STORAGE,
          transform: [1, 0, 0, 1, rect.x, rect.y],
        }).promise;
      },
    });
  }
  return { id, name: file.name, kind: 'pdf', pages, destroy: () => void task.destroy() };
}

async function loadImage(file: File): Promise<SourceDocument> {
  const id = `doc${nextId++}`;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error(`${file.name} could not be opened as an image.`);
  }
  const page: SourcePage = {
    key: `${id}-img`,
    widthPt: (bitmap.width * 72) / IMAGE_PX_PER_INCH,
    heightPt: (bitmap.height * 72) / IMAGE_PX_PER_INCH,
    async draw(ctx, rect, rotation) {
      const quarterTurns = rotation / 90;
      const [dw, dh] = quarterTurns % 2 === 0 ? [rect.w, rect.h] : [rect.h, rect.w];
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.translate(rect.x + rect.w / 2, rect.y + rect.h / 2);
      ctx.rotate((rotation * Math.PI) / 180);
      ctx.drawImage(bitmap, -dw / 2, -dh / 2, dw, dh);
      ctx.restore();
    },
  };
  return { id, name: file.name, kind: 'image', pages: [page], destroy: () => bitmap.close() };
}
