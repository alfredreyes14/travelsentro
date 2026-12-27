"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useForm, useWatch } from "react-hook-form";
import { format, parseISO } from "date-fns";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { DownloadIcon, EyeIcon, FileTextIcon, XIcon } from "lucide-react";

import {
  createPreviousSoa,
  createSoaFileUpload,
  updatePreviousSoa,
} from "@/actions/soa";
import {
  emptyPreviousSoaValues,
  previousSoaFormSchema,
  type PreviousSoaFormValues,
  type SoaPayment,
} from "./soa-form-schema";
import { SoaReceiptsSection } from "./soa-receipts-section";
import type { LinkableReceipt } from "@/lib/receipts/receipt-options";
import {
  SoaActionBar,
  SoaBillToFields,
  SoaBookingFields,
  SoaRemarksField,
  SoaSection,
  type SoaEmailDefaults,
} from "./soa-shared";
import { DOCUMENT_ACCEPT, checkDocument, formatBytes } from "@/lib/crm/documents";
import { isViewableSoaFile, type SoaFileChange } from "@/lib/soa/files";
import type {
  SoaContactOption,
  SoaPackageOption,
  SoaQuoteOption,
} from "@/lib/soa/soa-options";
import { formatPeso, sumCents } from "@/lib/soa/totals";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { useCan } from "@/components/admin/permissions-provider";

const GENERIC_ERROR_MESSAGE =
  "Something went wrong saving your changes. Please try again.";

/** `viewable`: the browser can open it in a tab (not Word or Excel). */
export type SavedSoaFile = { name: string; sizeBytes: number; viewable: boolean };

