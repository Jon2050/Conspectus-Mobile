// Verifies bounded page arrangement that keeps multi-page receipts legible.
import { describe, expect, it } from 'vitest';

import { layoutPdfPages } from './receiptPdfLayout';

const A4 = { width: 595, height: 842 };

describe('layoutPdfPages', () => {
  it('scales a single page to the long-edge limit', () => {
    const layout = layoutPdfPages([A4], 2560);

    expect(layout.height).toBe(2560);
    expect(layout.width).toBe(Math.floor((595 / 842) * 2560));
  });

  it('places long receipt pages side by side instead of shrinking one tall strip', () => {
    const layout = layoutPdfPages(
      [
        { width: 226, height: 1200 },
        { width: 226, height: 900 },
      ],
      2400,
    );

    expect(layout).toMatchObject({ scale: 2, width: 904, height: 2400 });
    expect(layout.pages.map(({ x, y }) => [x, y])).toEqual([
      [0, 0],
      [452, 0],
    ]);
  });

  it('keeps four pages in reading order inside the limit', () => {
    const layout = layoutPdfPages([A4, A4, A4, A4], 1684);

    expect(layout.pages.map(({ x, y }) => [x, y])).toEqual([
      [0, 0],
      [595, 0],
      [0, 842],
      [595, 842],
    ]);
  });

  it('does not inflate tiny pages without limit', () => {
    expect(layoutPdfPages([{ width: 100, height: 100 }], 2560)).toMatchObject({
      width: 400,
      height: 400,
    });
  });
});
