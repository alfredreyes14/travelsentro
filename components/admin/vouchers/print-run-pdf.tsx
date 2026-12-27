"use client";

import { useMemo, useState } from "react";

import {
  PAPER_LABELS,
  PAPER_SIZES,
  sheetLayout,
  type PaperSize,
  type SheetDesign,
} from "@/lib/vouchers/print-sheet";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

/** Each side on its own page, the page the size of the voucher. */
const VOUCHER_SIZE = "voucher";

/**
 * Picks the photo paper a print run is laid out on, says how many vouchers
 * fit on a sheet, and opens or downloads the PDF.
 */
export function PrintRunPdf({
  batchId,
  design,
  count,
}: {
  batchId: string;
  design: SheetDesign;
  /** How many vouchers the run has, if known: shows how many sheets it takes. */
  count?: number;
}) {
  const layouts = useMemo(
    () => new Map(PAPER_SIZES.map((paper) => [paper, sheetLayout(design, paper)])),
    [design]
  );
  const [paper, setPaper] = useState<PaperSize | typeof VOUCHER_SIZE>(
    () => PAPER_SIZES.find((size) => layouts.get(size)) ?? VOUCHER_SIZE
  );

  const items = [
    ...PAPER_SIZES.map((value) => ({
      value,
      label: layouts.get(value) ? PAPER_LABELS[value] : `${PAPER_LABELS[value]}: too small`,
      disabled: !layouts.get(value),
    })),
    { value: VOUCHER_SIZE, label: "Voucher size, one side per page", disabled: false },
  ];

  const layout = paper === VOUCHER_SIZE ? null : layouts.get(paper);
  const perSheet = layout?.vouchers.length ?? 0;
  const sheets = count && perSheet ? Math.ceil(count / perSheet) : null;
  const href = `/admin/vouchers/batches/${batchId}/pdf`;
  const query = paper === VOUCHER_SIZE ? "" : `paper=${paper}`;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        <Label htmlFor="print-run-paper">Paper size</Label>
        <Select items={items} value={paper} onValueChange={(value) => setPaper(value as typeof paper)}>
          <SelectTrigger id="print-run-paper" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {items.map((item) => (
              <SelectItem key={item.value} value={item.value} disabled={item.disabled}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {layout ? (
        <p className="text-sm text-muted-foreground" data-testid="print-run-fit">
          {perSheet} {perSheet === 1 ? "voucher" : "vouchers"} per sheet
          {design.hasBack ? ", front and back together on the same side" : ""}
          {sheets ? ` (${sheets} ${sheets === 1 ? "sheet" : "sheets"})` : ""}. Print at actual size (100%)
          {layout.needsBorderless ? ", borderless: the vouchers reach the edge of the paper" : ""}.
        </p>
      ) : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          variant="outline"
          render={<a href={query ? `${href}?${query}` : href} target="_blank" rel="noreferrer" />}
        >
          Open PDF
        </Button>
        <Button
          variant="outline"
          render={<a href={`${href}?${query ? `${query}&` : ""}download=1`} download />}
        >
          Download PDF
        </Button>
      </div>
    </div>
  );
}
