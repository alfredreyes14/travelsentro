import { z } from "zod";

/**
 * What a voucher design (template) can print, and where. Shared by the
 * browser preview (components/admin/vouchers/template-editor.tsx) and the
 * PDF (lib/pdf/voucher-pdf.tsx), so both place text with the same math.
 *
 * A field's position is a point on the design, as fractions of its width
 * (x) and height (y), 0-1. The text's vertical middle sits on that point;
 * `align` says whether the text starts at it, is centred on it, or ends
 * at it. `side` is the side it prints on, and `direction` whether it runs
 * horizontally or is turned to read up or down the voucher (it turns
 * around its point). Font sizes are points on the printed voucher.
 *
 * Only the voucher no. for now. A new field is a new key here plus its
 * value in fieldValue() below.
 */
export const TEMPLATE_FIELD_KEYS = ["voucher_no"] as const;
export type TemplateFieldKey = (typeof TEMPLATE_FIELD_KEYS)[number];

export const TEMPLATE_FIELD_LABELS: Record<TemplateFieldKey, string> = {
  voucher_no: "Voucher no.",
};

/** What the preview shows before a real voucher exists. */
export const TEMPLATE_FIELD_SAMPLES: Record<TemplateFieldKey, string> = {
  voucher_no: "26-100001",
};

/** The value a field prints for one voucher. */
export function fieldValue(key: TemplateFieldKey, voucher: { voucherNo: string }): string {
  switch (key) {
    case "voucher_no":
      return voucher.voucherNo;
  }
}

/**
 * PDF's built-in fonts: no font files to ship or license. The CSS stacks
 * are the closest browser fonts, for the preview.
 */
export const TEMPLATE_FONTS = [
  "Helvetica",
  "Helvetica-Bold",
  "Times-Roman",
  "Times-Bold",
  "Courier",
  "Courier-Bold",
] as const;
export type TemplateFont = (typeof TEMPLATE_FONTS)[number];

export const TEMPLATE_FONT_LABELS: Record<TemplateFont, string> = {
  Helvetica: "Sans",
  "Helvetica-Bold": "Sans bold",
  "Times-Roman": "Serif",
  "Times-Bold": "Serif bold",
  Courier: "Typewriter",
  "Courier-Bold": "Typewriter bold",
};

export const TEMPLATE_FONT_CSS: Record<TemplateFont, { fontFamily: string; fontWeight: number }> = {
  Helvetica: { fontFamily: "Helvetica, Arial, sans-serif", fontWeight: 400 },
  "Helvetica-Bold": { fontFamily: "Helvetica, Arial, sans-serif", fontWeight: 700 },
  "Times-Roman": { fontFamily: "'Times New Roman', Times, serif", fontWeight: 400 },
  "Times-Bold": { fontFamily: "'Times New Roman', Times, serif", fontWeight: 700 },
  Courier: { fontFamily: "'Courier New', Courier, monospace", fontWeight: 400 },
  "Courier-Bold": { fontFamily: "'Courier New', Courier, monospace", fontWeight: 700 },
};

export const TEMPLATE_ALIGNS = ["left", "center", "right"] as const;
export type TemplateAlign = (typeof TEMPLATE_ALIGNS)[number];

export const TEMPLATE_SIDES = ["front", "back"] as const;
export type TemplateSide = (typeof TEMPLATE_SIDES)[number];

export const TEMPLATE_SIDE_LABELS: Record<TemplateSide, string> = {
  front: "Front",
  back: "Back",
};

export const TEMPLATE_DIRECTIONS = ["horizontal", "up", "down"] as const;
export type TemplateDirection = (typeof TEMPLATE_DIRECTIONS)[number];

export const TEMPLATE_DIRECTION_LABELS: Record<TemplateDirection, string> = {
  horizontal: "Horizontal",
  up: "Vertical, reads upwards",
  down: "Vertical, reads downwards",
};

const DIRECTION_DEGREES: Record<TemplateDirection, number> = { horizontal: 0, up: -90, down: 90 };

