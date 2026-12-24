// Arranges PDF pages on one bounded raster so every page stays as large as possible.
export interface PdfPageSize {
  readonly width: number;
  readonly height: number;
}

export interface PdfPagePlacement extends PdfPageSize {
  readonly x: number;
  readonly y: number;
}

export interface PdfPageLayout extends PdfPageSize {
  readonly scale: number;
  readonly pages: readonly PdfPagePlacement[];
}

// 4 x 72 dpi keeps small receipt pages sharp without inflating them beyond useful detail.
const MAX_SCALE = 4;

const arrangeInColumns = (pages: readonly PdfPageSize[], columns: number): PdfPageLayout => {
  const cellWidth = Math.max(...pages.map((page) => page.width));
  const placements: PdfPagePlacement[] = [];
  let y = 0;
  for (let start = 0; start < pages.length; start += columns) {
    const row = pages.slice(start, start + columns);
    row.forEach((page, column) => placements.push({ ...page, x: column * cellWidth, y }));
    y += Math.max(...row.map((page) => page.height));
  }
  return { scale: 1, width: cellWidth * columns, height: y, pages: placements };
};

/** Reads left to right, top to bottom; column count minimizes the longest edge. */
export const layoutPdfPages = (
  pages: readonly PdfPageSize[],
  maxLongEdgePx: number,
): PdfPageLayout => {
  const [first, ...alternatives] = pages.map((_page, index) => arrangeInColumns(pages, index + 1));
  if (first === undefined) throw new RangeError('A PDF layout requires at least one page.');
  const longEdge = (layout: PdfPageLayout): number => Math.max(layout.width, layout.height);
  const best = alternatives.reduce(
    (current, candidate) => (longEdge(candidate) < longEdge(current) ? candidate : current),
    first,
  );
  const scale = Math.min(MAX_SCALE, maxLongEdgePx / longEdge(best));
  return {
    scale,
    width: Math.max(1, Math.floor(best.width * scale)),
    height: Math.max(1, Math.floor(best.height * scale)),
    pages: best.pages.map((page) => ({
      x: page.x * scale,
      y: page.y * scale,
      width: page.width * scale,
      height: page.height * scale,
    })),
  };
};
