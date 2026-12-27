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
import { getPrivateObjectBytes } from "@/lib/storage/r2-private";
import type { Database } from "@/types/database";

/**
 * Vouchers printed on their uploaded design: each voucher's front, then
 * its back (so a double-sided print pairs them up), each page the size of
 * the printed voucher, the design filling it and the fields (the voucher
 * no.) printed on top. A design from before backs were required prints its
 * front only.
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

function VoucherPdfDocument({ data }: { data: VoucherPdfData }) {
  // One image source per design side, reused on every page: the PDF then
  // holds the design once, however many vouchers it has.
  const sources = new Map(
    [...data.templates.values()].map((t) => [
      t.id,
      { front: imageSource(t.front), back: t.back ? imageSource(t.back) : null },
    ])
  );

  return (
    <Document title={data.vouchers.length === 1 ? `Voucher ${data.vouchers[0].voucherNo}` : "Vouchers"} author="TravelSentro">
      {data.vouchers.flatMap((voucher) => {
        const template = data.templates.get(voucher.templateId);
        if (!template) return [];
        const page = pageSizePt(template.widthMm, { width: template.imageWidth, height: template.imageHeight });
        const images = sources.get(template.id)!;
        const sides: TemplateSide[] = images.back ? ["front", "back"] : ["front"];
        return sides.map((side) => (
          <Page key={`${voucher.voucherNo}-${side}`} size={[page.width, page.height]} style={{ position: "relative" }}>
            {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf's Image has no alt */}
            <Image
              src={images[side]!}
              style={{ position: "absolute", top: 0, left: 0, width: page.width, height: page.height }}
            />
            {template.fields.filter((field) => field.side === side).map((field) => {
              const box = fieldBox(field, page);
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
          </Page>
        ));
      })}
    </Document>
  );
}

export async function renderVoucherPdf(data: VoucherPdfData): Promise<Buffer> {
  return renderToBuffer(<VoucherPdfDocument data={data} />);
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
