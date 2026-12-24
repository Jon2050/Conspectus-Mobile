// Rasterizes short receipt PDFs locally; this module and its worker load only when a PDF is used.
import {
  AnnotationMode,
  getDocument,
  PasswordException,
  PDFWorker,
  type PDFDocumentLoadingTask,
} from 'pdfjs-dist/legacy/build/pdf.mjs';
import PdfWorkerScript from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?worker';
import jbig2WasmUrl from 'pdfjs-dist/wasm/jbig2.wasm?url';
import openJpegWasmUrl from 'pdfjs-dist/wasm/openjpeg.wasm?url';

import {
  RECEIPT_IMAGE_MAX_LONG_EDGE_PX,
  ReceiptImageNormalizationError,
  type DecodedReceiptImage,
} from './receiptImageNormalization';
import { layoutPdfPages } from './receiptPdfLayout';

const MAX_PAGES = 4;

const WASM_URLS: Readonly<Record<string, string>> = {
  'jbig2.wasm': jbig2WasmUrl,
  'openjpeg.wasm': openJpegWasmUrl,
};

/**
 * Serves only the bundled image decoders; pdf.js falls back to system fonts for everything else.
 * pdf.js silently omits images without their decoder, so a failed download must be reported.
 */
const createBinaryDataFactory = (onDecoderUnavailable: () => void) =>
  class {
    async fetch({ filename }: { filename: string }): Promise<Uint8Array> {
      const url = WASM_URLS[filename];
      if (url === undefined) throw new Error(`PDF resource is not bundled: ${filename}.`);
      try {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`PDF resource could not be loaded: ${filename}.`);
        return new Uint8Array(await response.arrayBuffer());
      } catch (error) {
        onDecoderUnavailable();
        throw error;
      }
    }
  };

const createCanvas = (width: number, height: number): HTMLCanvasElement => {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
};

const releaseCanvas = (canvas: HTMLCanvasElement): void => {
  canvas.width = 0;
  canvas.height = 0;
};

const renderPages = async (
  loadingTask: PDFDocumentLoadingTask,
  signal: AbortSignal,
): Promise<DecodedReceiptImage> => {
  const document = await loadingTask.promise;
  if (document.numPages > MAX_PAGES) {
    throw new ReceiptImageNormalizationError('pdf_too_many_pages');
  }

  const pages = await Promise.all(
    Array.from({ length: document.numPages }, (_value, index) => document.getPage(index + 1)),
  );
  const layout = layoutPdfPages(
    pages.map((page) => page.getViewport({ scale: 1 })),
    RECEIPT_IMAGE_MAX_LONG_EDGE_PX,
  );
  const target = createCanvas(layout.width, layout.height);
  try {
    const context = target.getContext('2d', { alpha: false });
    if (context === null) throw new Error('A browser canvas is unavailable.');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, layout.width, layout.height);

    for (const [index, page] of pages.entries()) {
      signal.throwIfAborted();
      const placement = layout.pages[index]!;
      const pageCanvas = createCanvas(
        Math.max(1, Math.ceil(placement.width)),
        Math.max(1, Math.ceil(placement.height)),
      );
      try {
        // The print intent does not wait for animation frames, which stop in background tabs.
        await page.render({
          canvas: pageCanvas,
          viewport: page.getViewport({ scale: layout.scale }),
          intent: 'print',
          annotationMode: AnnotationMode.ENABLE,
        }).promise;
        context.drawImage(pageCanvas, Math.round(placement.x), Math.round(placement.y));
      } finally {
        releaseCanvas(pageCanvas);
      }
    }
    signal.throwIfAborted();
    return {
      source: target,
      width: layout.width,
      height: layout.height,
      dispose: () => releaseCanvas(target),
    };
  } catch (error) {
    releaseCanvas(target);
    throw error;
  }
};

export const decodeReceiptPdf = async (
  file: File,
  signal: AbortSignal,
): Promise<DecodedReceiptImage> => {
  const data = new Uint8Array(await file.arrayBuffer());
  signal.throwIfAborted();
  const port = new PdfWorkerScript();
  // The published types declare the documented port parameter as null only.
  const worker = new PDFWorker({ port: port as unknown as null });
  let rejectUnavailable: () => void = () => {};
  const unavailable = new Promise<never>((_resolve, reject) => {
    rejectUnavailable = () => reject(new ReceiptImageNormalizationError('pdf_unavailable'));
  });
  port.addEventListener('error', rejectUnavailable);
  const loadingTask = getDocument({
    data,
    worker,
    BinaryDataFactory: createBinaryDataFactory(rejectUnavailable),
    disableWorkerRendering: true,
  });
  // Terminating the worker stops even a page that never finishes rendering.
  let rejectAborted: (reason: unknown) => void = () => {};
  const aborted = new Promise<never>((_resolve, reject) => {
    rejectAborted = reject;
  });
  const handleAbort = (): void => rejectAborted(signal.reason);
  signal.addEventListener('abort', handleAbort, { once: true });

  try {
    return await Promise.race([renderPages(loadingTask, signal), aborted, unavailable]);
  } catch (error) {
    if (error instanceof ReceiptImageNormalizationError || signal.aborted) throw error;
    throw new ReceiptImageNormalizationError(
      error instanceof PasswordException ? 'pdf_encrypted' : 'pdf_unreadable',
    );
  } finally {
    signal.removeEventListener('abort', handleAbort);
    void loadingTask.destroy().catch(() => undefined);
    port.terminate();
  }
};
