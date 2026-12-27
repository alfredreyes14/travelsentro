import { pageSizePt, type TemplateSide } from "./template-fields";

/**
 * Print-run sheets: as many vouchers as fit on one side of a photo paper,
 * each voucher's front and back touching so the pair is cut out in one
 * piece, then folded (or cut and glued). Used by the PDF
 * (lib/pdf/voucher-pdf.tsx) and by the paper picker, which shows how many fit.
 */
export const PAPER_SIZES = ["4r", "5r", "8r", "a4"] as const;
export type PaperSize = (typeof PAPER_SIZES)[number];

export const PAPER_LABELS: Record<PaperSize, string> = {
  "4r": "4R (4 × 6 in)",
  "5r": "5R (5 × 7 in)",
  "8r": "8R (8 × 10 in)",
  a4: "A4 (210 × 297 mm)",
};

/** Portrait, in points. */
const PAPER_PT: Record<PaperSize, { width: number; height: number }> = {
  "4r": { width: 288, height: 432 },
  "5r": { width: 360, height: 504 },
  "8r": { width: 576, height: 720 },
  a4: { width: 595, height: 842 },
};

export function isPaperSize(value: string): value is PaperSize {
  return (PAPER_SIZES as readonly string[]).includes(value);
}

/** What the layout needs to know about a design. */
export type SheetDesign = {
  widthMm: number;
  imageWidth: number;
  imageHeight: number;
  hasBack: boolean;
};

/** One side of a voucher: its centre on the sheet, turned clockwise around it. */
export type SheetSide = { side: TemplateSide; centerX: number; centerY: number; degrees: number };

export type SheetLayout = {
  width: number;
  height: number;
  /** One entry per voucher on the sheet. */
  vouchers: SheetSide[][];
  /** So close to the paper's edge that a printer's normal margins would cut it off. */
  needsBorderless: boolean;
};

/** A voucher's sides laid out as one piece to cut, from its top left corner. */
type Piece = { width: number; height: number; sides: SheetSide[] };
type Placed = { piece: Piece; left: number; top: number };

/**
 * Sizes are whole points, so a design as wide as the paper (102 mm on
 * 4 inches) can come out a point too wide. That is 0.35 mm: let it fit.
 */
const TOLERANCE_PT = 1;
/** 3 mm, about the edge most printers can't print on. */
const PRINTER_MARGIN_PT = 8.5;

/** The piece turned a quarter clockwise. */
function quarterTurn(piece: Piece): Piece {
  return {
    width: piece.height,
    height: piece.width,
    sides: piece.sides.map((s) => ({
      ...s,
      centerX: piece.height - s.centerY,
      centerY: s.centerX,
      degrees: (s.degrees + 90) % 360,
    })),
  };
}

function uprightPieces(width: number, height: number, hasBack: boolean): Piece[] {
  const front: SheetSide = { side: "front", centerX: width / 2, centerY: height / 2, degrees: 0 };
  if (!hasBack) return [{ width, height, sides: [front] }];
  return [
    { width: width * 2, height, sides: [front, { ...front, side: "back", centerX: width * 1.5 }] },
    // Below the front the back is upside down, so it is upright once folded.
    { width, height: height * 2, sides: [front, { ...front, side: "back", centerY: height * 1.5, degrees: 180 }] },
  ];
}

function grid(piece: Piece, width: number, height: number): Placed[] {
  const columns = Math.floor(width / piece.width);
  const rows = Math.floor(height / piece.height);
  return Array.from({ length: columns * rows }, (_, i) => ({
    piece,
    left: (i % columns) * piece.width,
    top: Math.floor(i / columns) * piece.height,
  }));
}

/**
 * Fills the area strip by strip, each strip a full row or column of one
 * piece, so pieces turned different ways can share a sheet and it can
 * still be cut with straight cuts.
 */
function fillStrips(pieces: Piece[], fullWidth: number, fullHeight: number): Placed[] {
  type Best = { count: number; strip?: { piece: Piece; isRow: boolean; count: number } };
  const known = new Map<string, Best>();

  function best(width: number, height: number): Best {
    const key = `${width}x${height}`;
    const found = known.get(key);
    if (found) return found;
    let result: Best = { count: 0 };
    for (const piece of pieces) {
      if (piece.width > width || piece.height > height) continue;
      for (const isRow of [true, false]) {
        const inStrip = isRow ? Math.floor(width / piece.width) : Math.floor(height / piece.height);
        const rest = isRow ? best(width, height - piece.height) : best(width - piece.width, height);
        if (inStrip + rest.count > result.count) {
          result = { count: inStrip + rest.count, strip: { piece, isRow, count: inStrip } };
        }
      }
    }
    known.set(key, result);
    return result;
  }

  const placed: Placed[] = [];
  let left = 0;
  let top = 0;
  for (;;) {
    const { strip } = best(fullWidth - left, fullHeight - top);
    if (!strip) return placed;
    const { piece, isRow, count } = strip;
    for (let i = 0; i < count; i++) {
      placed.push({ piece, left: left + (isRow ? i * piece.width : 0), top: top + (isRow ? 0 : i * piece.height) });
    }
    if (isRow) top += piece.height;
    else left += piece.width;
  }
}

/** The fullest sheet for a design, or null if not even one voucher fits. */
export function sheetLayout(design: SheetDesign, paper: PaperSize): SheetLayout | null {
  const voucher = pageSizePt(design.widthMm, { width: design.imageWidth, height: design.imageHeight });
  const pieces = uprightPieces(voucher.width, voucher.height, design.hasBack);
  const portrait = PAPER_PT[paper];
  const landscape = { width: portrait.height, height: portrait.width };

  let sheet = portrait;
  let placed: Placed[] = [];
  const keepIfFuller = (candidate: Placed[], size: typeof portrait) => {
    if (candidate.length > placed.length) {
      placed = candidate;
      sheet = size;
    }
  };

  // Plain grids first: a mixed sheet has to fit more to be worth the fiddlier cutting.
  for (const size of [portrait, landscape]) {
    for (const piece of pieces) {
      keepIfFuller(grid(piece, size.width + TOLERANCE_PT, size.height + TOLERANCE_PT), size);
    }
  }
  keepIfFuller(
    fillStrips(
      [...pieces, ...pieces.map(quarterTurn)],
      portrait.width + TOLERANCE_PT,
      portrait.height + TOLERANCE_PT
    ),
    portrait
  );
  if (placed.length === 0) return null;

  // Centred, so the margins are as wide as they can be.
  const marginX = (sheet.width - Math.max(...placed.map((p) => p.left + p.piece.width))) / 2;
  const marginY = (sheet.height - Math.max(...placed.map((p) => p.top + p.piece.height))) / 2;
  return {
    ...sheet,
    needsBorderless: Math.min(marginX, marginY) < PRINTER_MARGIN_PT,
    vouchers: placed.map(({ piece, left, top }) =>
      piece.sides.map((s) => ({
        ...s,
        centerX: marginX + left + s.centerX,
        centerY: marginY + top + s.centerY,
      }))
    ),
  };
}
