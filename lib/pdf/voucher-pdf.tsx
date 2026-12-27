import type { SupabaseClient } from "@supabase/supabase-js";
import { Document, Image, Page, Text, View, renderToBuffer } from "@react-pdf/renderer";

import {
  fieldBox,
  fieldValue,
  pageSizePt,
  type TemplateSide,
  parseTemplateFields,
  type TemplateField,
} from "@/lib/vouchers/template-fields";
import { sheetLayout, type PaperSize } from "@/lib/vouchers/print-sheet";
import { getPrivateObjectBytes } from "@/lib/storage/r2-private";
import type { Database } from "@/types/database";

/**
 * Vouchers printed on their uploaded design: each voucher's front, then
 * its back (so a double-sided print pairs them up), each page the size of
 * the printed voucher, the design filling it and the fields (the voucher
 * no.) printed on top. A design from before backs were required prints its
 * front only.
 *
 * A print run can instead be laid out on photo paper, as many vouchers per
 * sheet as fit (lib/vouchers/print-sheet.ts).
 */

export type VoucherPdfTemplate = {
  id: string;
  widthMm: number;
  imageWidth: number;
  imageHeight: number;
  fields: TemplateField[];
  front: VoucherPdfImage;
  back: VoucherPdfImage | null;
};

type VoucherPdfImage = { contentType: string; bytes: Uint8Array };

export type VoucherPdfItem = { voucherNo: string; templateId: string };

export type VoucherPdfData = {
  vouchers: VoucherPdfItem[];
  templates: Map<string, VoucherPdfTemplate>;
};

function imageSource(image: VoucherPdfImage) {
  return {
    data: Buffer.from(image.bytes),
    format: image.contentType === "image/png" ? ("png" as const) : ("jpg" as const),
  };
}

function VoucherPdfDocument({ data, paper }: { data: VoucherPdfData; paper?: PaperSize }) {
  // One image source per design side, reused on every page: the PDF then
  // holds the design once, however many vouchers it has.
  const sources = new Map(
    [...data.templates.values()].map((t) => [
      t.id,
      { front: imageSource(t.front), back: t.back ? imageSource(t.back) : null },
    ])
  );

  const title = data.vouchers.length === 1 ? `Voucher ${data.vouchers[0].voucherNo}` : "Vouchers";
  return (
    <Document title={title} author="TravelSentro">
      {groupByDesign(data).map(({ template, vouchers }) => {
        const size = pageSizePt(template.widthMm, { width: template.imageWidth, height: template.imageHeight });
        const images = sources.get(template.id)!;
        const layout = paper ? sheetLayout({ ...template, hasBack: images.back !== null }, paper) : null;

        if (!layout) {
          const sides: TemplateSide[] = images.back ? ["front", "back"] : ["front"];
          return vouchers.flatMap((voucher) =>
            sides.map((side) => (
              <Page key={`${voucher.voucherNo}-${side}`} size={[size.width, size.height]} style={{ position: "relative" }}>
                <VoucherSide voucher={voucher} fields={template.fields} side={side} image={images[side]!} size={size} />
              </Page>
            ))
          );
        }

        const perSheet = layout.vouchers.length;
        return Array.from({ length: Math.ceil(vouchers.length / perSheet) }, (_, sheet) => (
          <Page
            key={`${template.id}-${vouchers[sheet * perSheet].voucherNo}`}
            size={[layout.width, layout.height]}
            style={{ position: "relative" }}
          >
            {vouchers.slice(sheet * perSheet, (sheet + 1) * perSheet).flatMap((voucher, i) =>
              layout.vouchers[i].map(({ side, centerX, centerY, degrees }) => (
                <VoucherSide
                  key={`${voucher.voucherNo}-${side}`}
                  voucher={voucher}
                  fields={template.fields}
                  side={side}
                  image={images[side]!}
                  size={size}
                  left={centerX - size.width / 2}
                  top={centerY - size.height / 2}
                  degrees={degrees}
                />
              ))
            )}
          </Page>
        ));
      })}
    </Document>
  );
}

/** Neighbouring vouchers on the same design, in order: one sheet holds one design. */
function groupByDesign(data: VoucherPdfData) {
  const groups: { template: VoucherPdfTemplate; vouchers: VoucherPdfItem[] }[] = [];
  for (const voucher of data.vouchers) {
    const template = data.templates.get(voucher.templateId);
    if (!template) continue;
    const last = groups.at(-1);
    if (last?.template === template) last.vouchers.push(voucher);
    else groups.push({ template, vouchers: [voucher] });
  }
  return groups;
}