/** Opens a picked, not yet uploaded file in a new tab. */
function viewPickedFile(file: File, contentType: string) {
  // Some systems leave the type blank, which would open as plain text.
  const url = URL.createObjectURL(new Blob([file], { type: contentType }));
  window.open(url, "_blank");
  // Long enough for the tab to load it.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Uploads a picked file straight to storage; the save then records it. */
async function uploadFile(file: File): Promise<SoaFileChange | { error: string }> {
  const started = await createSoaFileUpload({
    name: file.name,
    type: file.type,
    size: file.size,
  });
  if (!started.ok) return { error: started.error };

  const put = await fetch(started.url, {
    method: "PUT",
    headers: { "Content-Type": started.contentType },
    body: file,
  });
  if (!put.ok) return { error: "The file upload failed. Please try again." };

  return { action: "replace", key: started.key, fileName: file.name };
}

/** `stored` must be `form.getValues(field.name)`; see wholeNumberInputProps. */
function moneyInputProps(
  field: {
    name: string;
    onBlur: () => void;
    onChange: (value: number | undefined) => void;
    ref: React.Ref<HTMLInputElement>;
  },
  stored: unknown
) {
  return {
    name: field.name,
    ref: field.ref,
    onBlur: field.onBlur,
    value: typeof stored === "number" && Number.isFinite(stored) ? stored : "",
    type: "number" as const,
    inputMode: "decimal" as const,
    step: "0.01",
    min: 0,
    prefix: "₱",
    placeholder: "0.00",
    onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
      field.onChange(event.target.value === "" ? undefined : event.target.valueAsNumber),
  };
}

/**
 * Records an SOA issued before this system (or outside it) so its amount
 * is on file: the amounts are typed in, and the original document can be
 * attached.
 */
export function PreviousSoaForm({
  soaId,
  defaultValues,
  savedFile,
  contacts,
  quotes,
  packages,
  existingTags,
  canCreateContact,
  emailDefaults,
  readOnly = false,
  payments = [],
  linkableReceipts = [],
}: {
  soaId?: string;
  defaultValues?: PreviousSoaFormValues;
  savedFile?: SavedSoaFile | null;
  contacts: SoaContactOption[];
  quotes: SoaQuoteOption[];
  packages: SoaPackageOption[];
  existingTags: string[];
  canCreateContact: boolean;
  emailDefaults?: SoaEmailDefaults;
  /** A deleted SOA: shown, not changed (restore it first). */
  readOnly?: boolean;
  /** The SOA's Acknowledgement Receipts, as saved. */
  payments?: SoaPayment[];
  /** Receipts on other SOAs that can be linked (moved) here. */
  linkableReceipts?: LinkableReceipt[];
}) {
  const canSave = useCan("soa", soaId ? "update" : "create") && !readOnly;
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [pickedFile, setPickedFile] = useState<{ file: File; contentType: string } | null>(null);
  const [removeSaved, setRemoveSaved] = useState(false);

  const form = useForm<PreviousSoaFormValues>({
    resolver: zodResolver(previousSoaFormSchema),
    defaultValues: defaultValues ?? emptyPreviousSoaValues(),
  });

  const total = useWatch({ control: form.control, name: "totalAmount" });
  const paid = sumCents(payments.map((p) => p.amount)) / 100;
  const balance = (Number.isFinite(total) ? total : 0) - paid;
  const dueDate = useWatch({ control: form.control, name: "dueDate" });

  const shownFile = pickedFile
    ? {
        name: pickedFile.file.name,
        sizeBytes: pickedFile.file.size,
        viewable: isViewableSoaFile(pickedFile.contentType),
      }
    : savedFile && !removeSaved
      ? savedFile
      : null;
  const fileHref = `/admin/soa/${soaId}/pdf`;
  const fileChanged = pickedFile !== null || removeSaved;

  function pickFile(file: File | undefined) {
    if (!file) return;
    const checked = checkDocument(file);
    if (!checked.ok) {
      toast.error(checked.error);
      return;
    }
    setPickedFile({ file, contentType: checked.contentType });
  }

  function clearFile() {
    setPickedFile(null);
    if (savedFile) setRemoveSaved(true);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  async function onSubmit(values: PreviousSoaFormValues) {
    setIsSubmitting(true);
    try {
      let fileChange: SoaFileChange = removeSaved ? { action: "remove" } : { action: "keep" };
      if (pickedFile) {
        const uploaded = await uploadFile(pickedFile.file);
        if ("error" in uploaded) {
          toast.error(uploaded.error);
          setIsSubmitting(false);
          return;
        }
        fileChange = uploaded;
      }

      if (soaId) {
        const result = await updatePreviousSoa(soaId, values, fileChange);
        if (result.ok) {
          toast.success("Statement saved.");
          form.reset(values);
          setPickedFile(null);
          setRemoveSaved(false);
          router.refresh();
        } else {
          toast.error(result.error);
        }
      } else {
        const result = await createPreviousSoa(values, fileChange);
        if (result.ok && result.id) {
          toast.success("Previous SOA added.");
          router.push(`/admin/soa/${result.id}`);
          return;
        } else if (!result.ok) {
          toast.error(result.error);
        }
      }
    } catch {
      toast.error(GENERIC_ERROR_MESSAGE);
    }
    setIsSubmitting(false);
  }

  return (
    <Form {...form}>
      <form
        onSubmit={form.handleSubmit(onSubmit, () =>
          toast.error("Please fix the highlighted fields before saving.")
        )}
        className="flex flex-col gap-6"
        noValidate
      >
        <fieldset disabled={!canSave} className="contents">
          <SoaSection title="Bill to">
            <SoaBillToFields
              contacts={contacts}
              quotes={quotes}
              existingTags={existingTags}
              canCreateContact={canCreateContact}
            />
          </SoaSection>

          <SoaSection
            title="Booking details"
            description="For the sales dashboard."
          >
            <SoaBookingFields packages={packages} />
          </SoaSection>

          <SoaSection title="Amounts">
            <FormField
              control={form.control}
              name="originalNo"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Original SOA no. (optional)</FormLabel>
                  <FormControl>
                    <Input {...field} value={field.value ?? ""} type="text" placeholder="e.g. 2025-0142" />
                  </FormControl>
                  <FormDescription>The number printed on the original statement.</FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="totalAmount"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Total amount</FormLabel>
                  <FormControl>
                    <Input {...moneyInputProps(field, form.getValues(field.name))} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            {paid > 0 ? (
              <div className="flex items-baseline justify-between px-3 text-sm">
                <span>Paid (receipts)</span>
                <span className="tabular-nums">{formatPeso(-paid)}</span>
              </div>
            ) : null}
            <div className="flex items-baseline justify-between rounded-lg bg-primary px-3 py-2 font-semibold text-primary-foreground">
              <span>{balance < 0 ? "Credit balance" : "Balance due"}</span>
              <span className="tabular-nums">{formatPeso(Math.abs(balance))}</span>
            </div>
            {balance > 0 && dueDate ? (
              <p className="px-3 text-sm text-muted-foreground">
                Due {format(parseISO(dueDate), "MMM d, yyyy")}
              </p>
            ) : null}
          </SoaSection>

          <SoaSection
            title="Payments (Acknowledgement Receipts)"
            description="Payments are recorded as receipts in the Receipts module, with the date the customer actually paid, so the sales dashboard puts them in the right month."
          >
            <SoaReceiptsSection
              soaId={soaId}
              payments={payments}
              linkable={linkableReceipts}
              readOnly={readOnly}
            />
          </SoaSection>

          <SoaSection
            title="Original document (optional)"
            description="Attach the original SOA — PDF, image, Word or Excel, up to 20 MB. It's what View, Download and Email use; without one, a PDF is made from the amounts above."
          >
            {shownFile ? (
              <div className="flex flex-wrap items-center gap-3 rounded-lg border border-input bg-muted/30 p-3 text-sm">
                <FileTextIcon className="size-5 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1 basis-40">
                  <p className="truncate font-medium">{shownFile.name}</p>
                  <p className="text-muted-foreground">
                    {formatBytes(shownFile.sizeBytes)}
                    {pickedFile ? " · uploads when you save" : ""}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {pickedFile ? (
                    // Not uploaded yet: opened from the computer, never the saved file.
                    shownFile.viewable ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        aria-label="View picked file"
                        onClick={() => viewPickedFile(pickedFile.file, pickedFile.contentType)}
                      >
                        <EyeIcon />
                        View
                      </Button>
                    ) : null
                  ) : (
                    // Links, so they still work while the fieldset is disabled
                    // (view-only staff, deleted SOAs).
                    <>
                      {shownFile.viewable ? (
                        <Button
                          variant="outline"
                          size="sm"
                          aria-label="View attached document"
                          nativeButton={false}
                          render={<a href={fileHref} target="_blank" rel="noopener" />}
                        >
                          <EyeIcon />
                          View
                        </Button>
                      ) : null}
                      <Button
                        variant="outline"
                        size="sm"
                        aria-label="Download attached document"
                        nativeButton={false}
                        render={<a href={`${fileHref}?download=1`} download />}
                      >
                        <DownloadIcon />
                        Download
                      </Button>
                    </>
                  )}
                  <Button type="button" variant="ghost" size="sm" onClick={clearFile} aria-label="Remove file">
                    <XIcon className="size-4" />
                    Remove
                  </Button>
                </div>
              </div>
            ) : null}
            <input
              ref={fileInputRef}
              type="file"
              accept={DOCUMENT_ACCEPT}
              className="hidden"
              onChange={(event) => pickFile(event.target.files?.[0])}
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="self-start"
              onClick={() => fileInputRef.current?.click()}
            >
              {shownFile ? "Replace file" : "Attach file"}
            </Button>
            {removeSaved && !pickedFile ? (
              <p className="text-sm text-muted-foreground">The attached file is removed when you save.</p>
            ) : null}
          </SoaSection>

          <SoaSection title="Remarks (optional)">
            <SoaRemarksField />
          </SoaSection>
        </fieldset>

        <SoaActionBar
          soaId={soaId}
          isDirty={form.formState.isDirty || fileChanged}
          isSubmitting={isSubmitting}
          createLabel="Add Previous SOA"
          emailDefaults={emailDefaults}
          readOnly={readOnly}
          canView={!savedFile || savedFile.viewable}
        />
      </form>
    </Form>
  );
}
