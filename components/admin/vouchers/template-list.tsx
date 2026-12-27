"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { setVoucherTemplateArchived } from "@/actions/voucher-templates";
import { TemplateEditor, TemplatePreview, type VoucherTemplateRecord } from "./template-editor";
import { TEMPLATE_SIDES, TEMPLATE_SIDE_LABELS } from "@/lib/vouchers/template-fields";
import { useCan } from "@/components/admin/permissions-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

/** The uploaded voucher designs: add, edit placement, archive. */
export function TemplateList({ templates }: { templates: VoucherTemplateRecord[] }) {
  const canCreate = useCan("vouchers", "create");
  const canUpdate = useCan("vouchers", "update");
  const router = useRouter();
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [editing, setEditing] = useState<VoucherTemplateRecord | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  function handleSaved() {
    setIsCreateOpen(false);
    setEditing(null);
    router.refresh();
  }

  async function toggleArchived(template: VoucherTemplateRecord) {
    setBusyId(template.id);
    try {
      const result = await setVoucherTemplateArchived(template.id, !template.isArchived);
      if (result.ok) {
        toast.success(template.isArchived ? "Design restored." : "Design archived.");
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Something went wrong. Please try again.");
    } finally {
      setBusyId(null);
    }
  }

  const sorted = [...templates].sort((a, b) => Number(a.isArchived) - Number(b.isArchived));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <p className="text-muted-foreground">
          Upload a voucher design, front and back, and mark where the voucher no. prints. Every voucher made on it
          downloads as a PDF ready to print or email.
        </p>
        {canCreate ? (
          <Dialog open={isCreateOpen} onOpenChange={setIsCreateOpen}>
            <DialogTrigger render={<Button />}>Add Design</DialogTrigger>
            <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-4xl">
              <DialogHeader>
                <DialogTitle>Add Design</DialogTitle>
                <DialogDescription>
                  Export the front and back from Canva (or similar) as PNG or JPG at print size,
                  both the same size, with the number area left blank.
                </DialogDescription>
              </DialogHeader>
              {isCreateOpen ? <TemplateEditor mode="create" onSaved={handleSaved} /> : null}
            </DialogContent>
          </Dialog>
        ) : null}
      </div>

      {sorted.length === 0 ? (
        <div className="rounded-xl bg-card p-8 ring-1 ring-foreground/10">
          <h2 className="font-heading text-[20px] leading-[1.2] font-semibold">No designs yet</h2>
          <p className="text-muted-foreground">Add one to print and email vouchers.</p>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {sorted.map((template) => (
            <div
              key={template.id}
              data-testid="voucher-template-card"
              className={`flex flex-col gap-3 rounded-xl border border-border bg-card p-3 shadow-sm ${template.isArchived ? "opacity-60" : ""}`}
            >
              <div className="grid grid-cols-2 gap-2">
                {TEMPLATE_SIDES.map((side) => {
                  const url = side === "front" ? template.imageUrl : template.backImageUrl;
                  return (
                    <div key={side} className="flex flex-col gap-1">
                      {url ? (
                        <TemplatePreview
                          image={{ url, width: template.imageWidth, height: template.imageHeight }}
                          widthMm={template.widthMm}
                          fields={template.fields}
                          side={side}
                        />
                      ) : (
                        <div
                          className="flex items-center justify-center rounded-lg border border-dashed border-border p-2 text-center text-sm text-muted-foreground"
                          style={{ aspectRatio: `${template.imageWidth} / ${template.imageHeight}` }}
                        >
                          No back yet
                        </div>
                      )}
                      <span className="text-xs text-muted-foreground">{TEMPLATE_SIDE_LABELS[side]}</span>
                    </div>
                  );
                })}
              </div>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-medium">{template.name}</p>
                  <p className="text-sm text-muted-foreground">
                    {template.widthMm} × {Math.round((template.widthMm * template.imageHeight) / template.imageWidth)} mm
                  </p>
                </div>
                {template.isArchived ? <Badge variant="secondary">Archived</Badge> : null}
              </div>
              {canUpdate ? (
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" onClick={() => setEditing(template)}>
                    Edit
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busyId === template.id}
                    onClick={() => toggleArchived(template)}
                  >
                    {template.isArchived ? "Restore" : "Archive"}
                  </Button>
                </div>
              ) : null}
            </div>
          ))}
        </div>
      )}

      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>Edit Design</DialogTitle>
            <DialogDescription>
              {editing && !editing.backImageUrl
                ? "This design has no back yet. Upload one to save your changes."
                : "To use different images, add them as a new design and archive this one."}
            </DialogDescription>
          </DialogHeader>
          {editing ? <TemplateEditor mode="edit" template={editing} onSaved={handleSaved} /> : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
