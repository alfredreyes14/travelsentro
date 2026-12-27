import type { Metadata } from "next";

import { requireModuleOrRedirect } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { PageHeader } from "@/components/admin/page-header";
import { TemplateList } from "@/components/admin/vouchers/template-list";
import type { VoucherTemplateRecord } from "@/components/admin/vouchers/template-editor";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs";
import { parseTemplateFields } from "@/lib/vouchers/template-fields";
import {
  VoucherTable,
  type VoucherListItem,
} from "@/components/admin/vouchers/voucher-table";
import type { VoucherStatus, VoucherType } from "@/lib/vouchers/status";
import { contactLabel } from "@/lib/crm/contact-label";
import type { Database } from "@/types/database";
import { logError } from "@/lib/log";

export const metadata: Metadata = {
  title: "Vouchers | TravelSentro Admin",
};

type VoucherRow = Database["public"]["Tables"]["vouchers"]["Row"] & {
  voucher_partners: { name: string } | null;
  contacts: { name: string; email: string | null; phone: string | null } | null;
};

export default async function AdminVouchersPage() {
  // AUTH-05 — gate independent of nav hiding; RLS is the second, independent
  // enforcement layer (mirrors every other admin page).
  await requireModuleOrRedirect("vouchers");

  const supabase = await createClient();

  const [vouchersResult, partnersResult, contactsResult, templatesResult] = await Promise.all([
    supabase
      .from("vouchers")
      .select("*, voucher_partners(name), contacts(name, email, phone)")
      .order("created_at", { ascending: false })
      .order("voucher_no", { ascending: false }),
    supabase.from("voucher_partners").select("id, name").order("name"),
    supabase.from("contacts").select("id, name, email, phone").order("name"),
    supabase
      .from("voucher_templates")
      .select("id, name, width_mm, image_width, image_height, fields, is_archived, back_storage_key")
      .order("created_at", { ascending: false }),
  ]);

  if (vouchersResult.error) {
    logError("Failed to load vouchers", vouchersResult.error);
  }
  if (partnersResult.error) {
    logError("Failed to load voucher partners", partnersResult.error);
  }
  if (contactsResult.error) {
    logError("Failed to load contacts", contactsResult.error);
  }
  if (templatesResult.error) {
    logError("Failed to load voucher designs", templatesResult.error);
  }

  const templates: VoucherTemplateRecord[] = (templatesResult.data ?? []).map((t) => ({
    id: t.id,
    name: t.name,
    widthMm: Number(t.width_mm),
    imageWidth: t.image_width,
    imageHeight: t.image_height,
    fields: parseTemplateFields(t.fields),
    isArchived: t.is_archived,
    imageUrl: `/admin/vouchers/templates/${t.id}/image`,
    backImageUrl: t.back_storage_key ? `/admin/vouchers/templates/${t.id}/image?side=back` : null,
  }));

  const vouchers: VoucherListItem[] = (
    (vouchersResult.data ?? []) as VoucherRow[]
  ).map((row) => ({
    id: row.id,
    voucherNo: row.voucher_no,
    type: row.type as VoucherType,
    partnerId: row.partner_id,
    partnerName: row.voucher_partners?.name ?? null,
    title: row.title,
    valueLabel: row.value_label,
    code: row.code,
    contactId: row.contact_id,
    contactLabel: row.contacts ? contactLabel(row.contacts) : null,
    contactEmail: row.contacts?.email ?? null,
    status: row.status as VoucherStatus,
    expiresAt: row.expires_at ? row.expires_at.slice(0, 10) : "",
    templateId: row.template_id,
    batchId: row.batch_id,
    createdAt: row.created_at,
    isArchived: row.archived_at !== null,
  }));

  const partners = partnersResult.data ?? [];
  const contacts = contactsResult.data ?? [];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Vouchers"
        description="Make e-vouchers and printed vouchers on your own designs, track who has them, and email or print them as PDFs."
      />

      <Tabs defaultValue="vouchers">
        <TabsList>
          <TabsTrigger value="vouchers">Vouchers</TabsTrigger>
          <TabsTrigger value="designs">Designs</TabsTrigger>
        </TabsList>

        <TabsContent value="vouchers" keepMounted className="pt-4">
          <VoucherTable
            vouchers={vouchers}
            partners={partners}
            contacts={contacts}
            templates={templates.map((t) => ({
              id: t.id,
              name: t.name,
              isArchived: t.isArchived,
              widthMm: t.widthMm,
              imageWidth: t.imageWidth,
              imageHeight: t.imageHeight,
              hasBack: t.backImageUrl !== null,
            }))}
          />
        </TabsContent>

        <TabsContent value="designs" keepMounted className="pt-4">
          <TemplateList templates={templates} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
