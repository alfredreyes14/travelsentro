"use client";

import { useState } from "react";
import { useFormContext } from "react-hook-form";
import { toast } from "sonner";

import type { SoaFormValues, SoaLineItem } from "./soa-form-schema";
import { SoaPosterImportButton, type SoaPosterImport } from "./soa-poster-import-button";
import { isDefaultExclusion, withDefaultExclusion } from "@/lib/soa/default-exclusion";
import { isUntouchedSoaLineItem } from "@/lib/soa/poster-mapping";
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
import { Button } from "@/components/ui/button";

function importedSummary(lines: SoaLineItem[]): string {
  const inclusions = lines.filter((l) => l.section === "inclusion").length;
  const exclusions = lines.filter(
    (l) => l.section === "exclusion" && !isDefaultExclusion(l)
  ).length;
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const needsPrice = lines.some((l) => l.priced && l.unitPrice === undefined);
  return (
    `Added ${plural(inclusions, "inclusion")} and ${plural(exclusions, "exclusion")} from the poster.` +
    (needsPrice ? " Type the package price — the poster doesn't show one." : "") +
    " Switch on “Add to total” for any exclusion you collect."
  );
}

/**
 * "Start from a poster": one upload fills in the package price, every
 * inclusion and every exclusion (and the description, if blank). Lines
 * already typed are kept unless staff choose to replace them.
 */
export function SoaPosterImportCard() {
  const form = useFormContext<SoaFormValues>();
  const [pending, setPending] = useState<SoaLineItem[] | null>(null);

  function apply(lines: SoaLineItem[], mode: "replace" | "append") {
    const next = withDefaultExclusion(
      mode === "replace" ? lines : [...form.getValues("lineItems"), ...lines]
    );
    form.setValue("lineItems", next, { shouldDirty: true, shouldValidate: false });
    toast.success(importedSummary(lines));
  }

  function onImport({ lineItems, description }: SoaPosterImport) {
    if (description && !form.getValues("description")?.trim()) {
      form.setValue("description", description, { shouldDirty: true });
    }
    const current = form.getValues("lineItems");
    if (current.every((line) => isUntouchedSoaLineItem(line))) apply(lineItems, "replace");
    else setPending(lineItems);
  }

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-dashed border-primary/40 bg-primary/5 p-5 sm:flex-row sm:items-center sm:p-6">
      <div className="flex flex-1 flex-col gap-1">
        <h2 className="font-heading text-[18px] leading-[1.2] font-semibold">Start from a poster</h2>
        <p className="text-sm text-muted-foreground">
          Upload one tour poster and its package price, inclusions and exclusions are filled in
          for you. Check them before saving.
        </p>
      </div>
      <SoaPosterImportButton onImport={onImport} />

      <AlertDialog open={pending !== null} onOpenChange={(open) => !open && setPending(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>This SOA already has inclusions or exclusions</AlertDialogTitle>
            <AlertDialogDescription>
              Replace them with the poster&apos;s, or add the poster&apos;s below them?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                if (pending) apply(pending, "append");
                setPending(null);
              }}
            >
              Add below
            </Button>
            <AlertDialogAction
              onClick={() => {
                if (pending) apply(pending, "replace");
                setPending(null);
              }}
            >
              Replace
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
