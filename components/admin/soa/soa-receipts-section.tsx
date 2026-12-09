"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { format, parseISO } from "date-fns";
import { LinkIcon, PlusIcon } from "lucide-react";
import { toast } from "sonner";

import { linkReceiptToSoa } from "@/actions/receipts";
import { PAYMENT_METHOD_LABELS, type SoaPayment } from "./soa-form-schema";
import type { LinkableReceipt } from "@/lib/receipts/receipt-options";
import { formatPeso, sumCents } from "@/lib/soa/totals";
import { Button } from "@/components/ui/button";
import {
  Combobox,
  ComboboxInputGroup,
  ComboboxInput,
  ComboboxClear,
  ComboboxTrigger,
  ComboboxPortal,
  ComboboxPositioner,
  ComboboxPopup,
  ComboboxEmpty,
  ComboboxList,
  ComboboxItem,
} from "@/components/ui/combobox";
import { useCan } from "@/components/admin/permissions-provider";
import { formatSoaNo } from "@/lib/soa/soa-number";
import { formatReceiptNo } from "@/lib/receipts/receipt-number";

const day = (date: string) => format(parseISO(date), "MMM d, yyyy");

function linkableLabel(receipt: LinkableReceipt): string {
  return `${formatReceiptNo(receipt.receiptNo)} · ${formatPeso(receipt.amount)} · ${day(receipt.date)} · now on ${formatSoaNo(receipt.soaNo)} (${receipt.billToName})`;
}

/**
 * The SOA's payments: its Acknowledgement Receipts. Receipts are made in
 * the Receipts module; here they are listed and can be linked. A receipt
 * always belongs to one SOA, so linking one here moves it off the SOA it
 * was on. Linking saves straight away, apart from the form's Save.
 */
export function SoaReceiptsSection({
  soaId,
  payments,
  linkable,
  readOnly = false,
}: {
  soaId?: string;
  payments: SoaPayment[];
  linkable: LinkableReceipt[];
  /** A deleted SOA: list only. */
  readOnly?: boolean;
}) {
  const router = useRouter();
  const canCreate = useCan("soa", "create") && !readOnly;
  const canLink = useCan("soa", "update") && !readOnly;
  const [picked, setPicked] = useState<LinkableReceipt | null>(null);
  const [isLinking, setIsLinking] = useState(false);

  if (!soaId) {
    return (
      <p className="text-sm text-muted-foreground">
        Create the statement first. Then record downpayments and partial payments as
        Acknowledgement Receipts for it.
      </p>
    );
  }

  async function link() {
    if (!soaId || !picked) return;
    setIsLinking(true);
    try {
      const result = await linkReceiptToSoa(picked.id, soaId, picked.statementId);
      if (result.ok) {
        toast.success(`${formatReceiptNo(picked.receiptNo)} linked to this statement.`);
        setPicked(null);
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Something went wrong linking that receipt. Please try again.");
    } finally {
      setIsLinking(false);
    }
  }

  const totalPaid = sumCents(payments.map((p) => p.amount)) / 100;

  return (
    <div className="flex flex-col gap-4">
      {payments.length === 0 ? (
        <p className="text-sm text-muted-foreground">No receipts for this statement yet.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-lg border border-input">
          {payments.map((payment) => (
            <li
              key={payment.receiptId}
              className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-3 py-2 text-sm"
            >
              <Link
                href={`/admin/receipts/${payment.receiptId}`}
                className="font-mono text-primary underline-offset-4 hover:underline"
              >
                {formatReceiptNo(payment.receiptNo)}
              </Link>
              <span>{day(payment.date)}</span>
              <span className="min-w-0 flex-1 text-muted-foreground">
                {[
                  payment.method ? PAYMENT_METHOD_LABELS[payment.method] : "",
                  payment.purpose,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              <span className="tabular-nums">{formatPeso(payment.amount)}</span>
            </li>
          ))}
          <li className="flex items-baseline justify-between px-3 py-2 text-sm font-semibold">
            <span>Total paid</span>
            <span className="tabular-nums">{formatPeso(totalPaid)}</span>
          </li>
        </ul>
      )}

      {canCreate ? (
        <Button
          variant="secondary"
          size="sm"
          className="self-start"
          nativeButton={false}
          render={<Link href={`/admin/receipts/new?soa=${soaId}`} />}
        >
          <PlusIcon className="size-4" />
          New receipt for this SOA
        </Button>
      ) : null}

      {canLink && linkable.length > 0 ? (
        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium">
            Link a receipt from another SOA for this customer
          </span>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Combobox
              items={linkable}
              value={picked}
              onValueChange={(receipt: LinkableReceipt | null) => setPicked(receipt)}
              itemToStringLabel={linkableLabel}
            >
              <ComboboxInputGroup className="flex-1">
                <ComboboxInput placeholder="Search by receipt no., SOA or name..." />
                {picked ? <ComboboxClear /> : <ComboboxTrigger />}
              </ComboboxInputGroup>
              <ComboboxPortal>
                <ComboboxPositioner>
                  <ComboboxPopup>
                    <ComboboxEmpty>No receipts found.</ComboboxEmpty>
                    <ComboboxList>
                      {(receipt: LinkableReceipt) => (
                        <ComboboxItem key={receipt.id} value={receipt}>
                          {linkableLabel(receipt)}
                        </ComboboxItem>
                      )}
                    </ComboboxList>
                  </ComboboxPopup>
                </ComboboxPositioner>
              </ComboboxPortal>
            </Combobox>
            <Button type="button" disabled={!picked || isLinking} onClick={link}>
              <LinkIcon className="size-4" />
              {isLinking ? "Linking..." : "Link"}
            </Button>
          </div>
          {picked ? (
            <p className="text-sm text-muted-foreground">
              {formatReceiptNo(picked.receiptNo)} moves from {formatSoaNo(picked.soaNo)} to this statement:{" "}
              {formatSoaNo(picked.soaNo)}&apos;s balance goes up by {formatPeso(picked.amount)} and this
              one&apos;s goes down.
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