export const templateFieldSchema = z.object({
  key: z.enum(TEMPLATE_FIELD_KEYS),
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  fontSize: z.number().min(4, "At least 4 pt").max(200, "At most 200 pt"),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a colour like #000000"),
  font: z.enum(TEMPLATE_FONTS),
  align: z.enum(TEMPLATE_ALIGNS),
  // Fields saved before these existed are horizontal, on the front.
  side: z.enum(TEMPLATE_SIDES).default("front"),
  direction: z.enum(TEMPLATE_DIRECTIONS).default("horizontal"),
});

export type TemplateField = z.infer<typeof templateFieldSchema>;

export const templateFieldsSchema = z
  .array(templateFieldSchema)
  .max(TEMPLATE_FIELD_KEYS.length)
  .refine((fields) => new Set(fields.map((f) => f.key)).size === fields.length, {
    message: "Each field can only be placed once",
  });

export function defaultField(key: TemplateFieldKey): TemplateField {
  return {
    key,
    x: 0.5,
    y: 0.5,
    fontSize: 18,
    color: "#000000",
    font: "Helvetica-Bold",
    align: "center",
    side: "front",
    direction: "horizontal",
  };
}

/**
 * Stored fields, read leniently: anything that doesn't parse is dropped
 * rather than breaking every voucher printed on the design.
 */
export function parseTemplateFields(value: unknown): TemplateField[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const parsed = templateFieldSchema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}

/**
 * Whether the back can print at the front's size without being visibly
 * stretched: the same shape, give or take 1% for rounded pixels.
 */
export function sameShape(
  front: { width: number; height: number },
  back: { width: number; height: number }
): boolean {
  const ratio = (front.width * back.height) / (front.height * back.width);
  return Math.abs(ratio - 1) <= 0.01;
}

export const BACK_SHAPE_MESSAGE =
  "The back must be the same shape as the front. Please export both at the same size.";

const MM_PER_INCH = 25.4;
const POINTS_PER_INCH = 72;

/**
 * The printed voucher's size in points: the given width, the image's
 * shape. Whole points (a point is 0.35 mm): with fractions, the PDF
 * layout can round the page-sized design a hair taller than the page and
 * push it onto a second page.
 */
export function pageSizePt(
  widthMm: number,
  image: { width: number; height: number }
): { width: number; height: number } {
  const width = (widthMm / MM_PER_INCH) * POINTS_PER_INCH;
  return { width: Math.round(width), height: Math.round((width * image.height) / image.width) };
}

/** How sharp the design prints at this width, in dots per inch. */
export function printDpi(widthMm: number, imageWidth: number): number {
  return Math.round(imageWidth / (widthMm / MM_PER_INCH));
}

/** Below this the print looks soft; 300 is the usual target. */
export const MIN_GOOD_DPI = 200;

/** The width that prints the image at 300 DPI, rounded to whole mm. */
export function widthMmAt300Dpi(imageWidth: number): number {
  return Math.round((imageWidth / 300) * MM_PER_INCH);
}

/**
 * The box one field's text is laid out in, in the page's own units (points
 * in the PDF, pixels in the preview). The box is as long as the page side
 * the text runs along so the text never wraps; it is placed so the text
 * starts, centres or ends on the field's point, then turned around that
 * point by `degrees` (`origin` is the point within the box, in the form
 * CSS and react-pdf both take). Line height is the font size.
 */
export function fieldBox(
  field: Pick<TemplateField, "x" | "y" | "fontSize" | "align" | "direction">,
  page: { width: number; height: number },
  scale = 1
): {
  left: number;
  top: number;
  width: number;
  height: number;
  fontSize: number;
  textAlign: TemplateAlign;
  degrees: number;
  origin: string;
} {
  const fontSize = field.fontSize * scale;
  const x = field.x * page.width;
  const width = field.direction === "horizontal" ? page.width : page.height;
  // How far along the box the point is.
  const along = field.align === "left" ? 0 : field.align === "right" ? 1 : 0.5;
  return {
    left: x - width * along,
    top: field.y * page.height - fontSize / 2,
    width,
    height: fontSize,
    fontSize,
    textAlign: field.align,
    degrees: DIRECTION_DEGREES[field.direction],
    origin: `${along * 100}% 50%`,
  };
}
