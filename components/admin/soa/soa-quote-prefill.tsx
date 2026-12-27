"use client";

import { useState } from "react";
import type { UseFormReturn } from "react-hook-form";
import { toast } from "sonner";

import { getSoaQuotePrefill } from "@/actions/soa";
import type { SoaQuotePrefill } from "@/lib/soa/quote-mapping";
import { isUntouchedSoaLineItem } from "@/lib/soa/poster-mapping";
import type { SoaFormValues } from "./soa-form-schema";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

const blank = (value: unknown) => typeof value !== "string" || value.trim() === "";

/**
 * Fills the SOA from a quote when one is linked. Header fields are filled
 * only where still blank. Line items replace the untouched starter rows; if
 * the SOA already has line items, staff are asked before they're replaced.
 */
export function useSoaQuotePrefill(form: UseFormReturn<SoaFormValues>) {
  const [pending, setPending] = useState<SoaQuotePrefill | null>(null);

  function replaceLineItems(prefill: SoaQuotePrefill) {
    form.setValue("lineItems", prefill.lineItems, { shouldDirty: true, shouldValidate: false });
  }

  async function applyQuote(quoteId: string) {
    let prefill: SoaQuotePrefill | undefined;
    try {
      const result = await getSoaQuotePrefill(quoteId, form.getValues("pax"));
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      prefill = result.prefill;
    } catch {
      toast.error("Couldn't read that quote. Please fill in the SOA by hand.");
      return;
    }
    if (!prefill) return;
    // The quote was unlinked or changed while it loaded.
    if (form.getValues("quoteId") !== quoteId) return;

    const opts = { shouldDirty: true };
    const fillIfBlank = (
      name: "description" | "billToName" | "packageId" | "remarks",
      value: string
    ) => {
      if (value && blank(form.getValues(name))) form.setValue(name, value, opts);
    };
    fillIfBlank("description", prefill.description);
    fillIfBlank("billToName", prefill.billToName);
    fillIfBlank("packageId", prefill.packageId);
    fillIfBlank("remarks", prefill.remarks);
    if (prefill.serviceType && !form.getValues("serviceType")) {
      form.setValue("serviceType", prefill.serviceType, opts);
    }
    if (
      prefill.travelStart &&
      blank(form.getValues("travelStart")) &&
      blank(form.getValues("travelEnd"))
    ) {
      form.setValue("travelStart", prefill.travelStart, opts);
      form.setValue("travelEnd", prefill.travelEnd, opts);
    }

    const current = form.getValues("lineItems");
    if (current.every((item) => isUntouchedSoaLineItem(item))) {
      replaceLineItems(prefill);
      toast.success("Filled in from the quote. Check the prices and quantities.");
    } else {
      setPending(prefill);
    }
  }

  const dialog = (
    <AlertDialog open={pending !== null} onOpenChange={(open) => !open && setPending(null)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Replace the line items with the quote&apos;s?</AlertDialogTitle>
          <AlertDialogDescription>
            This SOA already has line items. Replace them with the quote&apos;s package price,
            inclusions and exclusions? Discounts, payments and the other fields stay as they
            are.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep current items</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              if (pending) {
                replaceLineItems(pending);
                toast.success("Line items replaced. Check the prices and quantities.");
              }
              setPending(null);
            }}
          >
            Replace
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  return { applyQuote, dialog };
}