/** One side of one voucher, with its top left corner at left/top, turned around its centre. */
function VoucherSide({
  voucher,
  fields,
  side,
  image,
  size,
  left = 0,
  top = 0,
  degrees = 0,
}: {
  voucher: VoucherPdfItem;
  fields: TemplateField[];
  side: TemplateSide;
  image: ReturnType<typeof imageSource>;
  size: { width: number; height: number };
  left?: number;
  top?: number;
  degrees?: number;
}) {
  return (
    <View
      style={{
        position: "absolute",
        left,
        top,
        width: size.width,
        height: size.height,
        overflow: "hidden",
        ...(degrees !== 0 ? { transform: `rotate(${degrees}deg)` } : {}),
      }}
    >
      {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf's Image has no alt */}
      <Image src={image} style={{ position: "absolute", top: 0, left: 0, width: size.width, height: size.height }} />
      {fields.filter((field) => field.side === side).map((field) => {
        const box = fieldBox(field, size);
        return (
          <View
            key={field.key}
            style={{
              position: "absolute",
              left: box.left,
              top: box.top,
              width: box.width,
              height: box.height,
              ...(box.degrees !== 0
                ? { transform: `rotate(${box.degrees}deg)`, transformOrigin: box.origin }
                : {}),
            }}
          >
            <Text
              style={{
                fontFamily: field.font,
                fontSize: box.fontSize,
                lineHeight: 1,
                color: field.color,
                textAlign: box.textAlign,
              }}
            >
              {fieldValue(field.key, voucher)}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

/** With a paper, vouchers share sheets of it; a design too big for it prints as without one. */
export async function renderVoucherPdf(data: VoucherPdfData, paper?: PaperSize): Promise<Buffer> {
  return renderToBuffer(<VoucherPdfDocument data={data} paper={paper} />);
}

type VoucherRow = Pick<Database["public"]["Tables"]["vouchers"]["Row"], "voucher_no" | "template_id">;

/**
 * The vouchers' designs, with their images from the private bucket.
 * Vouchers without a design are left out.
 */
export async function loadVoucherPdfData(
  supabase: SupabaseClient<Database>,
  rows: VoucherRow[]
): Promise<VoucherPdfData> {
  const withTemplate = rows.filter((r): r is VoucherRow & { template_id: string } => r.template_id !== null);
  const templateIds = [...new Set(withTemplate.map((r) => r.template_id))];
  const templates = new Map<string, VoucherPdfTemplate>();

  if (templateIds.length > 0) {
    const { data, error } = await supabase
      .from("voucher_templates")
      .select(
        "id, width_mm, image_width, image_height, content_type, fields, storage_key, back_storage_key, back_content_type"
      )
      .in("id", templateIds);
    if (error) throw error;

    await Promise.all(
      (data ?? []).map(async (t) => {
        const [front, back] = await Promise.all([
          getPrivateObjectBytes(t.storage_key),
          t.back_storage_key ? getPrivateObjectBytes(t.back_storage_key) : null,
        ]);
        templates.set(t.id, {
          id: t.id,
          widthMm: Number(t.width_mm),
          imageWidth: t.image_width,
          imageHeight: t.image_height,
          fields: parseTemplateFields(t.fields),
          front: { contentType: t.content_type, bytes: front },
          back: back && t.back_content_type ? { contentType: t.back_content_type, bytes: back } : null,
        });
      })
    );
  }

  return {
    vouchers: withTemplate
      .filter((r) => templates.has(r.template_id))
      .map((r) => ({ voucherNo: r.voucher_no, templateId: r.template_id })),
    templates,
  };
}

/** "Voucher-26-100001.pdf", or the first and last number of a print run. */
export function voucherPdfFileName(vouchers: VoucherPdfItem[]): string {
  if (vouchers.length === 1) return `Voucher-${vouchers[0].voucherNo}.pdf`;
  const first = vouchers[0]?.voucherNo ?? "";
  const last = vouchers[vouchers.length - 1]?.voucherNo ?? "";
  return `Vouchers-${first}-to-${last}.pdf`;
}
